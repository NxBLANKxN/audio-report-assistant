import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { openDatabase } from "./database";
import { readConfig } from "../config";

/** Explicit command only: backs up a consistent SQLite snapshot before migration. */
export function backupAndMigrate(path: string) {
  let backupPath: string | null = null;
  if (existsSync(path)) {
    const source = new Database(path, { readonly: true });
    try {
      const version = source.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
      if (version > 6) throw new Error("資料庫版本比此程式新，拒絕變更。");
      if (version === 6) return { backupPath: null, changed: false };
      const backups = join(dirname(path), "backups");
      mkdirSync(backups, { recursive: true });
      backupPath = join(backups, `${basename(path)}.${new Date().toISOString().replace(/[:.]/g, "-")}.${crypto.randomUUID()}.sqlite`);
      writeFileSync(backupPath, source.serialize(), { flag: "wx" });
    } finally { source.close(); }
  } else mkdirSync(dirname(path), { recursive: true });
  const db = openDatabase(path);
  db.close();
  return { backupPath, changed: true };
}

if (import.meta.main) {
  const { databasePath } = await readConfig();
  const result = backupAndMigrate(databasePath);
  if (result.backupPath) console.log(`升級前備份：${result.backupPath}`);
  console.log(result.changed ? "資料庫已升級至版本 6。" : "資料庫已是版本 6，未變更。");
}
