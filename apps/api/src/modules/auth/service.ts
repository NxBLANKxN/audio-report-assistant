import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { AppError } from "../../errors";

export const sessionLifetimeSeconds = 60 * 60 * 24 * 7;
export type User = { id: string; username: string };
type StoredUser = User & { password_hash: string };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export class AuthService {
  private readonly db: Database;
  // Unknown usernames still undergo password verification with a real hash.
  private dummyHash = Bun.password.hash("unused-dummy-password", { algorithm: "argon2id" });
  constructor(db: Database) { this.db = db; }

  async register(username: string, password: string): Promise<User> {
    const normalized = username.trim().toLowerCase();
    if (this.db.query("SELECT id FROM users WHERE username = ?").get(normalized)) {
      throw new AppError("CONFLICT", "此使用者名稱已被使用。");
    }
    const hash = await Bun.password.hash(password, { algorithm: "argon2id" });
    const user = { id: crypto.randomUUID(), username: normalized };
    try {
      this.db.query("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)")
        .run(user.id, user.username, hash, new Date().toISOString());
    } catch (error) {
      if (this.db.query("SELECT id FROM users WHERE username = ?").get(normalized)) {
        throw new AppError("CONFLICT", "此使用者名稱已被使用。");
      }
      throw error;
    }
    return user;
  }

  async login(username: string, password: string): Promise<User> {
    const user = this.db.query<StoredUser, [string]>("SELECT id, username, password_hash FROM users WHERE username = ?")
      .get(username.trim().toLowerCase());
    const valid = await Bun.password.verify(password, user?.password_hash ?? await this.dummyHash);
    if (!user || !valid) throw new AppError("UNAUTHORIZED", "使用者名稱或密碼錯誤。");
    return { id: user.id, username: user.username };
  }

  createSession(userId: string) {
    const now = Date.now();
    this.db.query("DELETE FROM sessions WHERE expires_at <= ?").run(now);
    const token = randomBytes(32).toString("hex");
    this.db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(digest(token), userId, now + sessionLifetimeSeconds * 1000);
    return token;
  }

  getUser(token?: string): User | null {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    return this.db.query<User, [string, number]>(
      "SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
    ).get(digest(token), Date.now()) ?? null;
  }

  logout(token?: string) {
    if (token) this.db.query("DELETE FROM sessions WHERE token_hash = ?").run(digest(token));
  }
}
