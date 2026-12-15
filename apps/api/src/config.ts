import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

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
  return { port, webOrigin, secureCookie: env.COOKIE_SECURE === "true", databasePath: resolve(root, env.DATABASE_PATH ?? "data/assistant.sqlite"),
    audio: { directory: resolve(root, env.AUDIO_DIRECTORY ?? "data/audio"), maxBytes: audioMaxMiB * 1024 * 1024, chunkBytes: chunkMiB * 1024 * 1024, ffprobePath: env.FFPROBE_PATH || "ffprobe", ffmpegPath: env.FFMPEG_PATH || "ffmpeg" },
    transcription: { enabled: env.TRANSCRIPTION_ENABLED !== "false", pythonPath: resolve(root, env.TRANSCRIPTION_PYTHON ?? (process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python")), workerPath: resolve(root, "workers/transcription/worker.py"), modelPath: resolve(root, env.TRANSCRIPTION_MODEL_PATH ?? "data/models/faster-whisper-large-v3"), dllDirectory: env.TRANSCRIPTION_DLL_DIRECTORY ? resolve(root, env.TRANSCRIPTION_DLL_DIRECTORY) : "", timeoutMinutes } };
}
