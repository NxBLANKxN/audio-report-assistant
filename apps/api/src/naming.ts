import type { Database } from "bun:sqlite";
import { AppError } from "./errors";

export type CollisionResolution = { action: "number" } | { action: "overwrite"; targetId: string; targetRevision: number };
export type NameCandidate = { id: string; title: string; revision: number; updatedAt: string };
export type NameConflict = { kind: "record" | "report"; title: string; suggestedTitle: string; candidates: NameCandidate[] };
export class NameConflictError extends AppError {
  readonly conflict: NameConflict;
  constructor(conflict: NameConflict) {
    super("CONFLICT", "已有同名資料，請選擇覆蓋或另存編號。");
    this.conflict = conflict;
  }
}

/** Call inside the caller's write transaction. Templates have independent names. */
export function resolveTitle(db: Database, kind: NameConflict["kind"], userId: string, title: string,
  resolution?: CollisionResolution, source?: { id: string; title: string }) {
  // Saving the same resource again must not trigger a rename or collision prompt.
  if (source?.title === title) return { title, target: undefined };
  const table = kind === "record" ? "transcription_records" : "reports";
  const rows = db.query<{ id: string; title: string; revision: number; updated_at: string }, [string]>(
    `SELECT id, title, revision, updated_at FROM ${table} WHERE user_id = ? ORDER BY created_at, id`,
  ).all(userId).filter(row => row.id !== source?.id);
  const candidates = rows.filter(row => row.title === title).map(row => ({
    id: row.id, title: row.title, revision: row.revision, updatedAt: row.updated_at,
  }));
  if (resolution?.action === "overwrite") {
    const target = candidates.find(candidate => candidate.id === resolution.targetId);
    if (!target || target.revision !== resolution.targetRevision) {
      throw new AppError("CONFLICT", "覆蓋目標已變更，請重新儲存並確認。");
    }
    return { title, target };
  }
  if (!candidates.length) return { title, target: undefined };
  const used = new Set(rows.map(row => row.title));
  const base = title.replace(/ \([1-9]\d*\)$/, "");
  let suggestedTitle = title;
  for (let index = 1; ; index++) {
    const suffix = ` (${index})`;
    let prefix = base.slice(0, 200 - suffix.length);
    // Do not split an emoji/surrogate pair when reserving room for the suffix.
    if (/[\uD800-\uDBFF]$/.test(prefix)) prefix = prefix.slice(0, -1);
    suggestedTitle = prefix.trimEnd() + suffix;
    if (!used.has(suggestedTitle)) break;
  }
  if (resolution?.action === "number") return { title: suggestedTitle, target: undefined };
  throw new NameConflictError({ kind, title, suggestedTitle, candidates });
}
