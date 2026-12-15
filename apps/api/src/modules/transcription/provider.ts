import { AppError } from "../../errors";
import type { TranscriptionInput, TranscriptionProvider, TranscriptionResult } from "./contracts";
import { maximumSegments, maximumTranscriptLength, segmentSchema, transcriptText, type TranscriptSegment } from "./schema";

export type WorkerOptions = { pythonPath: string; workerPath: string; modelPath: string; dllDirectory: string; timeoutMinutes: number };
/** A separate process owns CUDA; cancellation kills it and releases its memory. */
export class PythonTranscriptionProvider implements TranscriptionProvider {
  private readonly options: WorkerOptions;
  constructor(options: WorkerOptions) { this.options = options; }
  async transcribe(input: TranscriptionInput): Promise<TranscriptionResult> {
    if (input.signal.aborted) throw new Error("Transcription cancelled");
    if (!await Bun.file(this.options.pythonPath).exists() || !await Bun.file(`${this.options.modelPath}/model.bin`).exists()) throw new AppError("SERVICE_UNAVAILABLE", "找不到轉錄 Python 或本機模型，請檢查轉錄設定。");
    const child = Bun.spawn([this.options.pythonPath, "-B", "-u", this.options.workerPath], {
      stdin: new Blob([JSON.stringify({ clips: input.clips, language: input.language, modelPath: this.options.modelPath, dllDirectory: this.options.dllDirectory }) + "\n"]),
      stdout: "pipe", stderr: "pipe", windowsHide: true,
      env: { ...process.env, PYTHONNOUSERSITE: "1", PYTHONPATH: "", PYTHONUTF8: "1", TRANSCRIPTION_PARENT_PID: String(process.pid) },
    });
    const kill = () => { if (child.exitCode === null) child.kill(); };
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; kill(); }, this.options.timeoutMinutes * 60_000);
    input.signal.addEventListener("abort", kill, { once: true });
    if (input.signal.aborted) kill();
    let diagnostic = "";
    const stderr = (async () => {
      const reader = child.stderr.getReader();
      try { while (true) { const item = await reader.read(); if (item.done) break; diagnostic = (diagnostic + new TextDecoder().decode(item.value)).slice(-8000); } }
      finally { reader.releaseLock(); }
    })();
    const segments: TranscriptSegment[] = [];
    let characters = 0, done = false, language: string | null = null, failure: string | null = null;
    function consume(line: string) {
      if (!line.trim()) return;
      const event = JSON.parse(line);
      if (done) throw new Error("Unexpected event after worker completion");
      if (event.type === "progress") {
        if (!Number.isFinite(event.progress) || event.progress < 0 || event.progress > 1) throw new Error("Invalid worker progress");
        input.onProgress(event.progress);
      } else if (event.type === "segment") {
        const segment = segmentSchema.parse(event.segment);
        characters += segment.text.length + 1;
        if (segments.length >= maximumSegments || characters > maximumTranscriptLength) throw new AppError("BAD_REQUEST", "轉錄內容超過單筆上限，請拆分紀錄。");
        segments.push(segment);
      } else if (event.type === "done") {
        if (event.language !== null && (typeof event.language !== "string" || event.language.length > 20)) throw new Error("Invalid worker language");
        language = event.language; done = true;
      } else if (event.type === "error") failure = "GPU 轉錄失敗，請確認模型、套件、CUDA DLL 與可用顯存。";
      else throw new Error("Unknown worker event");
    }
    const reader = child.stdout.getReader();
    try {
      const decoder = new TextDecoder();
      let pending = "";
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        pending += decoder.decode(item.value, { stream: true });
        const lines = pending.split("\n"); pending = lines.pop()!;
        if (pending.length > 64 * 1024) throw new Error("Worker event too large");
        for (const line of lines) { if (line.length > 64 * 1024) throw new Error("Worker event too large"); consume(line); }
      }
      pending += decoder.decode();
      if (pending.trim()) consume(pending);
      const code = await child.exited;
      await stderr;
      if (input.signal.aborted) throw new Error("Transcription cancelled");
      if (timedOut) throw new AppError("SERVICE_UNAVAILABLE", "轉錄超過設定時間，請拆分紀錄或調整逾時設定。");
      if (code !== 0 || !done || failure) {
        console.error("Transcription worker failed", { exitCode: code, diagnostic });
        throw new AppError("SERVICE_UNAVAILABLE", failure ?? "轉錄程序異常結束，請檢查 Python 與模型設定。");
      }
      return { language, text: transcriptText(segments), segments };
    } finally {
      reader.releaseLock(); clearTimeout(timer); input.signal.removeEventListener("abort", kill); kill();
      await Promise.allSettled([child.exited, stderr]);
    }
  }
}
