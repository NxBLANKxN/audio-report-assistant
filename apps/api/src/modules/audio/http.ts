import type { Services } from "../../services";
import { AppError } from "../../errors";
import { readLimitedBody } from "../../http-body";

/** Binary transport stays separate from the tRPC JSON API. */
export function createAudioHttpHandler(services: Services) {
  let receiving = false;
  return async (request: Request, userId: string, id: string, clipId?: string, sequence?: number) => {
    services.records.get(userId, id);
    if (clipId && sequence !== undefined && request.method === "POST") {
      if (receiving) throw new AppError("TOO_MANY_REQUESTS", "目前正在接收另一個區塊，請稍後重試。");
      receiving = true;
      try {
        const body = await readLimitedBody(request, services.audio.clips.chunkBytes);
        return Response.json(await services.audio.clips.append(userId, id, clipId, sequence, body));
      } finally { receiving = false; }
    }
    if (clipId && request.method !== "GET") throw new AppError("BAD_REQUEST", "不支援的錄音操作。");
    if (request.method === "POST") {
      if (receiving) throw new AppError("TOO_MANY_REQUESTS", "目前正在處理另一個音檔，請稍後重試。");
      const contentType = request.headers.get("content-type");
      if (!contentType?.startsWith("multipart/form-data;")) throw new AppError("BAD_REQUEST", "請以 multipart/form-data 上傳音檔。");
      receiving = true;
      try {
        const body = await readLimitedBody(request, services.audio.maxBytes + 64 * 1024);
        let form: FormData;
        try { form = await new Response(body, { headers: { "content-type": contentType } }).formData(); }
        catch { throw new AppError("BAD_REQUEST", "無法讀取上傳內容。"); }
        const file = form.get("file");
        const revision = Number(form.get("revision"));
        const origin = form.get("origin");
        if (!(file instanceof File) || !Number.isInteger(revision) || revision < 1 || !["microphone", "upload"].includes(String(origin))) throw new AppError("BAD_REQUEST", "音檔或版本資訊不正確。");
        const record = await services.audio.upload(userId, id, revision, file, origin as "microphone" | "upload");
        return Response.json(record);
      } finally { receiving = false; }
    }
    const { file, metadata } = await services.audio.read(userId, id, clipId);
    const headers = new Headers({ "content-type": metadata.mimeType, "accept-ranges": "bytes" });
    if (new URL(request.url).searchParams.get("download") === "1") {
      const filename = encodeURIComponent(metadata.name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
      headers.set("content-disposition", `attachment; filename="audio"; filename*=UTF-8''${filename}`);
    }
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = match?.[1] ? Number(match[1]) : 0;
      const end = match?.[2] && match?.[1] ? Math.min(Number(match[2]), file.size - 1) : file.size - 1;
      if (match && !match[1] && match[2]) start = Math.max(0, file.size - Number(match[2]));
      if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= file.size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
      headers.set("content-range", `bytes ${start}-${end}/${file.size}`);
      headers.set("content-length", String(end - start + 1));
      return new Response(file.slice(start, end + 1), { status: 206, headers });
    }
    headers.set("content-length", String(file.size));
    return new Response(file, { headers });
  };
}
