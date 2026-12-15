import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { AppError } from "../../errors";
import type { RecordService } from "../records/service";
import { maximumSegments, maximumTranscriptLength, segmentsSchema, transcriptText } from "./schema";
import { toTraditional } from "./traditional";
import type { LiveWorker, LiveWorkerFactory, LiveWord } from "./live-provider";

type Status = "starting" | "listening" | "finished" | "failed" | "cancelled";
type Session = { id: string; user_id: string; record_id: string; audio_id: string; storage_key: string; status: Status; next_sequence: number; samples: number; last_digest: string | null; confirmed_count: number; characters: number; provisional_json: string; error: string | null; created_at: string; updated_at: string };
type Clip = { id: string; original_name: string; storage_key: string; status: string; duration_seconds: number; origin: string };
type Active = { id: string; abort: AbortController; worker?: LiveWorker; opening?: Promise<LiveWorker>; touched: number; watch?: ReturnType<typeof setInterval>; pending?: { sequence: number; digest: string; task: Promise<void> } };
export class LiveTranscriptionService {
  private active: Active | null = null;
  private readonly db: Database;
  private readonly records: RecordService;
  private readonly factory?: LiveWorkerFactory;
  constructor(db: Database, records: RecordService, factory?: LiveWorkerFactory) {
    this.db = db; this.records = records; this.factory = factory;
    db.query("UPDATE live_transcription_sessions SET status = 'failed', provisional_json = '[]', error = ?, updated_at = ? WHERE status IN ('starting','listening')")
      .run("服務曾中斷，請使用保留的錄音重新轉錄。", new Date().toISOString());
  }
  get available() { return !!this.factory; }
  get busy() { return this.active !== null; }
  private row(userId: string, id: string) {
    const row = this.db.query<Session, [string, string]>("SELECT * FROM live_transcription_sessions WHERE id = ? AND user_id = ?").get(id, userId);
    if (!row) throw new AppError("NOT_FOUND", "找不到即時轉錄工作。");
    this.records.get(userId, row.record_id);
    return row;
  }
  get(userId: string, id: string, after = 0) {
    const row = this.row(userId, id);
    const confirmed = this.db.query<{ ordinal: number; start_seconds: number; end_seconds: number; text: string }, [string, number]>("SELECT ordinal, start_seconds, end_seconds, text FROM live_transcription_segments WHERE session_id = ? AND ordinal >= ? ORDER BY ordinal LIMIT 200").all(id, after)
      .map(item => ({ ordinal: item.ordinal, startSeconds: item.start_seconds, endSeconds: item.end_seconds, text: item.text }));
    return { id, audioId: row.audio_id, status: row.status, error: row.error, nextSequence: row.next_sequence, seconds: row.samples / 16000, count: row.confirmed_count, confirmed, provisional: JSON.parse(row.provisional_json) as LiveWord[] };
  }
  private clip(userId: string, recordId: string, audioId: string) {
    this.records.get(userId, recordId);
    const clip = this.db.query<Clip, [string, string]>("SELECT id, original_name, storage_key, status, duration_seconds, origin FROM record_audio WHERE id = ? AND record_id = ?").get(audioId, recordId);
    if (!clip) throw new AppError("NOT_FOUND", "找不到錄音來源。");
    return clip;
  }
  async start(userId: string, recordId: string, audioId: string) {
    if (!this.factory) throw new AppError("SERVICE_UNAVAILABLE", "即時轉錄服務尚未啟用。");
    const clip = this.clip(userId, recordId, audioId);
    if (clip.status !== "uploading" || clip.origin !== "microphone") throw new AppError("BAD_REQUEST", "即時轉錄僅適用於尚在錄製的音檔。");
    if (this.busy || this.db.query("SELECT id FROM transcription_jobs WHERE status IN ('queued','running') LIMIT 1").get()) throw new AppError("CONFLICT", "GPU 正在轉錄，請等待完成後再開始即時轉錄。");
    const id = crypto.randomUUID(), now = new Date().toISOString();
    this.db.query("INSERT INTO live_transcription_sessions (id,user_id,record_id,audio_id,storage_key,status,created_at,updated_at) VALUES (?,?,?,?,?,'starting',?,?)").run(id, userId, recordId, audioId, clip.storage_key, now, now);
    const active: Active = { id, abort: new AbortController(), touched: Date.now() };
    this.active = active;
    active.watch = setInterval(() => {
      const exists = this.db.query("SELECT id FROM live_transcription_sessions WHERE id = ?").get(id);
      if (!exists || (!active.pending && Date.now() - active.touched > 90000)) void this.fail(active, "即時連線已中斷，錄音仍可使用批次轉錄。");
    }, 5000);
    active.watch.unref();
    try {
      active.opening = this.factory(active.abort.signal);
      active.worker = await active.opening;
      if (active.abort.signal.aborted) { await active.worker.close(); throw new Error("cancelled"); }
      const changed = this.db.query("UPDATE live_transcription_sessions SET status = 'listening', updated_at = ? WHERE id = ? AND status = 'starting'").run(new Date().toISOString(), id);
      if (!changed.changes) throw new Error("Live source was removed");
      active.touched = Date.now();
      return this.get(userId, id);
    } catch { await this.fail(active, "無法啟動 GPU 即時轉錄，請檢查後端日誌；錄音可繼續保存。"); throw new AppError("SERVICE_UNAVAILABLE", "無法啟動 GPU 即時轉錄，請檢查模型與 CUDA 設定。"); }
  }
  async append(userId: string, id: string, sequence: number, pcm: string, final: boolean, after = 0) {
    const row = this.row(userId, id);
    if (!Number.isSafeInteger(sequence) || sequence < 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(pcm)) throw new AppError("BAD_REQUEST", "PCM 區塊格式不正確。");
    const bytes = Buffer.from(pcm, "base64");
    if (bytes.length > 160000 || bytes.length % 2 || (!final && bytes.length !== 160000)) throw new AppError("BAD_REQUEST", "即時音訊需為 16 kHz 單聲道 PCM16，每塊五秒，尾段可較短。");
    const digest = createHash("sha256").update(bytes).update(final ? "final" : "more").digest("hex");
    if (sequence === row.next_sequence - 1 && digest === row.last_digest) return this.get(userId, id, after);
    const active = this.active;
    if (row.status !== "listening" || active?.id !== id || !active.worker) throw new AppError("CONFLICT", "即時轉錄已停止，請保留錄音並使用批次轉錄。");
    if (sequence !== row.next_sequence) throw new AppError("CONFLICT", "請依序傳送即時音訊。");
    if (active.pending) {
      if (active.pending.sequence !== sequence || active.pending.digest !== digest) throw new AppError("CONFLICT", "正在處理前一個即時區塊。");
      await active.pending.task;
      return this.get(userId, id, after);
    }
    if (row.samples + bytes.length / 2 > 86400 * 16000) throw new AppError("BAD_REQUEST", "單段錄音最長 24 小時。");
    active.touched = Date.now();
    const task = this.process(active, row, pcm, digest, bytes.length / 2, final);
    active.pending = { sequence, digest, task };
    try { await task; return this.get(userId, id, after); }
    finally { active.pending = undefined; active.touched = Date.now(); }
  }
  private async process(active: Active, row: Session, pcm: string, digest: string, samples: number, final: boolean) {
    try {
      const result = await active.worker!.append(pcm, final);
      if (active.abort.signal.aborted) throw new Error("cancelled");
      if (result.samples !== row.samples + samples) throw new Error("PCM sample count mismatch");
      const last = this.db.query<{ end_seconds: number }, [string]>("SELECT end_seconds FROM live_transcription_segments WHERE session_id = ? ORDER BY ordinal DESC LIMIT 1").get(row.id)?.end_seconds ?? 0;
      let end = last;
      const convert = (items: LiveWord[]) => items.map(item => {
        if (!Number.isFinite(item.startSeconds) || !Number.isFinite(item.endSeconds) || item.startSeconds < end - 0.001 || item.endSeconds <= item.startSeconds || item.endSeconds > result.samples / 16000 + 0.01) throw new Error("Invalid live timestamp");
        end = item.endSeconds;
        return { ...item, text: toTraditional(item.text) };
      });
      const confirmed = convert(result.confirmed), provisional = convert(result.provisional);
      const characters = confirmed.reduce((sum, item) => sum + item.text.length + 1, row.characters);
      if (row.confirmed_count + confirmed.length > maximumSegments || characters + provisional.reduce((sum, item) => sum + item.text.length + 1, 0) > maximumTranscriptLength || (final && provisional.length)) throw new Error("Live result limit exceeded or unfinalized tail");
      this.db.transaction(() => {
        const changed = this.db.query("UPDATE live_transcription_sessions SET status = ?, next_sequence = next_sequence + 1, samples = ?, last_digest = ?, confirmed_count = ?, characters = ?, provisional_json = ?, updated_at = ? WHERE id = ? AND status = 'listening'")
          .run(final ? "finished" : "listening", result.samples, digest, row.confirmed_count + confirmed.length, characters, JSON.stringify(provisional), new Date().toISOString(), row.id);
        if (!changed.changes) throw new Error("Live source no longer available");
        const insert = this.db.query("INSERT INTO live_transcription_segments VALUES (?,?,?,?,?)");
        confirmed.forEach((item, index) => insert.run(row.id, row.confirmed_count + index, item.startSeconds, item.endSeconds, item.text));
      }).immediate();
      if (final) await this.release(active);
    } catch {
      await this.fail(active, "即時轉錄中斷或積壓，錄音仍保留，請改用音檔轉錄。");
      throw new AppError("SERVICE_UNAVAILABLE", "即時轉錄失敗，錄音仍會繼續保存。");
    }
  }
  private async release(active: Active) {
    clearInterval(active.watch); active.abort.abort();
    const worker = active.worker ?? await active.opening?.catch(() => undefined);
    await worker?.close();
    if (this.active === active) this.active = null;
  }
  private async fail(active: Active, error: string) {
    this.db.query("UPDATE live_transcription_sessions SET status = 'failed', provisional_json = '[]', error = ?, updated_at = ? WHERE id = ? AND status IN ('starting','listening')").run(error, new Date().toISOString(), active.id);
    await this.release(active);
  }
  async cancel(userId: string, id: string) {
    this.row(userId, id);
    this.db.query("UPDATE live_transcription_sessions SET status = 'cancelled', provisional_json = '[]', updated_at = ? WHERE id = ? AND status IN ('starting','listening')").run(new Date().toISOString(), id);
    if (this.active?.id === id) await this.release(this.active);
    return this.get(userId, id);
  }
  list(userId: string, recordId: string) {
    this.records.get(userId, recordId);
    const sessions = this.db.query<Session & { name: string }, [string, string]>("SELECT s.*, a.original_name AS name FROM live_transcription_sessions s JOIN record_audio a ON a.id = s.audio_id WHERE s.user_id = ? AND s.record_id = ? ORDER BY s.created_at DESC, s.rowid DESC").all(userId, recordId);
    const clips = this.db.query<Clip, [string]>("SELECT id, original_name, storage_key, status, duration_seconds, origin FROM record_audio WHERE record_id = ? ORDER BY created_at, id").all(recordId);
    const complete = clips.length > 0 && clips.every(clip => clip.status === "complete" && sessions.find(session => session.audio_id === clip.id)?.status === "finished");
    return { canApply: complete, sessions: sessions.map(row => ({ id: row.id, audioId: row.audio_id, name: row.name, status: row.status, seconds: row.samples / 16000, count: row.confirmed_count, error: row.error })) };
  }
  apply(userId: string, recordId: string, revision: number) {
    return this.db.transaction(() => {
      const record = this.records.get(userId, recordId);
      if (record.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入。");
      const overview = this.list(userId, recordId);
      if (!overview.canApply) throw new AppError("BAD_REQUEST", "請先完成所有錄音與即時轉錄，或使用音檔批次轉錄。");
      const clips = this.db.query<Clip, [string]>("SELECT id, original_name, storage_key, status, duration_seconds, origin FROM record_audio WHERE record_id = ? ORDER BY created_at, id").all(recordId);
      let totalCount = 0, totalCharacters = 0;
      if (clips.length > 1000) throw new AppError("BAD_REQUEST", "單筆紀錄的音段過多，請拆分紀錄。");
      const segments = clips.flatMap(clip => {
        const summary = overview.sessions.find(item => item.audioId === clip.id)!;
        const session = this.row(userId, summary.id);
        totalCount += session.confirmed_count; totalCharacters += session.characters;
        if (totalCount > maximumSegments || totalCharacters > maximumTranscriptLength) throw new AppError("BAD_REQUEST", "即時逐字稿合計超過單筆上限，請拆分紀錄。");
        if (session.storage_key !== clip.storage_key || Math.abs(session.samples / 16000 - clip.duration_seconds) > 0.75) throw new AppError("CONFLICT", "即時音訊與錄音長度不符，請改用音檔批次轉錄。");
        return this.db.query<{ start_seconds: number; end_seconds: number; text: string }, [string]>("SELECT start_seconds, end_seconds, text FROM live_transcription_segments WHERE session_id = ? ORDER BY ordinal").all(session.id)
          .map(item => ({ audioId: clip.id, audioName: clip.original_name, startSeconds: item.start_seconds, endSeconds: Math.min(item.end_seconds, clip.duration_seconds), text: item.text, speaker: null }));
      }).filter(item => item.endSeconds > item.startSeconds);
      const validated = segmentsSchema.parse(segments);
      return this.records.saveTranscript(userId, recordId, revision, transcriptText(validated), false, validated);
    }).immediate();
  }
  async close() {
    if (!this.active) return;
    const active = this.active, pending = active.pending?.task;
    await this.fail(active, "服務已停止，請使用保留的錄音重新轉錄。");
    await pending?.catch(() => {});
  }
}
