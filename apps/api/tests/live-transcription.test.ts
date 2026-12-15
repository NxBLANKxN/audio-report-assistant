import { afterEach, beforeEach, expect, test } from "bun:test";
import { createServices, type Services } from "../src/services";
import { openDatabase } from "../src/db/database";
import type { Database } from "bun:sqlite";
import type { LiveUpdate, LiveWorker, LiveWorkerFactory } from "../src/modules/transcription/live-provider";
import { createHttpHandler } from "../src/http";
import { createTRPCClient, httpLink } from "@trpc/client";
import type { AppRouter } from "../src/router";

let db: Database, services: Services, audioId: string, recordId: string, calls: number, closed: number;
let handler: (pcm: string, final: boolean) => Promise<LiveUpdate>;
const owner = "live-owner", other = "live-other";
const pcm = Buffer.alloc(160000).toString("base64");
const batch = { transcribe: async () => { throw new Error("batch stub"); } };
let factory: LiveWorkerFactory;
beforeEach(() => {
  db = openDatabase(":memory:"); calls = 0; closed = 0;
  for (const id of [owner, other]) db.query("INSERT INTO users VALUES (?,?,?,?)").run(id, id, "hash", "2026-11-03");
  let samples = 0;
  handler = async (encoded, final) => {
    const before = samples; samples += Buffer.from(encoded, "base64").length / 2;
    return { type: "result", samples, confirmed: samples > before ? [{ startSeconds: before / 16000, endSeconds: samples / 16000, text: "汉语 Hello 123" }] : [], provisional: [] };
  };
  factory = async () => ({ append: async (...args) => { calls++; return handler(...args); }, close: async () => { closed++; } });
  services = createServices(db, undefined, { provider: batch, audioDirectory: "test-results", convert: text => text }, factory);
  const record = services.records.create(owner, "即時測試"); recordId = record.id;
  audioId = crypto.randomUUID();
  services.audio.clips.begin(owner, recordId, record.revision, { audioId, name: "錄音.webm", origin: "microphone", mimeType: "audio/webm" });
});
afterEach(async () => { await services.liveTranscription.close(); await services.transcription.close(); db.close(); });
function complete(seconds: number) {
  db.query("UPDATE record_audio SET status = 'complete', duration_seconds = ? WHERE id = ?").run(seconds, audioId);
  const record = services.records.get(owner, recordId);
  return services.records.chooseManual(owner, recordId, record.revision);
}

test("順序傳送、重送去重、尾段完成、繁體結果及明確套用保留時間與來源", async () => {
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  const first = await services.liveTranscription.append(owner, session.id, 0, pcm, false);
  expect(first.confirmed[0].text).toBe("漢語 Hello 123");
  expect((await services.liveTranscription.append(owner, session.id, 0, pcm, false)).nextSequence).toBe(1);
  expect(calls).toBe(1);
  const final = await services.liveTranscription.append(owner, session.id, 1, Buffer.alloc(32000).toString("base64"), true, 1);
  expect(final.status).toBe("finished"); expect(final.confirmed[0].startSeconds).toBe(5); expect(final.seconds).toBe(6);
  expect(services.liveTranscription.busy).toBe(false); expect(closed).toBe(1);
  expect(services.records.get(owner, recordId).transcriptText).toBe("");
  const record = complete(6);
  expect(services.liveTranscription.list(owner, recordId).canApply).toBe(true);
  expect(() => services.liveTranscription.apply(owner, recordId, record.revision - 1)).toThrow("新版本");
  const saved = services.liveTranscription.apply(owner, recordId, record.revision);
  expect(saved.transcriptConfirmed).toBe(false); expect(saved.transcriptSegments[1]).toMatchObject({ audioId, audioName: "錄音.webm", startSeconds: 5, endSeconds: 6, speaker: null });
});

test("亂序、不同內容重送、不合法 PCM 與超大區塊均被拒絕", async () => {
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  await expect(services.liveTranscription.append(owner, session.id, 1, pcm, false)).rejects.toThrow("依序");
  await expect(services.liveTranscription.append(owner, session.id, 0, "%%%", false)).rejects.toThrow("格式");
  await expect(services.liveTranscription.append(owner, session.id, 0, "AA==", true)).rejects.toThrow("PCM");
  await expect(services.liveTranscription.append(owner, session.id, 0, Buffer.alloc(160002).toString("base64"), true)).rejects.toThrow("PCM");
  await services.liveTranscription.append(owner, session.id, 0, pcm, false);
  await expect(services.liveTranscription.append(owner, session.id, 0, Buffer.alloc(160000, 1).toString("base64"), false)).rejects.toThrow("依序");
});

test("開始、讀取、傳送、取消、套用及清單皆驗證所有權", async () => {
  await expect(services.liveTranscription.start(other, recordId, audioId)).rejects.toThrow("找不到");
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  expect(() => services.liveTranscription.get(other, session.id)).toThrow("找不到");
  await expect(services.liveTranscription.append(other, session.id, 0, pcm, false)).rejects.toThrow("找不到");
  await expect(services.liveTranscription.cancel(other, session.id)).rejects.toThrow("找不到");
  expect(() => services.liveTranscription.list(other, recordId)).toThrow("找不到");
  expect(() => services.liveTranscription.apply(other, recordId, 1)).toThrow("找不到");
});

test("一個 GPU 即時工作互斥；批次工作亦不得同時開始", async () => {
  await services.liveTranscription.start(owner, recordId, audioId);
  await expect(services.liveTranscription.start(owner, recordId, audioId)).rejects.toThrow("GPU");
  expect(() => services.transcription.start(owner, recordId, services.records.get(owner, recordId).revision, "zh")).toThrow("即時");
});

test("已有排隊批次工作時拒絕即時工作，模型載入失敗會釋放 GPU", async () => {
  db.query("INSERT INTO transcription_jobs (id,user_id,record_id,status,language,snapshot_json,created_at) VALUES (?,?,?,'queued','zh','{}',?)").run(crypto.randomUUID(), owner, recordId, "2026-11-03");
  await expect(services.liveTranscription.start(owner, recordId, audioId)).rejects.toThrow("GPU");
  db.query("DELETE FROM transcription_jobs").run();
  await services.liveTranscription.close();
  services = createServices(db, undefined, undefined, async () => { throw new Error("DLL missing"); });
  await expect(services.liveTranscription.start(owner, recordId, audioId)).rejects.toThrow("無法啟動");
  expect(services.liveTranscription.busy).toBe(false);
  expect(services.liveTranscription.list(owner, recordId).sessions[0].status).toBe("failed");
});

test("相同處理中區塊共用工作，不同區塊不能併行推論", async () => {
  let resolve!: (result: LiveUpdate) => void;
  handler = () => new Promise(yes => { resolve = yes; });
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  const first = services.liveTranscription.append(owner, session.id, 0, pcm, false);
  const retry = services.liveTranscription.append(owner, session.id, 0, pcm, false);
  await expect(services.liveTranscription.append(owner, session.id, 0, Buffer.alloc(160000, 1).toString("base64"), false)).rejects.toThrow("前一個");
  resolve({ type: "result", samples: 80000, confirmed: [], provisional: [] });
  await Promise.all([first, retry]); expect(calls).toBe(1);
});

test("異常樣本數或時間戳記會終止工作且不污染已儲存逐字稿", async () => {
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  handler = async () => ({ type: "result", samples: 80000, confirmed: [{ startSeconds: 0, endSeconds: 100, text: "invalid" }], provisional: [] });
  await expect(services.liveTranscription.append(owner, session.id, 0, pcm, false)).rejects.toThrow("失敗");
  expect(services.liveTranscription.get(owner, session.id).status).toBe("failed");
  expect(services.liveTranscription.busy).toBe(false);
  expect(services.records.get(owner, recordId).transcriptText).toBe("");
});

test("取消、重啟及刪除來源後無法套用舊結果", async () => {
  const first = await services.liveTranscription.start(owner, recordId, audioId);
  expect((await services.liveTranscription.cancel(owner, first.id)).status).toBe("cancelled");
  const second = await services.liveTranscription.start(owner, recordId, audioId);
  await services.liveTranscription.close();
  db.query("UPDATE live_transcription_sessions SET status = 'listening' WHERE id = ?").run(second.id);
  services = createServices(db, undefined, undefined, factory);
  expect(services.liveTranscription.get(owner, second.id).status).toBe("failed");
  db.query("DELETE FROM record_audio WHERE id = ?").run(audioId);
  expect(() => services.liveTranscription.get(owner, second.id)).toThrow("找不到");
});

test("錄音長度不符與其他音檔缺少即時結果時不允許套用", async () => {
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  await services.liveTranscription.append(owner, session.id, 0, pcm, true);
  const record = complete(20);
  expect(() => services.liveTranscription.apply(owner, recordId, record.revision)).toThrow("長度");
  services.audio.clips.begin(owner, recordId, record.revision, { audioId: crypto.randomUUID(), name: "other.webm", origin: "microphone", mimeType: "audio/webm" });
  expect(services.liveTranscription.list(owner, recordId).canApply).toBe(false);
});

test("暫定文字可修訂，已確認區段增量取得；確認前不更新逐字稿", async () => {
  const session = await services.liveTranscription.start(owner, recordId, audioId);
  handler = async () => ({ type: "result", samples: 80000, confirmed: [], provisional: [{ startSeconds: 1, endSeconds: 4, text: "暂定" }] });
  const first = await services.liveTranscription.append(owner, session.id, 0, pcm, false);
  expect(first.provisional[0].text).toBe("暫定");
  handler = async () => ({ type: "result", samples: 160000, confirmed: [{ startSeconds: 1, endSeconds: 4, text: "确认" }], provisional: [{ startSeconds: 6, endSeconds: 9, text: "尾段" }] });
  const second = await services.liveTranscription.append(owner, session.id, 1, pcm, false);
  expect(second.confirmed[0].text).toBe("確認"); expect(second.provisional[0].text).toBe("尾段");
  expect(services.liveTranscription.get(owner, session.id, 1).confirmed).toEqual([]);
  expect(services.records.get(owner, recordId).transcriptText).toBe("");
});

test("tRPC 即時工作與 CSRF／登入保護可完整走到 TXT 匯出", async () => {
  const handle = createHttpHandler({ services, webOrigin: "http://localhost:5173", secureCookie: false });
  const cookie = `assistant_session=${services.auth.createSession(owner)}`;
  const client = createTRPCClient<AppRouter>({ links: [httpLink({ url: "http://localhost/trpc", fetch: (url, options) => handle(new Request(url, { ...options, headers: { cookie, origin: "http://localhost:5173", "content-type": "application/json" } })) })] });
  expect((await client.liveTranscription.settings.query()).available).toBe(true);
  const session = await client.liveTranscription.start.mutate({ id: recordId, audioId });
  const result = await client.liveTranscription.append.mutate({ id: session.id, sequence: 0, pcm, final: true });
  expect(result.status).toBe("finished");
  const record = complete(5);
  const saved = await client.liveTranscription.applyResult.mutate({ id: recordId, revision: record.revision });
  expect(saved.transcriptText).toBe("漢語 Hello 123");
  const url = `http://localhost/api/records/${recordId}/transcript/export`;
  expect((await handle(new Request(url))).status).toBe(401);
  expect(await (await handle(new Request(url, { headers: { cookie } }))).text()).toContain("[00:00:00–00:00:05]");
  expect((await handle(new Request("http://localhost/trpc/liveTranscription.start", { method: "POST", headers: { cookie }, body: "{}" }))).status).toBe(403);
});

test("模型載入期間關閉會等待載入取消與資源清理，不留下 GPU 租用", async () => {
  await services.liveTranscription.close(); await services.transcription.close();
  let released = false;
  services = createServices(db, undefined, undefined, signal => new Promise<LiveWorker>((_, reject) => {
    signal.addEventListener("abort", () => { setTimeout(() => { released = true; reject(new Error("cancelled during initialization")); }, 20); }, { once: true });
  }));
  const opening = services.liveTranscription.start(owner, recordId, audioId).catch(error => error);
  expect(services.liveTranscription.busy).toBe(true);
  await services.liveTranscription.close(); await opening;
  expect(released).toBe(true); expect(services.liveTranscription.busy).toBe(false);
  expect(services.liveTranscription.list(owner, recordId).sessions[0].status).toBe("failed");
});
