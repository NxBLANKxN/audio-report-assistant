import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import { appRouter } from "./router";
import type { Services } from "./services";
import { AppError } from "./errors";
import { AuthRateLimiter, readSessionToken } from "./security";
import { identifier } from "./schemas";
import { createAudioHttpHandler } from "./modules/audio/http";
import { readLimitedBody } from "./http-body";
import { exportTranscript } from "./modules/transcription/transcript";

type HttpOptions = { services: Services; webOrigin: string; secureCookie: boolean };
export function createHttpHandler(options: HttpOptions) {
  const authLimiter = new AuthRateLimiter();
  const handleAudio = createAudioHttpHandler(options.services);
  return async (request: Request, ip = "local") => {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const isTrpcRequest = url.pathname === "/trpc" || url.pathname.startsWith("/trpc/");
    const responseHeaders = new Headers({
      "cache-control": "no-store", "x-content-type-options": "nosniff", "x-request-id": requestId,
    });
    const respond = (body: BodyInit | null, status: number, headers?: HeadersInit) => {
      const combined = new Headers(responseHeaders);
      new Headers(headers).forEach((value, key) => combined.set(key, value));
      return new Response(body, { status, headers: combined });
    };
    const fail = (status: number, message: string) => {
      // HTTP guards run before the adapter, but tRPC clients still need a tRPC
      // error envelope. A plain {error: {message}} hides the real failure.
      const codes: Record<number, TRPC_ERROR_CODE_KEY> = {
        401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND",
        400: "BAD_REQUEST", 405: "METHOD_NOT_SUPPORTED", 409: "CONFLICT", 413: "PAYLOAD_TOO_LARGE", 416: "BAD_REQUEST", 429: "TOO_MANY_REQUESTS", 500: "INTERNAL_SERVER_ERROR", 503: "SERVICE_UNAVAILABLE",
      };
      const code = codes[status] ?? "INTERNAL_SERVER_ERROR";
      const error = isTrpcRequest ? {
        message, code: TRPC_ERROR_CODES_BY_KEY[code],
        data: { code, httpStatus: status, requestId, appCode: code },
      } : { message, requestId };
      return respond(JSON.stringify({ error }), status, { "content-type": "application/json" });
    };
    // Mutations require an exact trusted origin, including login, to prevent login CSRF.
    if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== options.webOrigin) {
      return fail(403, `網頁來源不符，請使用 ${options.webOrigin} 開啟系統。`);
    }
    if (!["GET", "POST"].includes(request.method)) return fail(405, "不支援的請求方式。");
    try {
      if (url.pathname === "/api/health") return respond(JSON.stringify({ ok: true }), 200, { "content-type": "application/json" });
      const token = readSessionToken(request);
      const user = options.services.auth.getUser(token);
      const transcriptDownload = /^\/api\/records\/([a-f0-9-]{36})\/transcript\/export$/.exec(url.pathname);
      if (transcriptDownload && request.method === "GET") {
        if (!user) return fail(401, "請先登入。");
        const record = options.services.records.get(user.id, transcriptDownload[1]);
        const filename = encodeURIComponent(record.title.replace(/[\x00-\x1f\x7f/\\]/g, "_") + ".txt").replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
        return respond(exportTranscript(record), 200, { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="transcript.txt"; filename*=UTF-8''${filename}` });
      }
      const audioRoute = /^\/api\/records\/([^/]+)\/audio(?:\/([^/]+)(?:\/chunks\/(\d+))?)?$/.exec(url.pathname);
      if (audioRoute) {
        if (!user) return fail(401, "請先登入。");
        const id = identifier.safeParse({ id: audioRoute[1] });
        if (!id.success) return fail(400, "紀錄 ID 格式不正確。");
        if (audioRoute[2] && !identifier.safeParse({ id: audioRoute[2] }).success) return fail(400, "錄音 ID 格式不正確。");
        const sequence = audioRoute[3] === undefined ? undefined : Number(audioRoute[3]);
        if (sequence !== undefined && (!Number.isSafeInteger(sequence) || sequence < 0)) return fail(400, "區塊編號不正確。");
        if (sequence !== undefined && request.method !== "POST") return fail(405, "區塊僅供上傳。");
        const response = await handleAudio(request, user.id, id.data.id, audioRoute[2], sequence);
        responseHeaders.forEach((value, key) => response.headers.set(key, value));
        return response;
      }
      const download = /^\/api\/reports\/([a-f0-9-]{36})\/export$/.exec(url.pathname);
      if (download && request.method === "GET") {
        if (!user) return fail(401, "請先登入。");
        const report = options.services.reports.get(user.id, download[1]);
        const filename = encodeURIComponent(report.title.replace(/[\x00-\x1f\x7f/\\]/g, "_") + ".md")
          .replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
        return respond(report.contentMarkdown, 200, {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="report.md"; filename*=UTF-8''${filename}`,
        });
      }
      if (isTrpcRequest) {
        if (request.method === "POST") {
          const body = await readLimitedBody(request, url.pathname === "/trpc/records.saveTranscript" ? 16 * 1024 * 1024 : 1024 * 1024);
          request = new Request(request.url, { method: request.method, headers: request.headers, body });
        }
        const response = await fetchRequestHandler({
          endpoint: "/trpc", req: request, router: appRouter,
          createContext: ({ resHeaders }) => ({
            services: options.services, user, token, resHeaders, requestId,
            secureCookie: options.secureCookie, ip, authLimiter,
          }),
        });
        responseHeaders.forEach((value, key) => response.headers.set(key, value));
        await options.services.audio.cleanup();
        return response;
      }
      return fail(404, "找不到資源。");
    } catch (error) {
      if (error instanceof AppError) return fail(({ NOT_FOUND: 404, CONFLICT: 409, BAD_REQUEST: 400, UNAUTHORIZED: 401, TOO_MANY_REQUESTS: 429, SERVICE_UNAVAILABLE: 503, PAYLOAD_TOO_LARGE: 413 })[error.code], error.message);
      console.error("API request failed", { requestId });
      return fail(500, "系統處理失敗，請稍後重試。");
    }
  };
}
