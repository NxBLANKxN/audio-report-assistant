import type { Database } from "bun:sqlite";
import { rename } from "node:fs/promises";
import { AudioStorage } from "./storage";
import { AudioClipService, maxRecordingSeconds } from "./clips";
import { AppError } from "../../errors";
import { probeAudio, type AudioInfo } from "./probe";
import type { RecordService } from "../records/service";

export type AudioOptions = { directory: string; maxBytes?: number; ffprobePath?: string; ffmpegPath?: string; chunkBytes?: number; probe?: (path: string) => Promise<AudioInfo> };
export class AudioService {
  // A bounded process-local lock prevents concurrent large uploads from exhausting memory.
  private uploading = false;
  private readonly storage: AudioStorage;
  readonly clips: AudioClipService;
  private readonly db: Database;
  private readonly records: RecordService;
  private readonly options?: AudioOptions;
  constructor(db: Database, records: RecordService, options?: AudioOptions) {
    this.db = db; this.records = records; this.options = options;
    this.storage = new AudioStorage(db, options?.directory);
    this.clips = new AudioClipService(db, records, this.storage, options);
  }
  get maxBytes() { return this.options?.maxBytes ?? 100 * 1024 * 1024; }
  cleanup() { return this.storage.cleanup(); }
  async upload(userId: string, id: string, revision: number, file: File, origin: "microphone" | "upload") {
    const existing = this.records.get(userId, id);
    if (existing.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入。");
    if (!file.size || file.size > this.maxBytes) throw new AppError("PAYLOAD_TOO_LARGE", `音檔不得為空且不可超過 ${Math.floor(this.maxBytes / 1024 / 1024)} MiB。`);
    if (this.uploading) throw new AppError("TOO_MANY_REQUESTS", "目前正在處理另一個音檔，請稍後重試。");
    const key = `${crypto.randomUUID()}.audio`;
    const finalPath = this.storage.path(key);
    const temporary = finalPath + ".part";
    this.uploading = true;
    try { return await this.storage.candidate(key, async () => {
      await Bun.write(temporary, file);
      const info = await (this.options!.probe ?? (path => probeAudio(path, this.options!.ffprobePath)))(temporary);
      if (info.durationSeconds > maxRecordingSeconds) throw new AppError("BAD_REQUEST", "單段音訊最長為 24 小時。");
      await rename(temporary, finalPath);
      const result = this.db.transaction(() => {
        const current = this.records.get(userId, id);
        if (current.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，音檔尚未儲存，請重新載入。");
        const now = new Date().toISOString();
        this.db.query("DELETE FROM record_audio WHERE record_id = ?").run(id);
        this.db.query("INSERT INTO record_audio (id, record_id, storage_key, original_name, origin, mime_type, byte_size, duration_seconds, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'complete')")
          .run(crypto.randomUUID(), id, key, Array.from(file.name.replace(/[\x00-\x1f\x7f/\\]/g, "_")).slice(0, 200).join("") || "audio", origin, info.mimeType, file.size, info.durationSeconds, now);
        this.db.query("DELETE FROM audio_garbage WHERE storage_key = ?").run(key);
        // A new source invalidates the transcript. Keep the old report separately.
        this.db.query("UPDATE reports SET record_id = NULL, revision = revision + 1, updated_at = ? WHERE record_id = ?").run(now, id);
        this.db.query(`UPDATE transcription_records SET source_type = 'manual', transcript_text = '', transcript_confirmed = 0,
          current_step = 3, revision = revision + 1, updated_at = ? WHERE id = ?`).run(now, id);
        return this.records.get(userId, id);
      }).immediate();
      return result;
    }); } finally { this.uploading = false; }
  }
  async read(userId: string, id: string, clipId?: string) {
    if (clipId) return this.clips.read(userId, id, clipId);
    const record = this.records.get(userId, id);
    const row = this.db.query<{ storage_key: string }, [string]>("SELECT storage_key FROM record_audio WHERE record_id = ? AND status = 'complete' ORDER BY created_at, id LIMIT 1").get(id);
    if (!row || !record.audio) throw new AppError("NOT_FOUND", "找不到音檔。");
    const file = Bun.file(this.storage.path(row.storage_key));
    if (!await file.exists()) throw new AppError("NOT_FOUND", "音檔不存在，請重新上傳。");
    return { file, metadata: record.audio };
  }
}
