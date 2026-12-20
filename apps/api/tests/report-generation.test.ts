import { afterEach, describe, expect, test } from "bun:test";
import { reportAiConfig } from "../src/config";
import { openDatabase } from "../src/db/database";
import { createHttpHandler } from "../src/http";
import { ExternalReportAdapter } from "../src/modules/report-generation/external-report-adapter";
import { createServices } from "../src/services";

const config = { url: "http://127.0.0.1:8888/v1/chat/completions", model: "unit-model", apiKey: "unit-credential", timeoutMs: 1500, maxInputChars: 24000 };
const template = {
  name: "會議範本", description: "內部說明不外傳",
  sections: [
    { key: "minutes", heading: "決議", generationInstruction: "整理展示時間的分配", defaultContentMarkdown: "" },
    { key: "todo", heading: "待辦", generationInstruction: "保留未完成的工作", defaultContentMarkdown: "請準備離線備份" },
  ],
};
const candidate = "# 例會\n\n## 決議\n展示五分鐘\n\n## 待辦\n週五彩排、準備離線備份";
const answer = (content = candidate, finish_reason = "stop") => Response.json({ choices: [{ message: { content }, finish_reason }] });
const origin = "http://localhost:5173";
type Transport = (url: string, options: RequestInit) => Promise<Response>;
const dbs: ReturnType<typeof openDatabase>[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

async function fixture(send: Transport = async () => answer(), text = "展示五分鐘，週五彩排") {
  const db = openDatabase(":memory:");
  dbs.push(db);
  const requests: RequestInit[] = [];
  const generator = new ExternalReportAdapter(config, async (url, options) => {
    requests.push(options);
    return send(url, options);
  });
  const services = createServices(db, undefined, undefined, undefined, generator);
  const handle = createHttpHandler({ services, webOrigin: origin, secureCookie: false });
  // Seed test owners only. The production handler still validates the session and resource owner.
  const id = crypto.randomUUID(), otherId = crypto.randomUUID();
  const insert = db.query("INSERT INTO users(id, username, password_hash, created_at) VALUES(?, ?, ?, ?)");
  insert.run(id, "editor", "disabled", new Date().toISOString());
  insert.run(otherId, "another", "disabled", new Date().toISOString());
  const cookie = "assistant_session=" + services.auth.createSession(id);
  const invoke = async (path: string, input?: object, auth = cookie) => {
    const request = new Request("http://localhost:3000/trpc/reports." + path, {
      method: input ? "POST" : "GET", headers: { origin, cookie: auth, "content-type": "application/json" },
      body: input ? JSON.stringify(input) : undefined,
    });
    const response = await handle(request);
    return { status: response.status, json: await response.json() };
  };
  const snapshot = services.templates.create(id, template);
  let record = services.records.create(id, "例會");
  record = services.records.chooseManual(id, record.id, record.revision);
  record = services.records.saveTranscript(id, record.id, record.revision, text, true);
  const report = services.reports.create(id, record.title, snapshot, record);
  record = services.records.get(id, record.id);
  const exportSaved = async () => (await handle(new Request("http://localhost:3000/api/reports/" + report.id + "/export", { headers: { cookie } }))).text();
  const generate = { id: report.id, revision: report.revision };
  const apply = { ...generate, title: report.title, contentMarkdown: candidate, aiSource: { recordId: record.id, recordRevision: record.revision } };
  return { db, id, otherId, invoke, services, requests, exportSaved, snapshot, record, report, generate, apply };
}

describe("UC-08 AI 整理", () => {
  test("僅允許伺服器設定，拒絕不安全或不完整的設定", () => {
    expect(reportAiConfig({})).toBeUndefined();
    const env = { REPORT_AI_URL: config.url, REPORT_AI_MODEL: config.model };
    expect(reportAiConfig(env)).toMatchObject({ model: config.model, timeoutMs: 120000, maxInputChars: 24000 });
    expect(reportAiConfig({ ...env, REPORT_AI_URL: "https://models.example/api" })?.url).toBe("https://models.example/api");
    for (const url of ["http://example.org", "ftp://localhost", "https://user:key@example.org", "https://site.example#token"]) {
      expect(reportAiConfig({ ...env, REPORT_AI_URL: url })).toBeUndefined();
    }
    expect(reportAiConfig({ ...env, REPORT_AI_TIMEOUT_MS: "0" })).toBeUndefined();
  });

  test("預覽與下載不寫入，套用後才更新一次，保留原始範本及講者", async () => {
    const f = await fixture();
    const { services, record, id, report } = f;
    const audioId = crypto.randomUUID();
    f.db.query("INSERT INTO record_audio(id,record_id,storage_key,original_name,origin,mime_type,created_at,status,duration_seconds) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(audioId, record.id, "private-path", "檔名不外傳.wav", "upload", "audio/wav", new Date().toISOString(), "complete", 5);
    const updated = services.records.saveTranscript(id, record.id, record.revision, record.transcriptText, true, [
      { audioId, audioName: "測試", startSeconds: 0, endSeconds: 4, text: record.transcriptText, speaker: "講者 A" },
    ]);
    services.templates.delete(id, f.snapshot.id, f.snapshot.revision);
    expect((await f.invoke("aiSettings")).json.result.data).toEqual({ configured: true });
    expect(await f.exportSaved()).toBe(report.contentMarkdown);
    expect(f.requests).toHaveLength(0);
    const result = await f.invoke("generate", f.generate);
    expect(result.status).toBe(200);
    expect(result.json.result.data).toEqual({ candidateMarkdown: candidate, sourceRevision: report.revision, sourceRecordId: record.id, sourceRecordRevision: updated.revision });
    const options = f.requests[0];
    expect(options.redirect).toBe("error");
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer " + config.apiKey);
    const request = JSON.parse(String(options.body));
    expect(request.stream).toBe(false);
    expect(request.model).toBe(config.model);
    const payload = JSON.parse(request.messages[1].content);
    expect(payload.transcriptText).toBe("講者 A：" + record.transcriptText);
    expect(payload.contentMarkdown).toBe(report.contentMarkdown);
    expect(payload.sections[0]).toEqual({ heading: "決議", generationInstruction: template.sections[0].generationInstruction });
    for (const secret of [id, record.id, report.id, audioId, "檔名不外傳", "內部說明不外傳", config.apiKey]) expect(options.body).not.toContain(secret);
    expect(await f.exportSaved()).toBe(report.contentMarkdown);
    expect(services.reports.get(id, report.id).revision).toBe(1);
    const apply = { ...f.apply, aiSource: { recordId: record.id, recordRevision: updated.revision } };
    expect((await f.invoke("update", apply)).json.result.data.revision).toBe(2);
    expect(await f.exportSaved()).toBe(candidate);
    expect((await f.invoke("update", apply)).status).toBe(409);
    expect(f.requests).toHaveLength(1);
  });

  test("未登入、他人報告、過期版本及無來源，均不呼叫模型", async () => {
    const f = await fixture();
    expect((await f.invoke("aiSettings", undefined, "")).status).toBe(401);
    expect((await f.invoke("generate", f.generate, "")).status).toBe(401);
    expect((await f.invoke("generate", f.generate, "assistant_session=" + f.services.auth.createSession(f.otherId))).status).toBe(404);
    expect((await f.invoke("generate", { ...f.generate, revision: 2 })).status).toBe(409);
    const orphan = f.services.reports.create(f.id, "獨立報告", f.snapshot);
    expect((await f.invoke("generate", { id: orphan.id, revision: orphan.revision })).status).toBe(400);
    expect(f.requests).toHaveLength(0);
  });

  test("明確略過及未確認逐字稿均無法整理，手動儲存仍可用", async () => {
    const f = await fixture(undefined, "  ");
    expect((await f.invoke("generate", f.generate)).status).toBe(400);
    f.services.records.saveTranscript(f.id, f.record.id, f.record.revision, "仍在校正", false);
    expect((await f.invoke("generate", f.generate)).status).toBe(400);
    expect((await f.invoke("update", { ...f.generate, title: "手動更新", contentMarkdown: "手動正文" })).status).toBe(200);
    expect(await f.exportSaved()).toBe("手動正文");
    expect(f.requests).toHaveLength(0);
  });

  test("同時點擊只送一次，等待期間改稿會作廢舊回覆", async () => {
    const response = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const f = await fixture(async () => { started.resolve(); return response.promise; });
    const first = f.invoke("generate", f.generate);
    await started.promise;
    expect((await f.invoke("generate", f.generate)).status).toBe(429);
    f.services.reports.update(f.id, f.report.id, f.report.revision, f.report.title, "另一個分頁的新稿");
    response.resolve(answer());
    expect((await first).status).toBe(409);
    expect((await f.invoke("update", f.apply)).status).toBe(409);
    expect(await f.exportSaved()).toBe("另一個分頁的新稿");
    expect(f.requests).toHaveLength(1);
  });

  test("套用時拒絕改名、同名覆蓋及逐字稿版本衝突", async () => {
    const f = await fixture();
    expect((await f.invoke("generate", f.generate)).status).toBe(200);
    expect((await f.invoke("update", { ...f.apply, title: "其他標題" })).status).toBe(400);
    expect((await f.invoke("update", { ...f.apply, collision: { action: "number" } })).status).toBe(400);
    f.services.records.saveTranscript(f.id, f.record.id, f.record.revision, "更新後的逐字稿", true);
    expect((await f.invoke("update", f.apply)).status).toBe(409);
    expect(await f.exportSaved()).toBe(f.report.contentMarkdown);
  });

  test("過長輸入不截斷、不傳送", async () => {
    const f = await fixture(undefined, "測".repeat(config.maxInputChars));
    expect((await f.invoke("generate", f.generate)).status).toBe(413);
    expect(f.requests).toHaveLength(0);
  });

  test("上游故障或回覆無效不洩漏資料，不儲存候選稿", async () => {
    let reply: () => Response = () => { throw new Error("upstream-secret"); };
    const f = await fixture(async () => reply());
    for (const [code, make] of [
      ["AI_UNAVAILABLE", reply],
      ["AI_UNAVAILABLE", () => new Response("upstream-secret", { status: 401 })],
      ["AI_TIMEOUT", () => new Response("upstream-secret", { status: 504 })],
      ["AI_INVALID_RESPONSE", () => new Response("invalid json")],
      ["AI_INVALID_RESPONSE", () => answer(" ")],
      ["AI_INVALID_RESPONSE", () => answer(candidate, "length")],
      ["AI_INVALID_RESPONSE", () => answer(candidate.replace("## 決議", "## 錯誤章節"))],
      ["AI_INVALID_RESPONSE", () => answer(candidate + template.sections[0].generationInstruction)],
      ["AI_INVALID_RESPONSE", () => answer(candidate + "x".repeat(200000))],
      ["AI_INVALID_RESPONSE", () => new Response("x".repeat(2 * 1024 * 1024 + 1))],
    ] as const) {
      reply = make;
      const result = await f.invoke("generate", f.generate);
      expect(result.status).toBe(503);
      expect(result.json.error.data.appCode).toBe(code);
      expect(JSON.stringify(result.json)).not.toContain("upstream-secret");
      expect(JSON.stringify(result.json)).not.toContain(config.apiKey);
    }
    expect(await f.exportSaved()).toBe(f.report.contentMarkdown);
  });

  test("逾時終止等待", async () => {
    const generator = new ExternalReportAdapter({ ...config, timeoutMs: 15 }, async (_, options) =>
      new Promise((_, reject) => options.signal?.addEventListener("abort", () => reject(options.signal?.reason))));
    await expect(generator.generate({
      title: "例會", templateSnapshot: template, contentMarkdown: "", transcriptText: "週五彩排", sourceRevision: 1,
    })).rejects.toThrow("逾時");
  });
});

test("結構化回覆由伺服器建立標題和章節，缺欄或空白時不提供候選稿", async () => {
  const cfg = reportAiConfig({ REPORT_AI_URL: config.url, REPORT_AI_MODEL: config.model, REPORT_AI_FORMAT: "json_schema" })!;
  expect(cfg.format).toBe("json_schema");
  let sections: Record<string, string> = { section2: "週五彩排", section1: "展示五分鐘" };
  const adapter = new ExternalReportAdapter(cfg, async (_, init) => {
    const body = JSON.parse(String(init.body));
    expect(body.response_format.json_schema.schema.required).toEqual(["section1", "section2"]);
    expect(body.messages[1].content).toContain("section2 請整理「待辦」。");
    return answer(JSON.stringify(sections));
  });
  const input = { title: "例會", transcriptText: "展示五分鐘，週五彩排", templateSnapshot: template, contentMarkdown: "", sourceRevision: 2 };
  const result = await adapter.generate(input);
  expect(result.candidateMarkdown).toBe("# 例會\n\n## 決議\n\n展示五分鐘\n\n## 待辦\n\n週五彩排");
  sections = { section1: "第一節" };
  await expect(adapter.generate(input)).rejects.toThrow("不完整");
  sections = { section1: "第一節", section2: " " };
  await expect(adapter.generate(input)).rejects.toThrow("不完整");
});
