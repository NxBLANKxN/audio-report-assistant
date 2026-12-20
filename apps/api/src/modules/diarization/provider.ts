import { resolve } from "node:path";
import { AppError } from "../../errors";
import type { SpeakerClip, SpeakerProvider } from "./service";

export type SpeakerOptions = { pythonPath: string; workerPath: string; modelDir: string; timeoutMs: number };
const missing = () => new AppError("SERVICE_UNAVAILABLE", "請依 README 安裝講者分析套件與兩個本機模型。");
const failed = () => new AppError("SERVICE_UNAVAILABLE", "無法完成講者分析，請確認音檔和模型，或改用手動標記。");

export class PythonSpeakerProvider implements SpeakerProvider {
  private readonly options: SpeakerOptions;
  constructor(options: SpeakerOptions) { this.options = options; }
  async ready() {
    const { pythonPath, workerPath, modelDir } = this.options;
    const files = [pythonPath, workerPath, resolve(modelDir, "segmentation.onnx"), resolve(modelDir, "embedding.onnx")];
    return (await Promise.all(files.map(f => Bun.file(f).exists()))).every(Boolean);
  }
  async analyze(clips: SpeakerClip[], numSpeakers: number): Promise<unknown> {
    if (!await this.ready()) throw missing();
    const { pythonPath, workerPath, modelDir, timeoutMs } = this.options;
    // Do not inherit report credentials. The worker only reads local audio and model files.
    const env = { ...process.env, PYTHONNOUSERSITE: "1", PYTHONPATH: "", PYTHONUTF8: "1",
      TRANSCRIPTION_PARENT_PID: String(process.pid) } as Record<string, string | undefined>;
    for (const key of Object.keys(env)) if (key.startsWith("REPORT_AI_")) delete env[key];
    try {
      const child = Bun.spawn([pythonPath, "-B", "-u", workerPath], {
        stdin: new Blob([JSON.stringify({ clips, modelDir, numSpeakers }) + "\n"]),
        stdout: "pipe", stderr: "ignore", windowsHide: true, env,
      });
      let expired = false;
      const timer = setTimeout(() => { expired = true; if (child.exitCode === null) child.kill(); }, timeoutMs);
      try {
        const [code, raw] = await Promise.all([child.exited, new Response(child.stdout).text()]);
        if (expired) throw new AppError("SERVICE_UNAVAILABLE", "講者分析逾時，請縮短音檔後重試。");
        if (raw.length > 1_000_000) throw failed();
        const message = JSON.parse(raw);
        switch (message.error) {
          case "DEPENDENCY_MISSING": case "MODEL_MISSING": throw missing();
          case "NO_SPEECH": throw new AppError("BAD_REQUEST", "沒有清楚的語音，請檢查收音或手動標記。");
          case "TOO_LONG": throw new AppError("BAD_REQUEST", "講者分析一次最多處理 60 分鐘，請拆分紀錄。");
        }
        if (code || message.error) throw failed();
        return message.labels;
      } finally {
        clearTimeout(timer);
        if (child.exitCode === null) child.kill();
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw failed();
    }
  }
}
