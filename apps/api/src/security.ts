import { AppError } from "./errors";

export function readSessionToken(request: Request) {
  return request.headers.get("cookie")?.split(";").map(part => part.trim())
    .find(part => part.startsWith("assistant_session="))?.slice("assistant_session=".length);
}

export function sessionCookie(token: string, maxAge: number, secure: boolean) {
  return `assistant_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

/** Uses the direct socket IP only. Proxy headers are intentionally not trusted. */
export class AuthRateLimiter {
  private attempts = new Map<string, { count: number; until: number }>();
  check(ip: string) {
    const now = Date.now();
    for (const [key, entry] of this.attempts) if (entry.until <= now) this.attempts.delete(key);
    let entry = this.attempts.get(ip);
    if (!entry) {
      if (this.attempts.size >= 1000) throw new AppError("TOO_MANY_REQUESTS", "請稍後再嘗試登入或註冊。");
      entry = { count: 0, until: now + 10 * 60 * 1000 };
      this.attempts.set(ip, entry);
    }
    if (++entry.count > 15) throw new AppError("TOO_MANY_REQUESTS", "嘗試次數過多，請於十分鐘後再試。");
  }
}
