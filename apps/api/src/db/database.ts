import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

export function openDatabase(path: string, options: { migrate?: boolean } = {}) {
  const db = new Database(path, { create: true, strict: true });
  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
    if (version > 6) throw new Error("Database schema is newer than this application.");
    if (version > 0 && version < 6 && options.migrate === false) {
      throw new Error("資料庫需要升級；請確認備份與 migration 計畫後，在專案根目錄執行 bun run db:migrate。尚未執行資料遷移。");
    }
    const migrations = ["001_initial.sql", "002_transcription_records.sql", "003_record_audio.sql", "004_audio_clips.sql", "005_transcription_jobs.sql", "006_live_transcription.sql"];
    db.transaction(() => {
      for (let index = version; index < migrations.length; index++) {
        db.exec(readFileSync(new URL(`./migrations/${migrations[index]}`, import.meta.url), "utf8"));
        db.exec(`PRAGMA user_version = ${index + 1};`);
      }
    })();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
