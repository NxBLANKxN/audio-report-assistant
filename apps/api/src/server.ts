import { PythonSpeakerProvider } from "./modules/diarization/provider";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { openDatabase } from "./db/database";
import { createServices } from "./services";
import { createHttpHandler } from "./http";
import { readConfig } from "./config";
import { ExternalReportAdapter } from "./modules/report-generation/external-report-adapter";
import { PythonTranscriptionProvider } from "./modules/transcription/provider";
import { toTraditional } from "./modules/transcription/traditional";
import { openLiveWorker } from "./modules/transcription/live-provider";

const config = await readConfig();
mkdirSync(dirname(config.databasePath), { recursive: true });
const db = openDatabase(config.databasePath, { migrate: false });
const services = createServices(db, config.audio, config.transcription.enabled ? { provider: new PythonTranscriptionProvider(config.transcription), audioDirectory: config.audio.directory, convert: toTraditional } : undefined,
  config.transcription.enabled ? signal => openLiveWorker({ ...config.transcription, workerPath: resolve(dirname(config.transcription.workerPath), "live_worker.py") }, signal) : undefined,
  config.reportAi ? new ExternalReportAdapter(config.reportAi) : undefined,
  config.speakers ? new PythonSpeakerProvider(config.speakers) : undefined);
await services.audio.cleanup();
const handle = createHttpHandler({ services, webOrigin: config.webOrigin, secureCookie: config.secureCookie });
const server = Bun.serve({
  hostname: "127.0.0.1", port: config.port, idleTimeout: 255, maxRequestBodySize: Math.max(config.audio.maxBytes, config.audio.chunkBytes, 16 * 1024 * 1024) + 64 * 1024,
  fetch: (request, server) => handle(request, server.requestIP(request)?.address ?? "local"),
});
console.log(`API listening at http://127.0.0.1:${server.port}`);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await server.stop();
  await services.liveTranscription.close();
  await services.transcription.close();
  db.close();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
