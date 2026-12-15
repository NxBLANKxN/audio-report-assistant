import { z } from "zod";
import type { WorkerOptions } from "./provider";

export const liveWordSchema = z.object({ startSeconds: z.number().finite().nonnegative(), endSeconds: z.number().finite().positive(), text: z.string().max(10000) }).refine(item => item.endSeconds > item.startSeconds);
export type LiveWord = z.infer<typeof liveWordSchema>;
const resultSchema = z.object({ type: z.literal("result"), confirmed: z.array(liveWordSchema).max(5000), provisional: z.array(liveWordSchema).max(5000), samples: z.number().int().nonnegative().max(86400 * 16000) });
export type LiveUpdate = z.infer<typeof resultSchema>;
export type LiveWorker = { append: (pcm: string, final: boolean) => Promise<LiveUpdate>; close: () => Promise<void> };
export type LiveWorkerFactory = (signal: AbortSignal) => Promise<LiveWorker>;

/** One command in flight, one resident model; killed on timeout or cancellation. */
export async function openLiveWorker(options: WorkerOptions, signal: AbortSignal): Promise<LiveWorker> {
  if (signal.aborted) throw new Error("Live session cancelled");
  const child = Bun.spawn([options.pythonPath, "-B", "-u", options.workerPath], {
    stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true,
    env: { ...process.env, PYTHONNOUSERSITE: "1", PYTHONPATH: "", PYTHONUTF8: "1", TRANSCRIPTION_PARENT_PID: String(process.pid) },
  });
  const kill = () => { if (child.exitCode === null) child.kill(); };
  signal.addEventListener("abort", kill, { once: true });
  if (signal.aborted) kill();
  let diagnostic = "", pending = "";
  const reader = child.stdout.getReader(), decoder = new TextDecoder();
  const stderr = (async () => {
    for await (const chunk of child.stderr) diagnostic = (diagnostic + new TextDecoder().decode(chunk)).slice(-8000);
  })();
  let closed = false, exchanging = false;
  let closing: Promise<void> | null = null;
  let exitTimer: ReturnType<typeof setTimeout> | undefined;
  async function close() {
    if (closing) return closing;
    closed = true; signal.removeEventListener("abort", kill); kill();
    clearTimeout(exitTimer);
    closing = (async () => {
      await Promise.allSettled([child.exited, stderr]);
      await reader.cancel().catch(() => {});
      await pump;
      reader.releaseLock();
    })();
    await closing;
  }
  const events: unknown[] = [];
  let ended = false, streamError: unknown;
  let waiting: { resolve: (event: unknown) => void; reject: (error: unknown) => void } | null = null;
  function deliver(line: string) {
    if (line.length > 512 * 1024) throw new Error("Live worker event too large");
    if (!line.trim()) return;
    const event: unknown = JSON.parse(line);
    if (waiting) { const next = waiting; waiting = null; next.resolve(event); }
    else { if (events.length >= 4) throw new Error("Unsolicited live worker events"); events.push(event); }
  }
  // Keep stdout draining between requests, including immediate process exit.
  const pump = (async () => {
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        pending += decoder.decode(item.value, { stream: true });
        let newline: number;
        while ((newline = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, newline); pending = pending.slice(newline + 1); deliver(line);
        }
        if (pending.length > 512 * 1024) throw new Error("Live worker event too large");
      }
      pending += decoder.decode();
      if (pending.trim()) deliver(pending);
    } catch (error) { streamError = error; }
    finally { ended = true; (waiting as { reject: (error: unknown) => void } | null)?.reject(streamError ?? new Error("Live worker ended unexpectedly")); waiting = null; }
  })();
  async function readEvent(): Promise<unknown> {
    if (events.length) return events.shift();
    if (ended) throw streamError ?? new Error("Live worker ended unexpectedly");
    return new Promise((resolve, reject) => { waiting = { resolve, reject }; });
  }
  // A crashed process must not rely on a platform pipe eventually reporting EOF.
  void child.exited.then(() => {
    if (closed) return;
    exitTimer = setTimeout(() => {
      ended = true;
      waiting?.reject(new Error("Live worker ended unexpectedly")); waiting = null;
    }, 50);
  });
  async function exchange(request: unknown) {
    if (closed || signal.aborted) throw new Error("Live worker closed");
    if (exchanging) throw new Error("Concurrent live worker command");
    exchanging = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = readEvent();
      child.stdin.write(JSON.stringify(request) + "\n");
      // On Windows, flush may remain pending when a worker exits immediately
      // after its reply. Reading the reply itself confirms request delivery.
      const flushing = Promise.resolve(child.stdin.flush()).then(() => response);
      return await Promise.race([response, flushing, new Promise<never>((_, reject) => { timer = setTimeout(() => { kill(); reject(new Error("Live worker timeout")); }, Math.min(120000, options.timeoutMinutes * 60000)); })]);
    } catch (error) {
      await close();
      console.error("Live transcription worker failed", { diagnostic });
      throw error;
    } finally { clearTimeout(timer); exchanging = false; }
  }
  try {
    const ready = await exchange({ modelPath: options.modelPath, dllDirectory: options.dllDirectory });
    z.object({ type: z.literal("ready") }).parse(ready);
  } catch (error) { await close(); console.error("Live worker initialization failed", { diagnostic }); throw error; }
  return {
    async append(pcm, final) {
      try {
        const result = resultSchema.parse(await exchange({ pcm, final }));
        if (final) {
          child.stdin.write(JSON.stringify({ type: "close" }) + "\n");
          void Promise.resolve(child.stdin.flush()).catch(() => {});
          let timer: ReturnType<typeof setTimeout> | undefined;
          const code = await Promise.race([child.exited, new Promise<never>((_, reject) => { timer = setTimeout(() => { kill(); reject(new Error("Live worker exit timeout")); }, Math.min(120000, options.timeoutMinutes * 60000)); })]).finally(() => clearTimeout(timer));
          if (code !== 0) throw new Error("Live worker finalization failed");
        }
        return result;
      } catch (error) { await close(); throw error; }
    },
    close,
  };
}
