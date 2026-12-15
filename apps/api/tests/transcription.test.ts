import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { openDatabase } from "../src/db/database";
import { createServices, type Services } from "../src/services";
import type { TranscriptionInput, TranscriptionProvider, TranscriptionResult } from "../src/modules/transcription/contracts";
import { createHttpHandler } from "../src/http";
import { createTRPCClient, httpLink } from "@trpc/client";
import type { AppRouter } from "../src/router";

let db: Database, services: Services;
let waiting: Array<{ input: TranscriptionInput; resolve: (result: TranscriptionResult) => void; reject: (error: Error) => void }>;
let record: ReturnType<Services["records"]["get"]>;
const owner = "transcription-owner", other = "transcription-other";
const provider: TranscriptionProvider = { transcribe: input => new Promise((resolve, reject) => {
  waiting.push({ input, resolve, reject });
  input.signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
}) };
const fakeConvert = (text: string) => text.replaceAll("汉", "漢").replaceAll("语", "語").replaceAll("测", "測").replaceAll("试", "試");
beforeEach(() => {
  db = openDatabase(":memory:"); waiting = [];
  for (const user of [owner, other]) db.query("INSERT INTO users VALUES (?, ?, ?, ?)").run(user, user, "test", "2026-11-03");
  services = createServices(db, undefined, { provider, audioDirectory: "test-results", convert: fakeConvert });
  record = services.records.create(owner, "轉錄紀錄");
  addClip(record.id);
  record = services.records.get(owner, record.id);
  record = services.records.chooseManual(owner, record.id, record.revision);
});
afterEach(async () => { await services.transcription.close(); db.close(); });
function addClip(recordId: string, userName = "課堂.webm") {
  const id = crypto.randomUUID();
  db.query("INSERT INTO record_audio (id, record_id, storage_key, original_name, origin, mime_type, byte_size, duration_seconds, created_at, status) VALUES (?, ?, ?, ?, 'microphone', 'audio/webm', 100, 60, ?, 'complete')")
    .run(id, recordId, `${crypto.randomUUID()}.audio`, userName, new Date().toISOString());
  return id;
}
function output(at = 0): TranscriptionResult {
  const clip = waiting[at].input.clips[0];
  return { language: "zh", text: "汉语测试 Hello", segments: [{ audioId: clip.id, audioName: clip.name, startSeconds: 0, endSeconds: 10.25, text: "汉语测试 Hello", speaker: null }] };
}
async function terminal(id: string) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const job = services.transcription.get(owner, id);
    if (!["queued", "running"].includes(job.status)) return job;
    await Bun.sleep(5);
  }
  throw new Error("Job did not finish");
}
async function succeed() {
  const job = services.transcription.start(owner, record.id, record.revision, "zh");
  waiting.at(-1)!.resolve(output(waiting.length - 1));
  expect((await terminal(job.id)).status).toBe("succeeded");
  return job;
}

test("轉錄完成只公開繁體結果，內部原始資料保留，套用後仍需確認", async () => {
  record = services.records.saveTranscript(owner, record.id, record.revision, "原手動文字", true);
  const job = await succeed();
  expect(services.records.get(owner, record.id).transcriptText).toBe("原手動文字");
  const result = services.transcription.result(owner, job.id);
  expect(result).not.toHaveProperty("raw"); expect(JSON.parse(db.query<{ raw_result_json: string }, [string]>("SELECT raw_result_json FROM transcription_jobs WHERE id = ?").get(job.id)!.raw_result_json).text).toBe("汉语测试 Hello"); expect(result.result.text).toBe("漢語測試 Hello");
  const applied = services.transcription.apply(owner, job.id, record.revision);
  expect(applied.currentStep).toBe(3); expect(applied.transcriptConfirmed).toBe(false);
  expect(applied.transcriptText).toBe("漢語測試 Hello"); expect(applied.transcriptSegments[0].speaker).toBeNull();
  expect(applied.transcriptSegments[0].endSeconds).toBe(10.25);
});

test("套用版本衝突不覆蓋較新文字；使用者再次確認新版後才可套用", async () => {
  const job = await succeed();
  const edited = services.records.saveTranscript(owner, record.id, record.revision, "後來編輯", false);
  expect(() => services.transcription.apply(owner, job.id, record.revision)).toThrow("新版本");
  expect(services.records.get(owner, record.id).transcriptText).toBe("後來編輯");
  expect(services.transcription.apply(owner, job.id, edited.revision).transcriptText).toBe("漢語測試 Hello");
});

test("開始、查詢、結果、取消、套用均驗證所有權；沒有音檔與過期版本被拒絕", async () => {
  expect(() => services.transcription.start(other, record.id, record.revision, "zh")).toThrow("找不到");
  expect(() => services.transcription.latest(other, record.id)).toThrow("找不到");
  expect(() => services.transcription.start(owner, record.id, record.revision - 1, "zh")).toThrow("新版本");
  const empty = services.records.create(owner, "空白");
  expect(() => services.transcription.start(owner, empty.id, empty.revision, "zh")).toThrow("音檔");
  const job = await succeed();
  for (const action of [() => services.transcription.get(other, job.id), () => services.transcription.result(other, job.id), () => services.transcription.cancel(other, job.id), () => services.transcription.apply(other, job.id, record.revision)]) expect(action).toThrow("找不到");
});

test("單一 GPU 佇列依序執行，重複開始拒絕，取消排隊及執行中任務均不套用結果", async () => {
  const first = services.transcription.start(owner, record.id, record.revision, "zh");
  expect(() => services.transcription.start(owner, record.id, record.revision, "zh")).toThrow("進行中");
  const secondRecord = services.records.create(owner, "另一筆"); addClip(secondRecord.id);
  const second = services.transcription.start(owner, secondRecord.id, secondRecord.revision, "auto");
  expect(waiting).toHaveLength(1); expect(services.transcription.get(owner, second.id).status).toBe("queued");
  expect(services.transcription.cancel(owner, second.id).status).toBe("cancelled");
  expect(services.transcription.cancel(owner, first.id).status).toBe("cancelled");
  expect(waiting[0].input.signal.aborted).toBe(true);
  await Bun.sleep(10); expect(waiting).toHaveLength(1);
  expect(services.records.get(owner, record.id).transcriptText).toBe("");
  expect(() => services.transcription.result(owner, first.id)).toThrow("尚未完成");
});

test("取消後可以明確重試，前一個結果不會改寫新任務", async () => {
  const first = services.transcription.start(owner, record.id, record.revision, "zh");
  services.transcription.cancel(owner, first.id); await Bun.sleep(10);
  const second = services.transcription.start(owner, record.id, record.revision, "auto");
  expect(waiting).toHaveLength(2);
  waiting[0].resolve(output(0)); waiting[1].resolve(output(1));
  expect((await terminal(second.id)).status).toBe("succeeded");
  expect(services.transcription.get(owner, first.id).status).toBe("cancelled");
  expect(services.transcription.latest(owner, record.id)?.id).toBe(second.id);
});

test("執行中來源變動會停止工作，完成後來源變動也不可套用舊結果", async () => {
  const first = services.transcription.start(owner, record.id, record.revision, "zh");
  addClip(record.id);
  expect((await terminal(first.id)).status).toBe("failed"); expect(waiting[0].input.signal.aborted).toBe(true);
  record = services.records.get(owner, record.id);
  const second = await succeed();
  addClip(record.id);
  expect(() => services.transcription.apply(owner, second.id, record.revision)).toThrow("來源已變更");
});

test("刪除紀錄會終止任務且不留下可被查詢的結果", async () => {
  const job = services.transcription.start(owner, record.id, record.revision, "zh");
  services.records.delete(owner, record.id, record.revision);
  const deadline = Date.now() + 1500;
  while (!waiting[0].input.signal.aborted && Date.now() < deadline) await Bun.sleep(10);
  expect(waiting[0].input.signal.aborted).toBe(true);
  expect(() => services.transcription.get(owner, job.id)).toThrow("找不到");
});

test("無效時間戳記或其他紀錄的來源不會成為可套用結果", async () => {
  const job = services.transcription.start(owner, record.id, record.revision, "zh");
  const invalid = output(); invalid.segments[0].endSeconds = 100;
  waiting[0].resolve(invalid);
  expect((await terminal(job.id)).status).toBe("failed");
  expect(() => services.transcription.apply(owner, job.id, record.revision)).toThrow("尚未完成");
  expect(services.records.get(owner, record.id).transcriptText).toBe("");
});

test("時間區段可編輯、確認與 TXT 匯出；改為全文後移除時間區段，原始辨識仍保留", async () => {
  const job = await succeed();
  let next = services.transcription.apply(owner, job.id, record.revision);
  const segments = next.transcriptSegments.map(segment => ({ ...segment, text: "修正內容", speaker: "訪談者" }));
  next = services.records.saveTranscript(owner, next.id, next.revision, "修正內容", true, segments);
  expect(next.transcriptConfirmed).toBe(true); expect(next.transcriptSegments[0].speaker).toBe("訪談者");
  const handle = createHttpHandler({ services, webOrigin: "http://localhost:5173", secureCookie: false });
  const cookie = `assistant_session=${services.auth.createSession(owner)}`;
  const url = `http://localhost/api/records/${record.id}/transcript/export`;
  expect((await handle(new Request(url))).status).toBe(401);
  const wrong = `assistant_session=${services.auth.createSession(other)}`;
  expect((await handle(new Request(url, { headers: { cookie: wrong } }))).status).toBe(404);
  const response = await handle(new Request(url, { headers: { cookie } }));
  expect(response.status).toBe(200); expect(await response.text()).toContain("[00:00:00–00:00:10] 訪談者：修正內容");
  expect(response.headers.get("content-disposition")).toContain(encodeURIComponent("轉錄紀錄.txt"));
  next = services.records.saveTranscript(owner, next.id, next.revision, "全文改寫", false, []);
  expect(next.transcriptSegments).toEqual([]); expect(services.transcription.result(owner, job.id)).not.toHaveProperty("raw");
});

test("保留區段必須與全文一致且使用真實來源名稱，音檔變動清除舊時間區段", async () => {
  const job = await succeed(); let next = services.transcription.apply(owner, job.id, record.revision);
  expect(() => services.records.saveTranscript(owner, next.id, next.revision, "不一致", false, next.transcriptSegments)).toThrow("不一致");
  const segments = next.transcriptSegments.map(segment => ({ ...segment, audioName: "偽造名稱" }));
  next = services.records.saveTranscript(owner, next.id, next.revision, next.transcriptText, false, segments);
  expect(next.transcriptSegments[0].audioName).toBe("課堂.webm");
  db.query("DELETE FROM record_audio WHERE id = ?").run(segments[0].audioId);
  expect(services.records.get(owner, next.id).transcriptSegments).toEqual([]);
});

test("服務關閉中斷工作，重啟後可查到失敗狀態，不自動重跑 GPU", async () => {
  const job = services.transcription.start(owner, record.id, record.revision, "zh");
  await services.transcription.close(); expect(waiting[0].input.signal.aborted).toBe(true);
  db.query("UPDATE transcription_jobs SET status = 'queued' WHERE id = ?").run(job.id);
  services = createServices(db, undefined, { provider, audioDirectory: "test-results", convert: fakeConvert });
  expect(services.transcription.get(owner, job.id).status).toBe("failed");
  expect(waiting).toHaveLength(1);
});

test("未設定轉錄服務回明確錯誤，手動逐字稿仍可用", async () => {
  await services.transcription.close(); services = createServices(db);
  expect(services.transcription.available).toBe(false);
  expect(() => services.transcription.start(owner, record.id, record.revision, "zh")).toThrow("尚未啟用");
  expect(services.records.saveTranscript(owner, record.id, record.revision, "手動", true).transcriptText).toBe("手動");
});

test("真正 tRPC client 可開始、查進度、取繁體結果與確認套用，並完成報告流程", async () => {
  const handle = createHttpHandler({ services, webOrigin: "http://localhost:5173", secureCookie: false });
  const cookie = `assistant_session=${services.auth.createSession(owner)}`;
  const client = createTRPCClient<AppRouter>({ links: [httpLink({ url: "http://localhost/trpc", fetch: (url, options) => {
    const headers = new Headers(options?.headers); headers.set("cookie", cookie); headers.set("origin", "http://localhost:5173");
    return handle(new Request(url, { ...options, headers }));
  } })] });
  expect((await client.transcription.settings.query()).available).toBe(true);
  const job = await client.transcription.start.mutate({ id: record.id, revision: record.revision, language: "zh" });
  expect((await client.transcription.latest.query({ id: record.id }))?.id).toBe(job.id);
  waiting[0].input.onProgress(0.5);
  expect((await client.transcription.get.query({ id: job.id })).progress).toBe(0.5);
  waiting[0].resolve(output()); await terminal(job.id);
  const publicResult = await client.transcription.result.query({ id: job.id });
  expect(publicResult.result.text).toBe("漢語測試 Hello"); expect(publicResult).not.toHaveProperty("raw");
  const applied = await client.transcription.applyResult.mutate({ id: job.id, revision: record.revision });
  const confirmed = await client.records.saveTranscript.mutate({ id: record.id, revision: applied.revision, text: applied.transcriptText, segments: applied.transcriptSegments, confirm: true });
  expect(confirmed.currentStep).toBe(4);
  const template = await client.templates.create.mutate({ name: "轉錄報告範本", description: "", sections: [{ key: "notes", heading: "筆記", defaultContentMarkdown: "", generationInstruction: "" }] });
  const result = await client.records.createReport.mutate({ id: record.id, revision: confirmed.revision, templateId: template.id });
  expect(result.record.currentStep).toBe(5); expect(result.report.recordId).toBe(record.id);
});

test("長逐字稿儲存使用專屬請求上限，其他 tRPC 仍維持 1 MiB", async () => {
  const handle = createHttpHandler({ services, webOrigin: "http://localhost:5173", secureCookie: false });
  const cookie = `assistant_session=${services.auth.createSession(owner)}`, headers = { cookie, origin: "http://localhost:5173", "content-type": "application/json" };
  const text = "a".repeat(1_100_000);
  const saved = await handle(new Request("http://localhost/trpc/records.saveTranscript", { method: "POST", headers, body: JSON.stringify({ id: record.id, revision: record.revision, text, confirm: false, segments: [] }) }));
  expect(saved.status).toBe(200); expect(services.records.get(owner, record.id).transcriptText.length).toBe(text.length);
  const otherRequest = await handle(new Request("http://localhost/trpc/records.create", { method: "POST", headers, body: JSON.stringify({ title: text }) }));
  expect(otherRequest.status).toBe(413);
});

test("手動全文儲存與 TXT 匯出統一轉繁體，英文數字換行保留", async () => {
  const saved = services.records.saveTranscript(owner, record.id, record.revision, "这个录音需要报告\nHello GPU 123", false, []);
  expect(saved.transcriptText).toBe("這個錄音需要報告\nHello GPU 123");
  const handle = createHttpHandler({ services, webOrigin: "http://localhost:5173", secureCookie: false });
  const response = await handle(new Request(`http://localhost/api/records/${record.id}/transcript/export`, { headers: { cookie: `assistant_session=${services.auth.createSession(owner)}` } }));
  expect(await response.text()).toBe(saved.transcriptText);
});

test("區段編輯儲存轉換內容與講者，保留來源時間且不放寬全文一致性", async () => {
  const job = await succeed();
  const current = services.transcription.apply(owner, job.id, record.revision);
  const segments = current.transcriptSegments.map(segment => ({ ...segment, text: "这个录音 Hello 123", speaker: "访谈者" }));
  expect(() => services.records.saveTranscript(owner, current.id, current.revision, "這個錄音 Hello 123", false, segments)).toThrow("不一致");
  const saved = services.records.saveTranscript(owner, current.id, current.revision, segments[0].text, false, segments);
  expect(saved.transcriptText).toBe("這個錄音 Hello 123");
  expect(saved.transcriptSegments[0]).toEqual({ ...segments[0], text: "這個錄音 Hello 123", speaker: "訪談者" });
  const legacy = services.records.saveTranscript(owner, saved.id, saved.revision, saved.transcriptText, true);
  expect(legacy.transcriptSegments).toEqual(saved.transcriptSegments);
});

test("同名覆蓋清除目標舊任務；紀錄合併移轉來源結果與區段", async () => {
  const sourceJob = await succeed();
  record = services.transcription.apply(owner, sourceJob.id, record.revision);
  const target = services.records.create(owner, "合併目標"); addClip(target.id);
  const targetJob = services.transcription.start(owner, target.id, target.revision, "zh");
  waiting[1].resolve(output(1)); await terminal(targetJob.id);
  const merged = services.records.update(owner, record.id, record.revision, target.title, { action: "overwrite", targetId: target.id, targetRevision: target.revision });
  expect(merged.transcriptSegments).toHaveLength(1);
  expect(services.transcription.get(owner, sourceJob.id).recordId).toBe(merged.id);
  expect(() => services.transcription.get(owner, targetJob.id)).toThrow("找不到");
  expect(services.transcription.apply(owner, sourceJob.id, merged.revision).transcriptText).toBe("漢語測試 Hello");
  const current = services.records.get(owner, merged.id);
  services.records.create(owner, current.title, { action: "overwrite", targetId: current.id, targetRevision: current.revision });
  expect(services.transcription.latest(owner, current.id)).toBeNull();
});
