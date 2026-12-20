import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { ReportAiConfig } from "./modules/report-generation/external-report-adapter";

// Missing or malformed report settings must not prevent manual editing or transcription.
export function reportAiConfig(env: Record<string, string | undefined>): ReportAiConfig | undefined {
  const raw = env.REPORT_AI_URL?.trim();
  const model = env.REPORT_AI_MODEL?.trim();
  const apiKey = env.REPORT_AI_API_KEY?.trim() || undefined;
  if (!raw && !model && !apiKey) return undefined;
  const format = env.REPORT_AI_FORMAT?.trim() || "markdown";
  const timeoutMs = Number(env.REPORT_AI_TIMEOUT_MS?.trim() || 120000);
  const maxInputChars = Number(env.REPORT_AI_MAX_INPUT_CHARS?.trim() || 24000);
  const url = raw && URL.canParse(raw) ? new URL(raw) : undefined;
  const loopback = url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((format !== "markdown" && format !== "json_schema") || !url || !raw || !/^https?:\/\//i.test(raw) || /[\s\\#]/.test(raw) || url.username || url.password ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      !model || /[\r\n]/.test(model) || (apiKey && /[^!-~]/.test(apiKey)) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 240000 ||
      !Number.isInteger(maxInputChars) || maxInputChars < 1 || maxInputChars > 200000) {
    console.warn("AI 報告整理停用，請檢查 REPORT_AI_URL、模型、金鑰與長度或逾時設定。");
    return undefined;
  }
  return { url: url.href, model, apiKey, timeoutMs, maxInputChars, format };
}

export async function readConfig() {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const envFile = Bun.file(resolve(root, ".env"));
  const env = { ...Bun.env };
  if (await envFile.exists()) {
    for (const [key, value] of Object.entries(parseEnv(await envFile.text()))) if (env[key] === undefined) env[key] = value;
  }
  const port = Number(env.API_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("API_PORT must be between 1 and 65535.");
  const webOrigin = env.WEB_ORIGIN ?? "http://localhost:5173";
  if (new URL(webOrigin).origin !== webOrigin) throw new Error("WEB_ORIGIN must be an origin without a trailing slash.");
  if (env.COOKIE_SECURE && !["true", "false"].includes(env.COOKIE_SECURE)) throw new Error("COOKIE_SECURE must be true or false.");
  const audioMaxMiB = Number(env.AUDIO_MAX_MIB ?? 100);
  if (!Number.isInteger(audioMaxMiB) || audioMaxMiB < 1 || audioMaxMiB > 1024) throw new Error("AUDIO_MAX_MIB must be between 1 and 1024.");
  const chunkMiB = Number(env.AUDIO_CHUNK_MIB ?? 8);
  if (!Number.isInteger(chunkMiB) || chunkMiB < 1 || chunkMiB > 32) throw new Error("AUDIO_CHUNK_MIB must be between 1 and 32.");
  if (env.TRANSCRIPTION_ENABLED && !["true", "false"].includes(env.TRANSCRIPTION_ENABLED)) throw new Error("TRANSCRIPTION_ENABLED must be true or false.");
  const timeoutMinutes = Number(env.TRANSCRIPTION_TIMEOUT_MINUTES ?? 1440);
  if (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 10080) throw new Error("TRANSCRIPTION_TIMEOUT_MINUTES must be between 1 and 10080.");
  const speakerTimeoutMs = Number(env.SPEAKER_TIMEOUT_MS ?? 210_000);
  if (!Number.isInteger(speakerTimeoutMs) || speakerTimeoutMs < 1 || speakerTimeoutMs > 240_000)
    throw new Error("SPEAKER_TIMEOUT_MS must be between 1 and 240000.");
  if (env.SPEAKER_ENABLED && !["true", "false"].includes(env.SPEAKER_ENABLED))
    throw new Error("SPEAKER_ENABLED must be true or false.");
  const pythonPath = resolve(root, env.TRANSCRIPTION_PYTHON ?? (process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"));
  const speakers = env.SPEAKER_ENABLED === "false" ? undefined : {
    pythonPath, workerPath: resolve(root, "workers/transcription/diarize.py"),
    modelDir: resolve(root, env.SPEAKER_MODEL_DIR ?? "data/models/diarization"), timeoutMs: speakerTimeoutMs,
  };
  return { port, webOrigin, speakers, reportAi: reportAiConfig(env), secureCookie: env.COOKIE_SECURE === "true", databasePath: resolve(root, env.DATABASE_PATH ?? "data/assistant.sqlite"),
    audio: { directory: resolve(root, env.AUDIO_DIRECTORY ?? "data/audio"), maxBytes: audioMaxMiB * 1024 * 1024, chunkBytes: chunkMiB * 1024 * 1024, ffprobePath: env.FFPROBE_PATH || "ffprobe", ffmpegPath: env.FFMPEG_PATH || "ffmpeg" },
    transcription: { enabled: env.TRANSCRIPTION_ENABLED !== "false", pythonPath, workerPath: resolve(root, "workers/transcription/worker.py"), modelPath: resolve(root, env.TRANSCRIPTION_MODEL_PATH ?? "data/models/faster-whisper-large-v3"), dllDirectory: env.TRANSCRIPTION_DLL_DIRECTORY ? resolve(root, env.TRANSCRIPTION_DLL_DIRECTORY) : "", timeoutMinutes } };
}
