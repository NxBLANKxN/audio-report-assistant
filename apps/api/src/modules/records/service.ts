import type { Database } from "bun:sqlite";
import { AppError } from "../../errors";
import { resolveTitle, type CollisionResolution } from "../../naming";
import { maximumTranscriptLength, segmentsSchema, transcriptText, type TranscriptSegment } from "../transcription/schema";
import { validateSegments } from "../transcription/transcript";
import { toTraditional } from "../transcription/traditional";

type RecordRow = {
  id: string; title: string; source_type: "pending" | "manual";
  transcript_text: string; transcript_confirmed: number; current_step: number;
  transcript_segments_json: string;
  revision: number; created_at: string; updated_at: string; report_id: string | null;
  audio_count: number; pending_audio_count: number; audio_name: string | null; audio_origin: "microphone" | "upload" | null;
  audio_mime: string | null; audio_size: number | null; audio_duration: number | null;
};
// A deleted report returns to step 4 without silently confirming a newer draft.
const availableStep = (row: RecordRow) => row.report_id ? 6 : (row.transcript_confirmed || row.current_step === 4) ? 4 : row.source_type === "manual" ? 3 : 2;
const present = (row: RecordRow) => ({
  id: row.id, title: row.title, sourceType: row.source_type, transcriptText: row.transcript_text,
  transcriptConfirmed: !!row.transcript_confirmed, reportId: row.report_id,
  transcriptSegments: JSON.parse(row.transcript_segments_json ?? "[]") as TranscriptSegment[],
  currentStep: Math.min(row.current_step, availableStep(row)), availableStep: availableStep(row),
  revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
  audioCount: row.audio_count,
  pendingAudioCount: row.pending_audio_count,
  audio: row.audio_name ? { name: row.audio_name, origin: row.audio_origin!, mimeType: row.audio_mime!, byteSize: row.audio_size!, durationSeconds: row.audio_duration! } : null,
});
const audioColumns = `(SELECT COUNT(*) FROM record_audio WHERE record_id = r.id) AS audio_count,
  (SELECT COUNT(*) FROM record_audio WHERE record_id = r.id AND status = 'uploading') AS pending_audio_count,
  a.original_name AS audio_name, a.origin AS audio_origin, a.mime_type AS audio_mime,
  a.byte_size AS audio_size, a.duration_seconds AS audio_duration`;
export type TranscriptionRecord = ReturnType<typeof present>;

export class RecordService {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  list(userId: string) {
    return this.db.query<RecordRow, [string]>(
      `SELECT r.id, r.title, r.source_type, r.transcript_confirmed, r.current_step,
        r.revision, r.created_at, r.updated_at, p.id AS report_id, ${audioColumns}
        FROM transcription_records r LEFT JOIN reports p ON p.record_id = r.id
        LEFT JOIN record_audio a ON a.id = (SELECT id FROM record_audio WHERE record_id = r.id AND status = 'complete' ORDER BY created_at, id LIMIT 1)
        WHERE r.user_id = ? ORDER BY r.updated_at DESC, r.id`,
    ).all(userId).map(row => {
      const { transcriptText: _text, transcriptSegments: _segments, ...summary } = present(row);
      return summary;
    });
  }
  get(userId: string, id: string): TranscriptionRecord {
    const row = this.db.query<RecordRow, [string, string]>(
      `SELECT r.*, p.id AS report_id, ${audioColumns} FROM transcription_records r
        LEFT JOIN reports p ON p.record_id = r.id LEFT JOIN record_audio a ON a.id = (SELECT id FROM record_audio WHERE record_id = r.id AND status = 'complete' ORDER BY created_at, id LIMIT 1) WHERE r.id = ? AND r.user_id = ?`,
    ).get(id, userId);
    if (!row) throw new AppError("NOT_FOUND", "找不到轉錄紀錄。");
    return present(row);
  }
  create(userId: string, title: string, collision?: CollisionResolution) {
    return this.db.transaction(() => {
      const resolved = resolveTitle(this.db, "record", userId, title, collision);
      const now = new Date().toISOString();
      if (resolved.target) {
        this.detachReports(userId, resolved.target.id, now);
        this.db.query("DELETE FROM transcription_jobs WHERE record_id = ?").run(resolved.target.id);
        this.db.query("DELETE FROM record_audio WHERE record_id = ?").run(resolved.target.id);
        this.db.query(`UPDATE transcription_records SET title = ?, source_type = 'pending', transcript_text = '', transcript_segments_json = '[]',
          transcript_confirmed = 0, current_step = 2, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(resolved.title, now, resolved.target.id, userId);
        return this.get(userId, resolved.target.id);
      }
      const id = crypto.randomUUID();
      this.db.query("INSERT INTO transcription_records (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, userId, resolved.title, now, now);
      return this.get(userId, id);
    }).immediate();
  }
  update(userId: string, id: string, revision: number, title: string, collision?: CollisionResolution) {
    return this.db.transaction(() => {
      const source = this.get(userId, id);
      if (source.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入後再編輯。");
      const resolved = resolveTitle(this.db, "record", userId, title, collision, source);
      const now = new Date().toISOString();
      if (resolved.target) {
        this.detachReports(userId, resolved.target.id, now);
        this.db.query("DELETE FROM transcription_jobs WHERE record_id = ?").run(resolved.target.id);
        this.db.query("UPDATE transcription_jobs SET status = 'cancelled', finished_at = ? WHERE record_id = ? AND status IN ('queued', 'running')").run(now, id);
        this.db.query("UPDATE transcription_jobs SET record_id = ? WHERE record_id = ?").run(resolved.target.id, id);
        this.db.query("DELETE FROM record_audio WHERE record_id = ?").run(resolved.target.id);
        this.db.query("UPDATE record_audio SET record_id = ? WHERE record_id = ?").run(resolved.target.id, id);
        this.db.query(`UPDATE transcription_records SET title = ?, source_type = ?, transcript_text = ?, transcript_segments_json = ?,
          transcript_confirmed = ?, current_step = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(resolved.title, source.sourceType, source.transcriptText, JSON.stringify(source.transcriptSegments), source.transcriptConfirmed ? 1 : 0,
            source.currentStep, now, resolved.target.id, userId);
        this.db.query("UPDATE reports SET record_id = ?, revision = revision + 1, updated_at = ? WHERE record_id = ? AND user_id = ?")
          .run(resolved.target.id, now, id, userId);
        this.db.query("DELETE FROM transcription_records WHERE id = ? AND user_id = ?").run(id, userId);
        return this.get(userId, resolved.target.id);
      }
      this.db.query("UPDATE transcription_records SET title = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?")
        .run(resolved.title, now, id, userId);
      return this.get(userId, id);
    }).immediate();
  }
  private detachReports(userId: string, id: string, now: string) {
    this.db.query("UPDATE reports SET record_id = NULL, revision = revision + 1, updated_at = ? WHERE record_id = ? AND user_id = ?")
      .run(now, id, userId);
  }
  delete(userId: string, id: string, revision: number) {
    return this.db.transaction(() => {
      const record = this.get(userId, id);
      if (record.revision !== revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入後再刪除。");
      // Detach, rather than delete, the report before removing the referenced row.
      this.db.query(`UPDATE reports SET record_id = NULL, revision = revision + 1, updated_at = ?
        WHERE record_id = ? AND user_id = ?`).run(new Date().toISOString(), id, userId);
      this.db.query("DELETE FROM transcription_records WHERE id = ? AND user_id = ?").run(id, userId);
      return { reportId: record.reportId };
    })();
  }
  chooseManual(userId: string, id: string, revision: number) {
    if (this.get(userId, id).pendingAudioCount) throw new AppError("BAD_REQUEST", "請先完成或刪除未完成錄音。");
    const result = this.db.query(`UPDATE transcription_records SET source_type = 'manual', current_step = 3,
      revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND revision = ?`)
      .run(new Date().toISOString(), id, userId, revision);
    if (!result.changes) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入。");
    return this.get(userId, id);
  }
  saveTranscript(userId: string, id: string, revision: number, text: string, confirm: boolean, segments?: TranscriptSegment[]) {
    return this.db.transaction(() => {
    const record = this.get(userId, id);
    if (record.pendingAudioCount) throw new AppError("BAD_REQUEST", "請先完成或刪除未完成錄音。");
    if (record.sourceType !== "manual") throw new AppError("BAD_REQUEST", "請先選擇逐字稿來源。");
    const canonical = segments === undefined ? (text === record.transcriptText ? record.transcriptSegments : []) : validateSegments(this.db, id, segments);
    if (canonical.length && text !== transcriptText(canonical)) throw new AppError("BAD_REQUEST", "逐字稿文字與時間區段不一致。");
    const converted = segmentsSchema.parse(canonical.map(segment => ({ ...segment, text: toTraditional(segment.text), speaker: segment.speaker === null ? null : toTraditional(segment.speaker) })));
    const convertedText = converted.length ? transcriptText(converted) : toTraditional(text);
    if (convertedText.length > maximumTranscriptLength) throw new AppError("BAD_REQUEST", "逐字稿內容過長。");
    const result = this.db.query(`UPDATE transcription_records SET transcript_text = ?, transcript_segments_json = ?, transcript_confirmed = ?, current_step = ?,
      revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND revision = ?`)
      .run(convertedText, JSON.stringify(converted), confirm ? 1 : 0, confirm ? (record.reportId ? 5 : 4) : 3, new Date().toISOString(), id, userId, revision);
    if (!result.changes) throw new AppError("CONFLICT", "紀錄已有新版本，文字尚未儲存，請先保留你的內容。");
    return this.get(userId, id);
    }).immediate();
  }
  setStep(userId: string, id: string, revision: number, step: number) {
    const record = this.get(userId, id);
    if (step > 2 && record.pendingAudioCount) throw new AppError("BAD_REQUEST", "請先完成或刪除未完成錄音。");
    if (step > record.availableStep || step < 2 || step > 6) throw new AppError("BAD_REQUEST", "請先完成前面的步驟。");
    const result = this.db.query(`UPDATE transcription_records SET current_step = ?, revision = revision + 1, updated_at = ?
      WHERE id = ? AND user_id = ? AND revision = ?`).run(step, new Date().toISOString(), id, userId, revision);
    if (!result.changes) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入。");
    return this.get(userId, id);
  }
}
