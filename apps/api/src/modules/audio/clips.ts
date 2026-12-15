import type { Database } from "bun:sqlite";
import { open, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { AppError } from "../../errors";
import type { RecordService } from "../records/service";
import type { AudioOptions } from "./service";
import type { AudioStorage } from "./storage";
import { probeAudio, normalizeWebm } from "./probe";

export const maxRecordingSeconds = 24 * 60 * 60;
type ClipRow = { id: string; record_id: string; storage_key: string; original_name: string; origin: "microphone" | "upload"; mime_type: string; byte_size: number; duration_seconds: number; created_at: string; status: "uploading" | "complete"; revision: number; chunk_count: number };
const present = (row: ClipRow) => ({ id: row.id, name: row.original_name, origin: row.origin, mimeType: row.mime_type, byteSize: row.byte_size, durationSeconds: row.duration_seconds, createdAt: row.created_at, status: row.status, revision: row.revision, chunkCount: row.chunk_count });
export type AudioClip = ReturnType<typeof present>;
const select = "SELECT a.*, (SELECT COUNT(*) FROM audio_chunks WHERE audio_id = a.id) AS chunk_count FROM record_audio a";

export class AudioClipService {
  private readonly db: Database;
  private readonly records: RecordService;
  private readonly storage: AudioStorage;
  private readonly options?: AudioOptions;
  private readonly busy = new Set<string>();
  constructor(db: Database, records: RecordService, storage: AudioStorage, options?: AudioOptions) {
    this.db = db; this.records = records; this.storage = storage; this.options = options;
  }
  get chunkBytes() { return this.options?.chunkBytes ?? 8 * 1024 * 1024; }
  list(userId: string, recordId: string) {
    this.records.get(userId, recordId);
    return this.db.query<ClipRow, [string]>(`${select} WHERE a.record_id = ? ORDER BY a.created_at, a.id`).all(recordId).map(present);
  }
  private get(userId: string, recordId: string, id: string) {
    this.records.get(userId, recordId);
    const row = this.db.query<ClipRow, [string, string]>(`${select} WHERE a.record_id = ? AND a.id = ?`).get(recordId, id);
    if (!row) throw new AppError("NOT_FOUND", "找不到錄音。");
    return row;
  }
  begin(userId: string, recordId: string, revision: number, input: { audioId: string; name: string; origin: "microphone" | "upload"; mimeType: string }) {
    return this.db.transaction(() => {
      const record = this.records.get(userId, recordId);
      const existing = this.db.query<ClipRow, [string]>(`${select} WHERE a.id = ?`).get(input.audioId);
      if (existing) {
        if (existing.record_id !== recordId) throw new AppError("CONFLICT", "錄音識別碼已使用。");
        return present(existing); // Network retries must not create a second row.
      }
      if (record.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入後新增錄音。");
      const name = Array.from(input.name.replace(/[\x00-\x1f\x7f/\\]/g, "_")).slice(0, 200).join("") || "錄音";
      this.db.query(`INSERT INTO record_audio (id, record_id, storage_key, original_name, origin, mime_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(input.audioId, recordId, `${crypto.randomUUID()}.audio`, name, input.origin, input.mimeType, new Date().toISOString());
      return present(this.get(userId, recordId, input.audioId));
    }).immediate();
  }
  async append(userId: string, recordId: string, id: string, sequence: number, data: Blob) {
    const row = this.get(userId, recordId, id);
    if (row.status !== "uploading") throw new AppError("CONFLICT", "此錄音已完成。");
    if (!data.size || data.size > this.chunkBytes) throw new AppError("PAYLOAD_TOO_LARGE", "錄音區塊大小不正確。");
    if (this.busy.has(id)) throw new AppError("CONFLICT", "此錄音正在處理，請稍後重試。");
    this.busy.add(id);
    try {
      const bytes = new Uint8Array(await data.arrayBuffer());
      const digest = createHash("sha256").update(bytes).digest("hex");
      const duplicate = this.db.query<{ digest: string }, [string, number]>("SELECT digest FROM audio_chunks WHERE audio_id = ? AND sequence = ?").get(id, sequence);
      if (duplicate) {
        if (duplicate.digest !== digest) throw new AppError("CONFLICT", "區塊內容與已儲存資料不符。");
        return present(this.get(userId, recordId, id));
      }
      if (sequence !== row.chunk_count) throw new AppError("CONFLICT", "請依序上傳錄音區塊。");
      const key = `${crypto.randomUUID()}.audio`;
      return await this.storage.candidate(key, async path => {
        await Bun.write(path + ".part", bytes);
        await rename(path + ".part", path);
        return this.db.transaction(() => {
          const latest = this.get(userId, recordId, id);
          if (latest.status !== "uploading" || latest.chunk_count !== sequence) throw new AppError("CONFLICT", "錄音狀態已變更。");
          this.db.query("INSERT INTO audio_chunks VALUES (?, ?, ?, ?, ?)").run(id, sequence, key, data.size, digest);
          this.db.query("DELETE FROM audio_garbage WHERE storage_key = ?").run(key);
          this.db.query("UPDATE record_audio SET byte_size = byte_size + ?, revision = revision + 1 WHERE id = ?").run(data.size, id);
          return present(this.get(userId, recordId, id));
        }).immediate();
      });
    } finally { this.busy.delete(id); }
  }
  async finish(userId: string, recordId: string, id: string, expectedChunks: number) {
    const row = this.get(userId, recordId, id);
    if (row.status === "complete") return this.records.get(userId, recordId);
    if (!expectedChunks || expectedChunks !== row.chunk_count) throw new AppError("CONFLICT", "錄音尚有未儲存區塊，請重試上傳。");
    if (this.busy.has(id)) throw new AppError("CONFLICT", "此錄音正在處理，請稍後重試。");
    this.busy.add(id);
    try {
      return await this.storage.candidate(row.storage_key, async path => {
        const output = await open(path + ".part", "w");
        try {
          const chunks = this.db.query<{ storage_key: string }, [string]>("SELECT storage_key FROM audio_chunks WHERE audio_id = ? ORDER BY sequence").all(id);
          for (const chunk of chunks) {
            const reader = Bun.file(this.storage.path(chunk.storage_key)).stream().getReader();
            try {
              while (true) {
                const { value, done } = await reader.read(); if (done) break;
                let offset = 0;
                while (offset < value.byteLength) {
                  const { bytesWritten } = await output.write(value, offset, value.byteLength - offset);
                  if (!bytesWritten) throw new Error("Audio write made no progress");
                  offset += bytesWritten;
                }
              }
            } finally { reader.releaseLock(); }
          }
          await output.sync();
        } finally { await output.close(); }
        const info = await (this.options?.probe ?? (file => probeAudio(file, this.options?.ffprobePath)))(path + ".part");
        if (info.durationSeconds > maxRecordingSeconds) throw new AppError("BAD_REQUEST", "單段音訊最長為 24 小時，請分段後再上傳。");
        if (info.mimeType === "audio/webm") {
          await normalizeWebm(path + ".part", path + ".normalized", this.options?.ffmpegPath);
          await rename(path + ".normalized", path);
        } else await rename(path + ".part", path);
        return this.db.transaction(() => {
          const latest = this.get(userId, recordId, id);
          if (latest.status !== "uploading" || latest.chunk_count !== expectedChunks) throw new AppError("CONFLICT", "錄音狀態已變更。");
          this.db.query("UPDATE record_audio SET status = 'complete', mime_type = ?, duration_seconds = ?, byte_size = ?, revision = revision + 1 WHERE id = ?").run(info.mimeType, info.durationSeconds, Bun.file(path).size, id);
          this.db.query("DELETE FROM audio_garbage WHERE storage_key = ?").run(row.storage_key);
          this.db.query("DELETE FROM audio_chunks WHERE audio_id = ?").run(id);
          this.invalidateTranscript(recordId);
          return this.records.get(userId, recordId);
        }).immediate();
      });
    } finally { this.busy.delete(id); }
  }
  private invalidateTranscript(recordId: string) {
    const now = new Date().toISOString();
    this.db.query("UPDATE reports SET record_id = NULL, revision = revision + 1, updated_at = ? WHERE record_id = ?").run(now, recordId);
    this.db.query(`UPDATE transcription_records SET source_type = 'manual', transcript_confirmed = 0,
      current_step = 2, revision = revision + 1, updated_at = ? WHERE id = ?`).run(now, recordId);
  }
  async remove(userId: string, recordId: string, id: string, revision: number) {
    const result = this.db.transaction(() => {
      const row = this.get(userId, recordId, id);
      if (this.busy.has(id) || row.revision !== revision) throw new AppError("CONFLICT", "錄音已有新版本或正在處理，請重新載入。");
      this.db.query("DELETE FROM record_audio WHERE id = ?").run(id);
      if (row.status === "complete") this.invalidateTranscript(recordId);
      return this.records.get(userId, recordId);
    }).immediate();
    await this.storage.cleanup();
    return result;
  }
  async read(userId: string, recordId: string, id: string) {
    const row = this.get(userId, recordId, id);
    if (row.status !== "complete") throw new AppError("CONFLICT", "請先完成錄音儲存。");
    const file = Bun.file(this.storage.path(row.storage_key));
    if (!await file.exists()) throw new AppError("NOT_FOUND", "音檔不存在。");
    return { file, metadata: present(row) };
  }
}
