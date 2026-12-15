import type { Database } from "bun:sqlite";
import { mkdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { AppError } from "../../errors";

/** One instance per API process, shared by whole-file and chunked uploads. */
export class AudioStorage {
  private readonly db: Database;
  private readonly directory?: string;
  private readonly active = new Set<string>();
  constructor(db: Database, directory?: string) { this.db = db; this.directory = directory; }
  path(key: string) {
    if (!this.directory) throw new AppError("SERVICE_UNAVAILABLE", "尚未設定音檔儲存位置。");
    if (!/^[a-f0-9-]{36}\.audio$/.test(key)) throw new Error("Invalid audio storage key");
    return resolve(this.directory, key);
  }
  async cleanup() {
    if (!this.directory) return;
    for (const { storage_key: key } of this.db.query<{ storage_key: string }, []>("SELECT storage_key FROM audio_garbage").all()) {
      if (this.active.has(key)) continue;
      try {
        for (const suffix of ["", ".part", ".normalized"]) await unlink(this.path(key) + suffix).catch(error => { if (error.code !== "ENOENT") throw error; });
        this.db.query("DELETE FROM audio_garbage WHERE storage_key = ?").run(key);
      } catch { console.error("Audio cleanup deferred"); }
    }
  }
  async candidate<T>(key: string, operation: (path: string) => Promise<T>) {
    const path = this.path(key);
    this.active.add(key);
    try {
      this.db.query("INSERT OR IGNORE INTO audio_garbage(storage_key) VALUES (?)").run(key);
      await mkdir(this.directory!, { recursive: true });
      return await operation(path);
    } finally {
      for (const suffix of [".part", ".normalized"]) await unlink(path + suffix).catch(() => {});
      this.active.delete(key); await this.cleanup();
    }
  }
}
