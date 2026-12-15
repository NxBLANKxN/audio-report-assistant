import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve, sep, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../src/db/database";
import { backupAndMigrate } from "../src/db/migrate";

const testRoot = fileURLToPath(new URL("../../../test-results", import.meta.url));
let directory: string | undefined;
afterEach(() => {
  if (directory) {
    const checked = resolve(directory);
    if (!checked.startsWith(resolve(testRoot) + sep)) throw new Error("Unsafe test cleanup path");
    rmSync(checked, { recursive: true, force: true });
    directory = undefined;
  }
});
function oldDatabase() {
  directory = join(testRoot, `migration-${crypto.randomUUID()}`);
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "legacy.sqlite");
  const db = new Database(path);
  db.exec(readFileSync(new URL("../src/db/migrations/001_initial.sql", import.meta.url), "utf8"));
  db.exec("PRAGMA user_version = 1");
  db.query("INSERT INTO users VALUES (?, ?, ?, ?)").run("user-1", "existing_user", "preserved-hash", "2026-11-01");
  db.query("INSERT INTO templates VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("template-1", "user-1", "原範本", "說明", "[]", 3, "2026-11-01", "2026-11-01");
  db.query("INSERT INTO reports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("report-1", "user-1", "template-1", "原報告", "{}", "# 保留內容", 5, "2026-11-01", "2026-11-01");
  db.close();
  return path;
}
test("舊資料庫啟動時拒絕自動遷移，保留原資料與版本", () => {
  const path = oldDatabase();
  expect(() => openDatabase(path, { migrate: false })).toThrow("bun run db:migrate");
  const db = new Database(path, { readonly: true });
  try {
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(1);
    expect(db.query<{ content_markdown: string }, []>("SELECT content_markdown FROM reports").get()!.content_markdown).toBe("# 保留內容");
  } finally { db.close(); }
});
test("明確遷移先備份並保留帳號、範本與報告，重複執行不再變更", () => {
  const path = oldDatabase();
  const result = backupAndMigrate(path);
  expect(result.changed).toBe(true);
  expect(result.backupPath).not.toBeNull();
  const backup = new Database(result.backupPath!, { readonly: true });
  const db = openDatabase(path, { migrate: false });
  try {
    expect(backup.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(1);
    expect(backup.query<{ content_markdown: string }, []>("SELECT content_markdown FROM reports").get()!.content_markdown).toBe("# 保留內容");
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(6);
    expect(db.query<{ username: string }, []>("SELECT username FROM users").get()!.username).toBe("existing_user");
    expect(db.query<{ revision: number }, []>("SELECT revision FROM templates").get()!.revision).toBe(3);
    const report = db.query<{ content_markdown: string; record_id: string | null; revision: number }, []>("SELECT content_markdown, record_id, revision FROM reports").get()!;
    expect(report).toEqual({ content_markdown: "# 保留內容", record_id: null, revision: 5 });
  } finally { backup.close(); db.close(); }
  expect(backupAndMigrate(path)).toEqual({ backupPath: null, changed: false });
});

test("備份包含 WAL 中已提交的資料", () => {
  const path = oldDatabase();
  const writer = new Database(path);
  writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  writer.query("INSERT INTO users VALUES (?, ?, ?, ?)").run("wal-user", "wal_user", "preserved-hash", "2026-11-02");
  try {
    const result = backupAndMigrate(path);
    const backup = new Database(result.backupPath!, { readonly: true });
    try {
      expect(backup.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM users").get()!.count).toBe(2);
      expect(backup.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(1);
    } finally { backup.close(); }
  } finally { writer.close(); }
});

test("版本 2 升級保留既有轉錄與報告關聯，新增空音檔表", () => {
  const path = oldDatabase();
  const original = new Database(path);
  original.exec(readFileSync(new URL("../src/db/migrations/002_transcription_records.sql", import.meta.url), "utf8"));
  original.exec("PRAGMA user_version = 2");
  original.query("INSERT INTO transcription_records (id, user_id, title, transcript_text, source_type, transcript_confirmed, current_step, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("record-1", "user-1", "原紀錄", "既有文字", "manual", 1, 5, 7, "2026-11-02", "2026-11-02");
  original.query("UPDATE reports SET record_id = ? WHERE id = ?").run("record-1", "report-1");
  original.close();
  expect(() => openDatabase(path, { migrate: false })).toThrow("bun run db:migrate");
  const result = backupAndMigrate(path);
  const backup = new Database(result.backupPath!, { readonly: true });
  const db = openDatabase(path, { migrate: false });
  try {
    expect(backup.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(2);
    expect(db.query<{ transcript_text: string; revision: number }, []>("SELECT transcript_text, revision FROM transcription_records").get()).toEqual({ transcript_text: "既有文字", revision: 7 });
    expect(db.query<{ record_id: string }, []>("SELECT record_id FROM reports").get()!.record_id).toBe("record-1");
    expect(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM record_audio").get()!.count).toBe(0);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally { backup.close(); db.close(); }
});

test("版本 3 升級將單音檔保留為已完成音段，檔名與實體位置不變", () => {
  const path = oldDatabase();
  const original = new Database(path);
  for (const name of ["002_transcription_records.sql", "003_record_audio.sql"]) original.exec(readFileSync(new URL(`../src/db/migrations/${name}`, import.meta.url), "utf8"));
  original.exec("PRAGMA user_version = 3");
  original.query("INSERT INTO transcription_records (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("record-1", "user-1", "錄音紀錄", "2026-11-02", "2026-11-02");
  const key = `${crypto.randomUUID()}.audio`;
  original.query("INSERT INTO record_audio VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("record-1", key, "原錄音.webm", "microphone", "audio/webm", 1234, 12.5, "2026-11-02");
  original.close();
  expect(() => openDatabase(path, { migrate: false })).toThrow("bun run db:migrate");
  const result = backupAndMigrate(path);
  const backup = new Database(result.backupPath!, { readonly: true });
  const db = openDatabase(path, { migrate: false });
  try {
    expect(backup.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(3);
    expect(db.query<{ id: string; storage_key: string; original_name: string; status: string; byte_size: number; duration_seconds: number }, []>("SELECT id, storage_key, original_name, status, byte_size, duration_seconds FROM record_audio").get()).toEqual({ id: key.slice(0, 36), storage_key: key, original_name: "原錄音.webm", status: "complete", byte_size: 1234, duration_seconds: 12.5 });
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.query("SELECT * FROM audio_chunks").all()).toHaveLength(0);
    expect(db.query("SELECT * FROM audio_garbage").all()).toHaveLength(0);
  } finally { backup.close(); db.close(); }
});

test("版本 4 明確升級保留既有逐字稿與音段，新增工作及區段欄位", () => {
  const path = oldDatabase();
  const original = new Database(path);
  for (const name of ["002_transcription_records.sql", "003_record_audio.sql", "004_audio_clips.sql"]) original.exec(readFileSync(new URL(`../src/db/migrations/${name}`, import.meta.url), "utf8"));
  original.exec("PRAGMA user_version = 4");
  original.query("INSERT INTO transcription_records (id, user_id, title, source_type, transcript_text, revision, created_at, updated_at) VALUES (?, ?, ?, 'manual', ?, 9, ?, ?)").run("record-1", "user-1", "保留紀錄", "原逐字稿", "2026-11-03", "2026-11-03");
  const audioId = crypto.randomUUID(), key = `${crypto.randomUUID()}.audio`;
  original.query("INSERT INTO record_audio (id, record_id, storage_key, original_name, origin, mime_type, byte_size, duration_seconds, created_at, status) VALUES (?, 'record-1', ?, '原音檔.wav', 'upload', 'audio/wav', 100, 10, '2026-11-03', 'complete')").run(audioId, key);
  original.close();
  expect(() => openDatabase(path, { migrate: false })).toThrow("bun run db:migrate");
  const result = backupAndMigrate(path);
  const backup = new Database(result.backupPath!, { readonly: true });
  const db = openDatabase(path, { migrate: false });
  try {
    expect(backup.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(4);
    expect(db.query<{ transcript_text: string; transcript_segments_json: string; revision: number }, []>("SELECT transcript_text, transcript_segments_json, revision FROM transcription_records").get()).toEqual({ transcript_text: "原逐字稿", transcript_segments_json: "[]", revision: 9 });
    expect(db.query<{ storage_key: string }, []>("SELECT storage_key FROM record_audio").get()!.storage_key).toBe(key);
    expect(db.query("SELECT * FROM transcription_jobs").all()).toHaveLength(0);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally { backup.close(); db.close(); }
});

test("schema 5 升級至 6 保留批次任務與逐字稿，新增空即時工作表", () => {
  const path = oldDatabase();
  const original = new Database(path);
  for (const name of ["002_transcription_records.sql", "003_record_audio.sql", "004_audio_clips.sql", "005_transcription_jobs.sql"]) original.exec(readFileSync(new URL(`../src/db/migrations/${name}`, import.meta.url), "utf8"));
  original.exec("PRAGMA user_version = 5");
  original.query("INSERT INTO transcription_records (id,user_id,title,transcript_text,revision,created_at,updated_at) VALUES ('r','user-1','舊紀錄','保留內容',8,'2026-11-03','2026-11-03')").run();
  original.query("INSERT INTO transcription_jobs (id,user_id,record_id,status,language,snapshot_json,result_json,created_at) VALUES ('j','user-1','r','succeeded','zh','{}','{}','2026-11-03')").run();
  original.close();
  expect(() => openDatabase(path, { migrate: false })).toThrow("bun run db:migrate");
  const migrated = backupAndMigrate(path);
  const db = openDatabase(path, { migrate: false }), backup = new Database(migrated.backupPath!, { readonly: true });
  try {
    expect(backup.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(5);
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(6);
    expect(db.query("SELECT transcript_text,revision FROM transcription_records").get()).toEqual({ transcript_text: "保留內容", revision: 8 });
    expect(db.query("SELECT id,status FROM transcription_jobs").get()).toEqual({ id: "j", status: "succeeded" });
    expect(db.query("SELECT * FROM live_transcription_sessions").all()).toEqual([]);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally { db.close(); backup.close(); }
});
