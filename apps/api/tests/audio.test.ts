import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, writeFileSync, renameSync, rmdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "bun:sqlite";
import { openDatabase } from "../src/db/database";
import { createServices, type Services } from "../src/services";
import { createHttpHandler } from "../src/http";
import { AppError } from "../src/errors";
import { probeAudio, normalizeWebm } from "../src/modules/audio/probe";
import { readLimitedBody } from "../src/http-body";

const testRoot = fileURLToPath(new URL("../../../test-results", import.meta.url));
let directory: string;
let db: Database;
let services: Services;
let handle: ReturnType<typeof createHttpHandler>;
let cookie: string;
const owner = "audio-owner", other = "audio-other";
const origin = "http://localhost:5173";
const info = { mimeType: "audio/wav", durationSeconds: 1 };
const sample = () => new File(["test-audio-bytes"], "課堂.wav", { type: "text/plain" });
const paths = () => readdirSync(directory).filter(name => name.endsWith(".audio") || name.endsWith(".part"));
beforeEach(() => {
  directory = join(testRoot, `audio-${crypto.randomUUID()}`);
  mkdirSync(directory, { recursive: true });
  db = openDatabase(":memory:");
  for (const id of [owner, other]) db.query("INSERT INTO users VALUES (?, ?, ?, ?)").run(id, id, "test-hash", "2026-11-02");
  // Deliberate probe stub: these tests verify storage/transport, not decoding.
  services = createServices(db, { directory, maxBytes: 1024, probe: async path => {
    expect(await Bun.file(path).text()).toBe("test-audio-bytes");
    return info;
  } });
  cookie = `assistant_session=${services.auth.createSession(owner)}`;
  handle = createHttpHandler({ services, webOrigin: origin, secureCookie: false });
});
afterEach(() => {
  db.close();
  if (!resolve(directory).startsWith(resolve(testRoot) + sep)) throw new Error("Unsafe test cleanup");
  rmSync(directory, { recursive: true, force: true });
});
function request(id: string, method = "GET", body?: FormData, session = cookie, headers: Record<string, string> = {}) {
  return handle(new Request(`http://localhost:3000/api/records/${id}/audio`, { method, body, headers: { origin, cookie: session, ...headers } }));
}
function form(revision: number, file = sample()) {
  const data = new FormData(); data.set("file", file); data.set("revision", String(revision)); data.set("origin", "upload"); return data;
}
async function uploaded(title = "課堂") {
  const record = services.records.create(owner, title);
  return services.audio.upload(owner, record.id, record.revision, sample(), "upload");
}

test("音檔持久化、metadata 採用探測結果，非瀏覽器 MIME；列表不公開儲存路徑", async () => {
  const record = await uploaded();
  expect(record.currentStep).toBe(3);
  expect(record.audio).toEqual({ name: "課堂.wav", origin: "upload", mimeType: "audio/wav", byteSize: sample().size, durationSeconds: 1 });
  expect(paths()).toHaveLength(1);
  expect(JSON.stringify(services.records.list(owner))).not.toContain("storage_key");
  const response = await request(record.id);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("audio/wav");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("test-audio-bytes");
});

test("上傳、播放及下載均驗證登入和所有權，跨來源上傳被拒絕", async () => {
  const record = await uploaded();
  const otherCookie = `assistant_session=${services.auth.createSession(other)}`;
  expect((await request(record.id, "GET", undefined, "")).status).toBe(401);
  expect((await request(record.id, "GET", undefined, otherCookie)).status).toBe(404);
  expect((await request(record.id, "POST", form(record.revision), otherCookie)).status).toBe(404);
  expect((await request(record.id, "POST", form(record.revision), cookie, { origin: "http://evil.test" })).status).toBe(403);
  const download = await handle(new Request(`http://localhost/api/records/${record.id}/audio?download=1`, { headers: { cookie } }));
  expect(download.status).toBe(200);
  expect(download.headers.get("content-disposition")).toContain(encodeURIComponent("課堂.wav"));
  expect(services.records.get(owner, record.id).revision).toBe(record.revision);
});

test("multipart 上傳可返回完整紀錄，錯誤欄位及格式回 400", async () => {
  const record = services.records.create(owner, "課堂");
  expect((await request(record.id, "POST", form(record.revision))).status).toBe(200);
  const invalid = form(record.revision); invalid.set("origin", "system");
  expect((await request(record.id, "POST", invalid)).status).toBe(400);
  expect((await request(record.id, "POST")).status).toBe(400);
});

test("播放器支援起訖、開放結尾及 suffix Range，無效範圍回 416", async () => {
  const record = await uploaded();
  for (const [range, expected] of [["bytes=0-3", "test"], ["bytes=11-", "bytes"], ["bytes=-5", "bytes"]]) {
    const response = await request(record.id, "GET", undefined, cookie, { range });
    expect(response.status).toBe(206); expect(await response.text()).toBe(expected);
  }
  for (const range of ["bytes=100-200", "bytes=5-1", "bytes=-0", "bytes=-", "bytes=1-2,4-5"]) {
    const response = await request(record.id, "GET", undefined, cookie, { range });
    expect(response.status).toBe(416); expect(response.headers.get("content-range")).toBe("bytes */16");
  }
});

test("空檔與過大檔案回 413，實際串流也受限制且不產生檔案", async () => {
  const record = services.records.create(owner, "課堂");
  for (const size of [0, 1025]) {
    expect((await request(record.id, "POST", form(record.revision, new File([new Uint8Array(size)], "oversized.wav")))).status).toBe(413);
  }
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(12)); controller.close(); } });
  await expect(readLimitedBody(new Request("http://localhost", { method: "POST", body: stream }), 8)).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  expect(paths()).toHaveLength(0);
  expect(services.records.get(owner, record.id).revision).toBe(record.revision);
});

test("替換音檔清除原逐字稿並保留原報告，舊音檔實體刪除", async () => {
  let record = await uploaded();
  record = services.records.saveTranscript(owner, record.id, record.revision, "原文", true);
  const template = services.templates.create(owner, { name: "範本", description: "", sections: [{ key: "summary", heading: "摘要", defaultContentMarkdown: "", generationInstruction: "" }] });
  const report = services.reports.create(owner, record.title, template, { id: record.id, revision: record.revision });
  record = services.records.get(owner, record.id);
  const oldPath = paths()[0];
  const next = await services.audio.upload(owner, record.id, record.revision, sample(), "microphone");
  expect(next.audio?.origin).toBe("microphone"); expect(next.currentStep).toBe(3);
  expect(next.transcriptText).toBe(""); expect(next.transcriptConfirmed).toBe(false); expect(next.reportId).toBeNull();
  expect(services.reports.get(owner, report.id).recordId).toBeNull();
  expect(paths()).toHaveLength(1); expect(paths()[0]).not.toBe(oldPath);
});

test("過期版本及探測途中出現新版本都不可覆蓋音檔", async () => {
  const record = await uploaded();
  const oldPath = paths()[0];
  await expect(services.audio.upload(owner, record.id, record.revision - 1, sample(), "upload")).rejects.toMatchObject({ code: "CONFLICT" });
  const racing = createServices(db, { directory, maxBytes: 1024, probe: async () => {
    services.records.update(owner, record.id, record.revision, "新名稱"); return info;
  } });
  await expect(racing.audio.upload(owner, record.id, record.revision, sample(), "upload")).rejects.toMatchObject({ code: "CONFLICT" });
  expect(paths()).toEqual([oldPath]); expect(services.records.get(owner, record.id).title).toBe("新名稱");
});

test("無效媒體及儲存失敗不留半成品，不修改既有紀錄", async () => {
  const record = await uploaded(); const oldFiles = paths();
  const invalid = createServices(db, { directory, maxBytes: 1024, probe: async () => { throw new AppError("BAD_REQUEST", "invalid audio"); } });
  await expect(invalid.audio.upload(owner, record.id, record.revision, sample(), "upload")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const blocked = join(directory, "not-a-directory"); writeFileSync(blocked, "occupied");
  const unavailable = createServices(db, { directory: blocked, maxBytes: 1024, probe: async () => info });
  await expect(unavailable.audio.upload(owner, record.id, record.revision, sample(), "upload")).rejects.toThrow();
  expect(paths()).toEqual(oldFiles); expect(services.records.get(owner, record.id).revision).toBe(record.revision);
});

test("資料庫寫入失敗回復音檔 metadata、刪除佇列及紀錄，並移除新檔案", async () => {
  const record = await uploaded(); const oldFiles = paths();
  db.exec("CREATE TRIGGER fail_audio_update BEFORE UPDATE ON transcription_records BEGIN SELECT RAISE(ABORT, 'injected'); END;");
  await expect(services.audio.upload(owner, record.id, record.revision, sample(), "upload")).rejects.toThrow("injected");
  expect(paths()).toEqual(oldFiles); expect(services.records.get(owner, record.id).revision).toBe(record.revision);
  expect(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM audio_garbage").get()!.count).toBe(0);
});

test("刪除紀錄透過佇列清除音檔，失敗可重試", async () => {
  const record = await uploaded();
  services.records.delete(owner, record.id, record.revision);
  expect(paths()).toHaveLength(1);
  const originalPath = join(directory, paths()[0]);
  renameSync(originalPath, originalPath + ".saved");
  mkdirSync(originalPath); // unlink must fail on a directory on all platforms.
  await services.audio.cleanup();
  expect(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM audio_garbage").get()!.count).toBe(1);
  rmdirSync(originalPath); renameSync(originalPath + ".saved", originalPath);
  await services.audio.cleanup(); expect(paths()).toHaveLength(0);
  expect(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM audio_garbage").get()!.count).toBe(0);
});

test("建立同名紀錄覆蓋時移除舊音檔，改名合併則移轉來源音檔", async () => {
  const target = await uploaded("目標"); const source = await uploaded("來源");
  const sourceKey = db.query<{ storage_key: string }, [string]>("SELECT storage_key FROM record_audio WHERE record_id = ?").get(source.id)!.storage_key;
  const merged = services.records.update(owner, source.id, source.revision, target.title, { action: "overwrite", targetId: target.id, targetRevision: target.revision });
  await services.audio.cleanup(); expect(paths()).toEqual([sourceKey]); expect(merged.audio).not.toBeNull();
  const blank = services.records.create(owner, target.title, { action: "overwrite", targetId: merged.id, targetRevision: merged.revision });
  await services.audio.cleanup(); expect(paths()).toHaveLength(0); expect(blank.audio).toBeNull(); expect(blank.currentStep).toBe(2);
});

test("ffprobe 不存在回傳 503 且不留下暫存檔", async () => {
  const record = services.records.create(owner, "課堂");
  const missing = createServices(db, { directory, maxBytes: 1024, ffprobePath: join(directory, "missing-ffprobe") });
  const handler = createHttpHandler({ services: missing, webOrigin: origin, secureCookie: false });
  const response = await handler(new Request(`http://localhost/api/records/${record.id}/audio`, { method: "POST", body: form(record.revision), headers: { origin, cookie } }));
  expect(response.status).toBe(503); expect((await response.json()).error.message).toContain("ffprobe");
  expect(paths()).toHaveLength(0);
});

test("重啟清理候選檔與 part，進行中的音檔不被其他請求清除", async () => {
  const key = `${crypto.randomUUID()}.audio`;
  writeFileSync(join(directory, key), "interrupted"); writeFileSync(join(directory, key + ".part"), "partial");
  db.query("INSERT INTO audio_garbage VALUES (?)").run(key);
  await services.audio.cleanup(); expect(paths()).toHaveLength(0);
  const record = services.records.create(owner, "課堂");
  let duringProbe = false;
  const active = createServices(db, { directory, maxBytes: 1024, probe: async path => {
    await active.audio.cleanup();
    duringProbe = await Bun.file(path).exists();
    return info;
  } });
  await active.audio.upload(owner, record.id, record.revision, sample(), "upload");
  expect(duringProbe).toBe(true); expect(paths()).toHaveLength(1);
});

test("HTTP 刪除紀錄即清除檔案，遺失的檔案回 404", async () => {
  const record = await uploaded();
  const response = await handle(new Request("http://localhost/trpc/records.delete", { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify({ id: record.id, revision: record.revision }) }));
  expect(response.status).toBe(200); expect(paths()).toHaveLength(0);
  const next = await uploaded("另一筆"); rmSync(join(directory, paths()[0]));
  expect((await request(next.id)).status).toBe(404);
});

const ffprobe = Bun.which("ffprobe"), ffmpeg = Bun.which("ffmpeg");
test.skipIf(!ffprobe || !ffmpeg)("真實 FFmpeg：WAV、無 duration 的 WebM、偽造及影片檔案驗證", async () => {
  const wav = join(directory, "test.wav");
  const video = join(directory, "test.mp4");
  const webm = join(directory, "test.webm");
  const encode = async (args: string[]) => {
    const result = Bun.spawn([ffmpeg!, "-v", "error", ...args], { stdout: "ignore", stderr: "pipe" });
    const error = await new Response(result.stderr).text();
    expect(await result.exited, error).toBe(0);
  };
  await encode(["-f", "lavfi", "-i", "sine=frequency=440:duration=1", wav]);
  await encode(["-i", wav, "-c:a", "libopus", "-live", "1", webm]);
  await encode(["-f", "lavfi", "-i", "color=size=16x16:duration=1", "-c:v", "mpeg4", video]);
  expect((await probeAudio(wav, ffprobe!)).durationSeconds).toBeCloseTo(1, 1);
  expect((await probeAudio(webm, ffprobe!)).durationSeconds).toBeCloseTo(1, 1);
  const normalized = join(directory, "seekable.webm");
  await normalizeWebm(webm, normalized, ffmpeg!);
  expect((await probeAudio(normalized, ffprobe!)).durationSeconds).toBeCloseTo(1, 1);
  await expect(probeAudio(video, ffprobe!)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(probeAudio(join(directory, "missing.wav"), ffprobe!)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  writeFileSync(join(directory, "fake.wav"), "not audio");
  await expect(probeAudio(join(directory, "fake.wav"), ffprobe!)).rejects.toMatchObject({ code: "BAD_REQUEST" });
});
