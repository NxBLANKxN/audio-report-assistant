import { AppError } from "./errors";

/** Enforce limits for both Content-Length and chunked requests. */
export async function readLimitedBody(request: Request, maximum: number) {
  if (Number(request.headers.get("content-length")) > maximum) throw new AppError("PAYLOAD_TOO_LARGE", "請求內容超過大小限制。");
  const reader = request.body?.getReader();
  if (!reader) return new Blob();
  const chunks: ArrayBuffer[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maximum) throw new AppError("PAYLOAD_TOO_LARGE", "請求內容超過大小限制。");
      chunks.push(new Uint8Array(chunk.value).buffer);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  return new Blob(chunks);
}
