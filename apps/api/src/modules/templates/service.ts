import type { Database } from "bun:sqlite";
import { AppError } from "../../errors";

export type TemplateSection = {
  key: string;
  heading: string;
  defaultContentMarkdown: string;
  generationInstruction: string;
};
export type TemplateInput = { name: string; description: string; sections: TemplateSection[] };
type TemplateRow = {
  id: string; name: string; description: string; sections_json: string;
  revision: number; created_at: string; updated_at: string;
};
const present = (row: TemplateRow) => ({
  id: row.id, name: row.name, description: row.description,
  sections: JSON.parse(row.sections_json) as TemplateSection[],
  revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
});
export type Template = ReturnType<typeof present>;

export class TemplateService {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  list(userId: string) {
    return this.db.query<TemplateRow, [string]>("SELECT * FROM templates WHERE user_id = ? ORDER BY updated_at DESC, id")
      .all(userId).map(present);
  }
  get(userId: string, id: string): Template {
    const row = this.db.query<TemplateRow, [string, string]>("SELECT * FROM templates WHERE id = ? AND user_id = ?").get(id, userId);
    if (!row) throw new AppError("NOT_FOUND", "找不到範本。");
    return present(row);
  }
  create(userId: string, input: TemplateInput) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db.query("INSERT INTO templates (id, user_id, name, description, sections_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, userId, input.name, input.description, JSON.stringify(input.sections), now, now);
    return this.get(userId, id);
  }
  update(userId: string, id: string, revision: number, input: TemplateInput) {
    this.get(userId, id);
    const result = this.db.query("UPDATE templates SET name = ?, description = ?, sections_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND revision = ?")
      .run(input.name, input.description, JSON.stringify(input.sections), new Date().toISOString(), id, userId, revision);
    if (!result.changes) throw new AppError("CONFLICT", "範本已有新版本，請重新載入後再編輯。");
    return this.get(userId, id);
  }
  delete(userId: string, id: string, revision: number) {
    this.get(userId, id);
    const result = this.db.query("DELETE FROM templates WHERE id = ? AND user_id = ? AND revision = ?").run(id, userId, revision);
    if (!result.changes) throw new AppError("CONFLICT", "範本已有新版本，請重新載入後再刪除。");
  }
}
