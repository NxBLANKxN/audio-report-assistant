import type { Database } from "bun:sqlite";
import { AppError } from "../../errors";
import { resolveTitle, type CollisionResolution } from "../../naming";
import type { Template } from "../templates/service";

type ReportRow = {
  id: string; title: string; template_id: string | null; template_snapshot_json: string;
  content_markdown: string; revision: number; created_at: string; updated_at: string; record_id: string | null;
};
const present = (row: ReportRow) => ({
  id: row.id, title: row.title, templateId: row.template_id, recordId: row.record_id,
  templateSnapshot: JSON.parse(row.template_snapshot_json) as Template,
  contentMarkdown: row.content_markdown, revision: row.revision,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
export type Report = ReturnType<typeof present>;

export function renderTemplate(title: string, template: Template) {
  return [`# ${title}`, ...template.sections.map(section =>
    `## ${section.heading}\n\n${section.defaultContentMarkdown}`.trimEnd(),
  )].join("\n\n") + "\n";
}

export class ReportService {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  list(userId: string) {
    return this.db.query<{ id: string; title: string; revision: number; updated_at: string }, [string]>(
      "SELECT id, title, revision, updated_at FROM reports WHERE user_id = ? ORDER BY updated_at DESC, id",
    ).all(userId).map(row => ({ id: row.id, title: row.title, revision: row.revision, updatedAt: row.updated_at }));
  }
  get(userId: string, id: string): Report {
    const row = this.db.query<ReportRow, [string, string]>("SELECT * FROM reports WHERE id = ? AND user_id = ?").get(id, userId);
    if (!row) throw new AppError("NOT_FOUND", "找不到報告。");
    return present(row);
  }
  create(userId: string, title: string, template: Template, record?: { id: string; revision: number }, collision?: CollisionResolution) {
    return this.db.transaction(() => {
      if (!this.db.query("SELECT id FROM templates WHERE id = ? AND user_id = ?").get(template.id, userId)) {
        throw new AppError("NOT_FOUND", "找不到範本。");
      }
      if (record) {
        const source = this.db.query<{ revision: number; transcript_confirmed: number }, [string, string]>(
          "SELECT revision, transcript_confirmed FROM transcription_records WHERE id = ? AND user_id = ?",
        ).get(record.id, userId);
        if (!source) throw new AppError("NOT_FOUND", "找不到轉錄紀錄。");
        if (this.db.query("SELECT id FROM record_audio WHERE record_id = ? AND status = 'uploading' LIMIT 1").get(record.id)) throw new AppError("BAD_REQUEST", "請先完成或刪除未完成錄音。");
        if (source.revision !== record.revision) throw new AppError("CONFLICT", "紀錄已有新版本，請重新載入。");
        if (!source.transcript_confirmed) throw new AppError("BAD_REQUEST", "請先確認逐字稿，或明確選擇略過。");
        if (this.db.query("SELECT id FROM reports WHERE record_id = ?").get(record.id)) {
          throw new AppError("CONFLICT", "此紀錄已有報告，請接續編輯既有報告。");
        }
      }
      const resolved = resolveTitle(this.db, "report", userId, title, collision);
      const now = new Date().toISOString();
      const id = resolved.target?.id ?? crypto.randomUUID();
      if (resolved.target) {
        const target = this.get(userId, id);
        if (target.recordId && target.recordId !== record?.id) this.resetRecord(userId, target.recordId, now);
        this.db.query(`UPDATE reports SET title = ?, template_id = ?, template_snapshot_json = ?, content_markdown = ?,
          record_id = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(resolved.title, template.id, JSON.stringify(template), renderTemplate(resolved.title, template), record?.id ?? null, now, id, userId);
      } else {
        this.db.query("INSERT INTO reports (id, user_id, template_id, title, template_snapshot_json, content_markdown, created_at, updated_at, record_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, userId, template.id, resolved.title, JSON.stringify(template), renderTemplate(resolved.title, template), now, now, record?.id ?? null);
      }
      if (record) this.db.query("UPDATE transcription_records SET current_step = 5, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?")
        .run(now, record.id, userId);
      return this.get(userId, id);
    }).immediate();
  }
  update(userId: string, id: string, revision: number, title: string, content: string, collision?: CollisionResolution,
    aiSource?: { recordId: string; recordRevision: number }) {
    return this.db.transaction(() => {
      const source = this.get(userId, id);
      if (source.revision !== revision) throw new AppError("CONFLICT", "報告已有新版本，請先保存你的文字，再重新載入。");
      if (aiSource) {
        if (title !== source.title || collision || !content.trim()) throw new AppError("BAD_REQUEST", "套用候選稿只允許更新報告正文。");
        // Check the transcript and report together under the same SQLite write lock.
        const record = this.db.query<{ revision: number; transcript_confirmed: number; transcript_text: string }, [string, string]>(
          "SELECT revision, transcript_confirmed, transcript_text FROM transcription_records WHERE id = ? AND user_id = ?",
        ).get(aiSource.recordId, userId);
        if (source.recordId !== aiSource.recordId || !record || record.revision !== aiSource.recordRevision ||
            !record.transcript_confirmed || !record.transcript_text.trim()) {
          throw new AppError("CONFLICT", "逐字稿或來源關聯已變更，請重新載入並重新整理報告。");
        }
      }
      const resolved = resolveTitle(this.db, "report", userId, title, collision, source);
      const now = new Date().toISOString();
      if (resolved.target) {
        const target = this.get(userId, resolved.target.id);
        if (target.recordId && target.recordId !== source.recordId) this.resetRecord(userId, target.recordId, now);
        // Remove the source only after all ownership/revision checks; transaction
        // rollback protects both reports if reassignment fails.
        this.db.query("DELETE FROM reports WHERE id = ? AND user_id = ?").run(source.id, userId);
        this.db.query(`UPDATE reports SET title = ?, template_id = ?, template_snapshot_json = ?, content_markdown = ?,
          record_id = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(resolved.title, source.templateId, JSON.stringify(source.templateSnapshot), content, source.recordId, now, target.id, userId);
        if (source.recordId) this.db.query("UPDATE transcription_records SET current_step = 5, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?")
          .run(now, source.recordId, userId);
        return this.get(userId, target.id);
      }
      this.db.query("UPDATE reports SET title = ?, content_markdown = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?")
        .run(resolved.title, content, now, id, userId);
      return this.get(userId, id);
    }).immediate();
  }
  private resetRecord(userId: string, id: string, now: string) {
    this.db.query("UPDATE transcription_records SET current_step = 4, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(now, id, userId);
  }
  delete(userId: string, id: string, revision: number) {
    return this.db.transaction(() => {
      const report = this.get(userId, id);
      const result = this.db.query("DELETE FROM reports WHERE id = ? AND user_id = ? AND revision = ?").run(id, userId, revision);
      if (!result.changes) throw new AppError("CONFLICT", "報告已有新版本，請重新載入後再刪除。");
      if (report.recordId) this.db.query(`UPDATE transcription_records SET current_step = 4,
        revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ?`)
        .run(new Date().toISOString(), report.recordId, userId);
      return report.recordId;
    })();
  }
}
