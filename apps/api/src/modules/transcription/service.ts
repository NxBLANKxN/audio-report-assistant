import type { Database } from "bun:sqlite";
import { resolve } from "node:path";
import { AppError } from "../../errors";
import type { RecordService } from "../records/service";
import type { AudioSnapshot, TranscriptionProvider, TranscriptionResult } from "./contracts";
import { segmentsSchema, transcriptText } from "./schema";
import { validateSegments } from "./transcript";

type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
type Snapshot = { clips: AudioSnapshot[]; model: "large-v3"; computeType: "int8_float16"; chunkSeconds: 300 };
type JobRow = { id: string; user_id: string; record_id: string; status: JobStatus; progress: number; language: "zh" | "auto"; snapshot_json: string; raw_result_json: string | null; result_json: string | null; error: string | null; created_at: string; started_at: string | null; finished_at: string | null };
export type TranscriptionOptions = { provider: TranscriptionProvider; audioDirectory: string; convert: (text: string) => string; liveBusy?: () => boolean };
const present = (row: JobRow) => ({ id: row.id, recordId: row.record_id, status: row.status, progress: row.progress, language: row.language, error: row.error, createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at });

/** SQLite stores jobs/results; a single API-owned queue serializes GPU work. */
export class TranscriptionService {
  private readonly db: Database;
  private readonly records: RecordService;
  private readonly options?: TranscriptionOptions;
  private task: Promise<void> | null = null;
  private active: { id: string; controller: AbortController } | null = null;
  private closing = false;
  constructor(db: Database, records: RecordService, options?: TranscriptionOptions) {
    this.db = db; this.records = records; this.options = options;
    this.db.query("UPDATE transcription_jobs SET status = 'failed', error = ?, finished_at = ? WHERE status IN ('queued', 'running')")
      .run("服務曾中斷，請重新轉錄。", new Date().toISOString());
  }
  get available() { return !!this.options; }
  private row(userId: string, id: string) {
    const row = this.db.query<JobRow, [string, string]>("SELECT * FROM transcription_jobs WHERE id = ? AND user_id = ?").get(id, userId);
    if (!row) throw new AppError("NOT_FOUND", "找不到轉錄任務。");
    return row;
  }
  latest(userId: string, recordId: string) {
    this.records.get(userId, recordId);
    const row = this.db.query<JobRow, [string, string]>("SELECT * FROM transcription_jobs WHERE record_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(recordId, userId);
    return row ? present(row) : null;
  }
  get(userId: string, id: string) { return present(this.row(userId, id)); }
  result(userId: string, id: string) {
    const row = this.row(userId, id);
    if (row.status !== "succeeded" || !row.result_json) throw new AppError("BAD_REQUEST", "轉錄結果尚未完成。");
    return { result: JSON.parse(row.result_json) as TranscriptionResult };
  }
  private clips(recordId: string): AudioSnapshot[] {
    return this.db.query<{ id: string; original_name: string; storage_key: string; revision: number; duration_seconds: number }, [string]>("SELECT id, original_name, storage_key, revision, duration_seconds FROM record_audio WHERE record_id = ? AND status = 'complete' ORDER BY created_at, id")
      .all(recordId).map(row => ({ id: row.id, name: row.original_name, storageKey: row.storage_key, revision: row.revision, durationSeconds: row.duration_seconds }));
  }
  private sourceCurrent(recordId: string, snapshot: Snapshot) {
    if (this.db.query("SELECT id FROM record_audio WHERE record_id = ? AND status != 'complete' LIMIT 1").get(recordId)) return false;
    return JSON.stringify(this.clips(recordId)) === JSON.stringify(snapshot.clips);
  }
  start(userId: string, recordId: string, revision: number, language: "zh" | "auto") {
    if (!this.options || this.closing) throw new AppError("SERVICE_UNAVAILABLE", "轉錄服務尚未啟用，請檢查後端轉錄設定。");
    if (this.options.liveBusy?.()) throw new AppError("CONFLICT", "GPU 正在即時轉錄，請停止即時工作後再使用音檔轉錄。");
    const job = this.db.transaction(() => {
      const record = this.records.get(userId, recordId);
      if (record.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入後轉錄。");
      if (record.pendingAudioCount) throw new AppError("BAD_REQUEST", "請先完成或刪除未完成錄音。");
      const clips = this.clips(recordId);
      if (!clips.length) throw new AppError("BAD_REQUEST", "請先新增已儲存的音檔。");
      if (clips.length > 1000) throw new AppError("BAD_REQUEST", "單筆轉錄最多處理 1000 個音段，請拆分紀錄。");
      if (this.db.query("SELECT id FROM transcription_jobs WHERE record_id = ? AND status IN ('queued', 'running')").get(recordId)) throw new AppError("CONFLICT", "這筆紀錄已有進行中的轉錄。");
      const count = this.db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM transcription_jobs WHERE status IN ('queued', 'running')").get()!.count;
      if (count >= 64) throw new AppError("TOO_MANY_REQUESTS", "轉錄佇列已滿，請稍後再試。");
      const id = crypto.randomUUID();
      const snapshot: Snapshot = { clips, model: "large-v3", computeType: "int8_float16", chunkSeconds: 300 };
      this.db.query("INSERT INTO transcription_jobs (id, user_id, record_id, status, language, snapshot_json, created_at) VALUES (?, ?, ?, 'queued', ?, ?, ?)")
        .run(id, userId, recordId, language, JSON.stringify(snapshot), new Date().toISOString());
      return this.get(userId, id);
    }).immediate();
    this.kick();
    return job;
  }
  cancel(userId: string, id: string) {
    const row = this.row(userId, id);
    if (!["queued", "running"].includes(row.status)) return present(row);
    this.db.query("UPDATE transcription_jobs SET status = 'cancelled', error = NULL, finished_at = ? WHERE id = ? AND status IN ('queued', 'running')")
      .run(new Date().toISOString(), id);
    if (this.active?.id === id) this.active.controller.abort();
    return this.get(userId, id);
  }
  apply(userId: string, id: string, revision: number) {
    return this.db.transaction(() => {
      const job = this.row(userId, id);
      const record = this.records.get(userId, job.record_id);
      if (record.revision !== revision) throw new AppError("CONFLICT", "逐字稿已有新版本，請重新載入後確認套用。");
      if (job.status !== "succeeded" || !job.result_json) throw new AppError("BAD_REQUEST", "轉錄結果尚未完成。");
      if (!this.sourceCurrent(job.record_id, JSON.parse(job.snapshot_json))) throw new AppError("CONFLICT", "音檔來源已變更，請重新轉錄。");
      const result = JSON.parse(job.result_json) as TranscriptionResult;
      const segments = validateSegments(this.db, job.record_id, result.segments);
      this.db.query("UPDATE transcription_records SET source_type = 'manual', transcript_text = ?, transcript_segments_json = ?, transcript_confirmed = 0, current_step = 3, revision = revision + 1, updated_at = ? WHERE id = ?")
        .run(transcriptText(segments), JSON.stringify(segments), new Date().toISOString(), job.record_id);
      return this.records.get(userId, job.record_id);
    }).immediate();
  }
  private kick() {
    if (this.task || this.closing) return;
    this.task = this.drain().catch(error => console.error("Transcription queue failed", { message: error instanceof Error ? error.message : "unknown" })).finally(() => {
      this.task = null;
      if (!this.closing && this.db.query("SELECT id FROM transcription_jobs WHERE status = 'queued' LIMIT 1").get()) this.kick();
    });
  }
  private async drain() {
    while (!this.closing) {
      const job = this.db.query<JobRow, []>("SELECT * FROM transcription_jobs WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1").get();
      if (!job) return;
      const controller = new AbortController(); this.active = { id: job.id, controller };
      const snapshot = JSON.parse(job.snapshot_json) as Snapshot;
      this.db.query("UPDATE transcription_jobs SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'").run(new Date().toISOString(), job.id);
      const checkSource = () => {
        const current = this.db.query<{ status: string }, [string]>("SELECT status FROM transcription_jobs WHERE id = ?").get(job.id);
        if (current?.status !== "running") { controller.abort(); return; }
        if (!this.sourceCurrent(job.record_id, snapshot)) {
          this.db.query("UPDATE transcription_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'").run("音檔來源已變更，請重新轉錄。", new Date().toISOString(), job.id);
          controller.abort();
        }
      };
      const monitor = setInterval(checkSource, 250);
      let lastWrite = 0, progress = 0;
      try {
        checkSource();
        if (controller.signal.aborted) continue;
        const clips = snapshot.clips.map(clip => {
          if (!/^[a-f0-9-]{36}\.audio$/.test(clip.storageKey)) throw new Error("Invalid private audio key");
          return { ...clip, path: resolve(this.options!.audioDirectory, clip.storageKey) };
        });
        const output = await this.options!.provider.transcribe({ clips, language: job.language, signal: controller.signal, onProgress: value => {
          if (!Number.isFinite(value) || value < progress || value < 0 || value > 1) return;
          const next = Math.min(value, 0.99), now = Date.now();
          if (next > progress && (now - lastWrite >= 250 || next === 0.99)) {
            this.db.query("UPDATE transcription_jobs SET progress = ? WHERE id = ? AND status = 'running'").run(next, job.id);
            progress = next; lastWrite = now;
          }
        } });
        checkSource();
        if (controller.signal.aborted) continue;
        const rawSegments = validateSegments(this.db, job.record_id, output.segments);
        const converted = segmentsSchema.parse(rawSegments.map(segment => ({ ...segment, text: this.options!.convert(segment.text) })));
        const raw = { language: output.language, text: transcriptText(rawSegments), segments: rawSegments };
        const result = { language: output.language, text: transcriptText(converted), segments: converted };
        this.db.query("UPDATE transcription_jobs SET status = 'succeeded', progress = 1, raw_result_json = ?, result_json = ?, finished_at = ? WHERE id = ? AND status = 'running'")
          .run(JSON.stringify(raw), JSON.stringify(result), new Date().toISOString(), job.id);
      } catch (error) {
        const message = error instanceof AppError ? error.message : "轉錄失敗，請檢查服務設定或稍後重試。";
        this.db.query("UPDATE transcription_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'").run(message, new Date().toISOString(), job.id);
      } finally { clearInterval(monitor); this.active = null; }
    }
  }
  async close() {
    this.closing = true;
    this.db.query("UPDATE transcription_jobs SET status = 'failed', error = ?, finished_at = ? WHERE status IN ('queued', 'running')").run("服務已停止，請重新轉錄。", new Date().toISOString());
    this.active?.controller.abort();
    await this.task;
  }
}
