import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { openDatabase } from "../src/db/database";
import { createServices, type Services } from "../src/services";
import { createHttpHandler } from "../src/http";
import { createTRPCClient, httpLink, TRPCClientError } from "@trpc/client";
import type { AppRouter } from "../src/router";

const origin = "http://localhost:5173";
const password = "A-long-test-password-2026";
let db: Database;
let services: Services;
let handle: ReturnType<typeof createHttpHandler>;
let ipSequence = 0;

beforeEach(() => {
  db = openDatabase(":memory:");
  services = createServices(db);
  handle = createHttpHandler({ services, webOrigin: origin, secureCookie: false });
});
afterEach(() => db.close());

async function rpc(path: string, input?: unknown, cookie?: string, method = "POST", requestOrigin: string | null = origin) {
  const headers = new Headers({ "content-type": "application/json" });
  if (cookie) headers.set("cookie", cookie);
  if (requestOrigin) headers.set("origin", requestOrigin);
  const query = input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const request = new Request(`http://localhost:3000/trpc/${path}${method === "GET" ? query : ""}`, {
    method, headers, body: method === "POST" ? JSON.stringify(input ?? null) : undefined,
  });
  const response = await handle(request, `test-${ipSequence++}`);
  return { response, json: await response.json() };
}
async function register(username: string) {
  const result = await rpc("auth.register", { username, password });
  expect(result.response.status).toBe(200);
  return { user: result.json.result.data as { id: string; username: string }, cookie: result.response.headers.get("set-cookie")!.split(";")[0] };
}
const templateInput = {
  name: "會議範本", description: "測試用",
  sections: [
    { key: "summary", heading: "摘要", defaultContentMarkdown: "", generationInstruction: "不要將此生成指示匯出" },
    { key: "notes", heading: "重點", defaultContentMarkdown: "請在此填寫", generationInstruction: "依照逐字稿整理" },
  ],
};

async function linkedRecord(cookie: string) {
  let record = (await rpc("records.create", { title: "原紀錄" }, cookie)).json.result.data;
  record = (await rpc("records.chooseManual", { id: record.id, revision: record.revision }, cookie)).json.result.data;
  record = (await rpc("records.saveTranscript", { id: record.id, revision: record.revision, text: "保留的逐字稿", confirm: true }, cookie)).json.result.data;
  const template = (await rpc("templates.create", templateInput, cookie)).json.result.data;
  return (await rpc("records.createReport", { id: record.id, revision: record.revision, templateId: template.id }, cookie)).json.result.data;
}

describe("帳號、範本與手動報告整合", () => {
  test("真正 tRPC client 收到同名候選，可取消不寫入、另存或確認覆蓋", async () => {
    const { cookie } = await register("alice");
    const client = createTRPCClient<AppRouter>({ links: [httpLink({
      url: "http://localhost:3000/trpc",
      fetch: (url, options) => {
        const headers = new Headers(options?.headers);
        headers.set("origin", origin); headers.set("cookie", cookie);
        return handle(new Request(url, { ...options, headers }));
      },
    })] });
    const first = await client.records.create.mutate({ title: "會議" });
    try {
      await client.records.create.mutate({ title: "會議" });
      throw new Error("Expected collision");
    } catch (error) {
      expect(error).toBeInstanceOf(TRPCClientError);
      const data = (error as TRPCClientError<AppRouter>).data;
      expect(data?.appCode).toBe("NAME_CONFLICT");
      expect(data?.nameConflict?.candidates[0].id).toBe(first.id);
      expect(data?.nameConflict?.suggestedTitle).toBe("會議 (1)");
    }
    expect((await client.records.list.query()).length).toBe(1);
    const numbered = await client.records.create.mutate({ title: "會議", collision: { action: "number" } });
    expect(numbered.title).toBe("會議 (1)");
    const overwritten = await client.records.update.mutate({
      id: numbered.id, revision: numbered.revision, title: first.title,
      collision: { action: "overwrite", targetId: first.id, targetRevision: first.revision },
    });
    expect(overwritten.id).toBe(first.id);
    expect((await client.records.list.query()).length).toBe(1);
  });

  test("紀錄建立報告接口接受同名處理，覆蓋後舊紀錄回第四步", async () => {
    const { cookie } = await register("alice");
    const old = await linkedRecord(cookie);
    let incoming = (await rpc("records.create", { title: "新紀錄" }, cookie)).json.result.data;
    incoming = (await rpc("records.chooseManual", { id: incoming.id, revision: incoming.revision }, cookie)).json.result.data;
    incoming = (await rpc("records.saveTranscript", { id: incoming.id, revision: incoming.revision, text: "", confirm: true }, cookie)).json.result.data;
    const renamedReport = (await rpc("reports.update", { id: old.report.id, revision: old.report.revision, title: incoming.title, contentMarkdown: "舊報告正文" }, cookie)).json.result.data;
    const collision = await rpc("records.createReport", { id: incoming.id, revision: incoming.revision, templateId: old.report.templateId }, cookie);
    expect(collision.response.status).toBe(409);
    expect(collision.json.error.data.nameConflict.kind).toBe("report");
    const result = await rpc("records.createReport", {
      id: incoming.id, revision: incoming.revision, templateId: old.report.templateId,
      collision: { action: "overwrite", targetId: renamedReport.id, targetRevision: renamedReport.revision },
    }, cookie);
    expect(result.response.status).toBe(200);
    expect(result.json.result.data.record.reportId).toBe(renamedReport.id);
    expect(result.json.result.data.record.currentStep).toBe(5);
    expect((await rpc("records.get", { id: old.record.id }, cookie, "GET")).json.result.data.currentStep).toBe(4);
  });

  test("編輯紀錄名稱只更新紀錄，不改寫逐字稿、進度或報告", async () => {
    const { cookie } = await register("alice");
    const { record, report } = await linkedRecord(cookie);
    const response = await rpc("records.update", { id: record.id, revision: record.revision, title: "  新名稱  " }, cookie);
    expect(response.response.status).toBe(200);
    expect(response.json.result.data.title).toBe("新名稱");
    expect(response.json.result.data.revision).toBe(record.revision + 1);
    expect(response.json.result.data.currentStep).toBe(record.currentStep);
    expect(response.json.result.data.transcriptText).toBe(record.transcriptText);
    const savedReport = (await rpc("reports.get", { id: report.id }, cookie, "GET")).json.result.data;
    expect(savedReport.title).toBe(report.title);
    expect(savedReport.contentMarkdown).toBe(report.contentMarkdown);
    expect((await rpc("records.update", { id: record.id, revision: record.revision + 1, title: " " }, cookie)).response.status).toBe(400);
    expect((await rpc("records.list", undefined, cookie, "GET")).json.result.data[0].title).toBe("新名稱");
  });

  test("刪除紀錄保留報告正文與範本，解除關聯且沒有外鍵錯誤", async () => {
    const { cookie } = await register("alice");
    const { record, report } = await linkedRecord(cookie);
    const response = await rpc("records.delete", { id: record.id, revision: record.revision }, cookie);
    expect(response.response.status).toBe(200);
    expect(response.json.result.data.reportId).toBe(report.id);
    expect((await rpc("records.get", { id: record.id }, cookie, "GET")).response.status).toBe(404);
    expect((await rpc("records.list", undefined, cookie, "GET")).json.result.data).toEqual([]);
    const savedReport = (await rpc("reports.get", { id: report.id }, cookie, "GET")).json.result.data;
    expect(savedReport.recordId).toBeNull();
    expect(savedReport.contentMarkdown).toBe(report.contentMarkdown);
    expect(savedReport.revision).toBe(report.revision + 1);
    expect((await rpc("templates.get", { id: report.templateId }, cookie, "GET")).response.status).toBe(200);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    expect((await rpc("records.delete", { id: record.id, revision: record.revision }, cookie)).response.status).toBe(404);
  });

  test("無報告的紀錄也可刪除", async () => {
    const { cookie } = await register("alice");
    const record = (await rpc("records.create", { title: "空紀錄" }, cookie)).json.result.data;
    const response = await rpc("records.delete", { id: record.id, revision: record.revision }, cookie);
    expect(response.response.status).toBe(200);
    expect(response.json.result.data.reportId).toBeNull();
    expect((await rpc("records.list", undefined, cookie, "GET")).json.result.data).toEqual([]);
  });

  test("紀錄編輯及刪除驗證所有權和版本，拒絕時不解除報告關聯", async () => {
    const alice = await register("alice");
    const bob = await register("bob");
    const { record, report } = await linkedRecord(alice.cookie);
    expect((await rpc("records.update", { id: record.id, revision: record.revision, title: "竄改" }, bob.cookie)).response.status).toBe(404);
    expect((await rpc("records.delete", { id: record.id, revision: record.revision }, bob.cookie)).response.status).toBe(404);
    await rpc("records.update", { id: record.id, revision: record.revision, title: "新的版本" }, alice.cookie);
    expect((await rpc("records.update", { id: record.id, revision: record.revision, title: "舊版本" }, alice.cookie)).response.status).toBe(409);
    expect((await rpc("records.delete", { id: record.id, revision: record.revision }, alice.cookie)).response.status).toBe(409);
    expect((await rpc("reports.get", { id: report.id }, alice.cookie, "GET")).json.result.data.recordId).toBe(record.id);
    expect((await rpc("records.get", { id: record.id }, alice.cookie, "GET")).json.result.data.title).toBe("新的版本");
    expect((await rpc("records.delete", { id: record.id, revision: record.revision })).response.status).toBe(401);
  });

  test("刪除報告將紀錄永久存回第四步，回傳新進度且可重新建立", async () => {
    const { cookie } = await register("alice");
    const { record, report } = await linkedRecord(cookie);
    const exporting = (await rpc("records.setStep", { id: record.id, revision: record.revision, step: 6 }, cookie)).json.result.data;
    const response = await rpc("reports.delete", { id: report.id, revision: report.revision }, cookie);
    const reset = response.json.result.data.record;
    expect(response.response.status).toBe(200);
    expect(reset.currentStep).toBe(4);
    expect(reset.reportId).toBeNull();
    expect(reset.transcriptText).toBe("保留的逐字稿");
    expect(reset.revision).toBe(exporting.revision + 1);
    const stored = db.query<{ current_step: number; revision: number }, [string]>("SELECT current_step, revision FROM transcription_records WHERE id = ?").get(record.id)!;
    expect(stored.current_step).toBe(4);
    expect(stored.revision).toBe(reset.revision);
    expect((await rpc("records.list", undefined, cookie, "GET")).json.result.data[0].currentStep).toBe(4);
    expect((await rpc("records.get", { id: record.id }, cookie, "GET")).json.result.data.currentStep).toBe(4);
    expect((await rpc("records.createReport", { id: record.id, revision: reset.revision, templateId: report.templateId }, cookie)).response.status).toBe(200);
  });

  test("報告刪除失敗時不退回步驟，成功時不擅自確認逐字稿草稿", async () => {
    const { cookie } = await register("alice");
    const { record, report } = await linkedRecord(cookie);
    const edited = (await rpc("reports.update", { id: report.id, revision: report.revision, title: report.title, contentMarkdown: "新正文" }, cookie)).json.result.data;
    expect((await rpc("reports.delete", { id: report.id, revision: report.revision }, cookie)).response.status).toBe(409);
    expect((await rpc("records.get", { id: record.id }, cookie, "GET")).json.result.data.currentStep).toBe(5);
    const draft = (await rpc("records.saveTranscript", { id: record.id, revision: record.revision, text: "尚未確認的新草稿", confirm: false }, cookie)).json.result.data;
    expect(draft.transcriptConfirmed).toBe(false);
    const result = (await rpc("reports.delete", { id: report.id, revision: edited.revision }, cookie)).json.result.data.record;
    expect(result.currentStep).toBe(4);
    expect(result.transcriptConfirmed).toBe(false);
    expect(result.transcriptText).toBe("尚未確認的新草稿");
    expect((await rpc("records.createReport", { id: result.id, revision: result.revision, templateId: report.templateId }, cookie)).response.status).toBe(400);
  });

  test("紀錄可保存進度、手動逐字稿，且不能跳過未完成步驟", async () => {
    const { cookie } = await register("alice");
    let record = (await rpc("records.create", { title: "課堂筆記" }, cookie)).json.result.data;
    expect(record.currentStep).toBe(2);
    expect(record.sourceType).toBe("pending");
    expect((await rpc("records.setStep", { id: record.id, revision: 1, step: 6 }, cookie)).response.status).toBe(400);
    record = (await rpc("records.chooseManual", { id: record.id, revision: 1 }, cookie)).json.result.data;
    expect(record.currentStep).toBe(3);
    record = (await rpc("records.saveTranscript", { id: record.id, revision: record.revision, text: "老師：今天討論需求分析。", confirm: false }, cookie)).json.result.data;
    expect(record.transcriptConfirmed).toBe(false);
    expect(record.currentStep).toBe(3);
    const reopened = (await rpc("records.get", { id: record.id }, cookie, "GET")).json.result.data;
    expect(reopened.transcriptText).toBe("老師：今天討論需求分析。");
    record = (await rpc("records.saveTranscript", { id: record.id, revision: record.revision, text: reopened.transcriptText, confirm: true }, cookie)).json.result.data;
    expect(record.currentStep).toBe(4);
    expect(record.transcriptConfirmed).toBe(true);
    const list = (await rpc("records.list", undefined, cookie, "GET")).json.result.data;
    expect(list[0].id).toBe(record.id);
    expect(list[0].transcriptText).toBeUndefined();
  });

  test("紀錄到報告與匯出的關聯完整，重複建立不會產生第二份報告", async () => {
    const { cookie } = await register("alice");
    let record = (await rpc("records.create", { title: "訪談" }, cookie)).json.result.data;
    const template = (await rpc("templates.create", templateInput, cookie)).json.result.data;
    expect((await rpc("records.createReport", { id: record.id, revision: record.revision, templateId: template.id }, cookie)).response.status).toBe(400);
    record = (await rpc("records.chooseManual", { id: record.id, revision: record.revision }, cookie)).json.result.data;
    record = (await rpc("records.saveTranscript", { id: record.id, revision: record.revision, text: "訪談內容", confirm: true }, cookie)).json.result.data;
    const created = (await rpc("records.createReport", { id: record.id, revision: record.revision, templateId: template.id }, cookie)).json.result.data;
    expect(created.report.recordId).toBe(record.id);
    expect(created.record.reportId).toBe(created.report.id);
    expect(created.record.currentStep).toBe(5);
    expect(created.report.contentMarkdown).not.toContain("訪談內容");
    record = created.record;
    expect((await rpc("records.createReport", { id: record.id, revision: record.revision, templateId: template.id }, cookie)).response.status).toBe(409);
    expect(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM reports").get()!.count).toBe(1);
    record = (await rpc("records.setStep", { id: record.id, revision: record.revision, step: 6 }, cookie)).json.result.data;
    expect((await rpc("records.get", { id: record.id }, cookie, "GET")).json.result.data.currentStep).toBe(6);
    const download = await handle(new Request(`http://localhost:3000/api/reports/${record.reportId}/export`, { headers: { cookie } }));
    expect(download.status).toBe(200);
    expect(await download.text()).toContain("# 訪談");
  });

  test("紀錄查詢、修改及建立報告均限制本人", async () => {
    const alice = await register("alice");
    const bob = await register("bob");
    const record = (await rpc("records.create", { title: "私人紀錄" }, alice.cookie)).json.result.data;
    const template = (await rpc("templates.create", templateInput, bob.cookie)).json.result.data;
    expect((await rpc("records.list", undefined, bob.cookie, "GET")).json.result.data).toEqual([]);
    for (const [path, input, method] of [
      ["records.get", { id: record.id }, "GET"],
      ["records.chooseManual", { id: record.id, revision: 1 }, "POST"],
      ["records.saveTranscript", { id: record.id, revision: 1, text: "竄改", confirm: true }, "POST"],
      ["records.setStep", { id: record.id, revision: 1, step: 2 }, "POST"],
      ["records.createReport", { id: record.id, revision: 1, templateId: template.id }, "POST"],
    ] as const) expect((await rpc(path, input, bob.cookie, method)).response.status).toBe(404);
    let own = (await rpc("records.chooseManual", { id: record.id, revision: 1 }, alice.cookie)).json.result.data;
    own = (await rpc("records.saveTranscript", { id: record.id, revision: own.revision, text: "", confirm: true }, alice.cookie)).json.result.data;
    expect((await rpc("records.createReport", { id: record.id, revision: own.revision, templateId: template.id }, alice.cookie)).response.status).toBe(404);
    expect((await rpc("records.list", undefined, undefined, "GET")).response.status).toBe(401);
  });

  test("紀錄 revision 衝突不覆寫，刪除報告後可回到範本步驟重建", async () => {
    const { cookie } = await register("alice");
    let record = (await rpc("records.create", { title: "會議" }, cookie)).json.result.data;
    record = (await rpc("records.chooseManual", { id: record.id, revision: 1 }, cookie)).json.result.data;
    expect((await rpc("records.saveTranscript", { id: record.id, revision: 1, text: "舊版本", confirm: true }, cookie)).response.status).toBe(409);
    record = (await rpc("records.saveTranscript", { id: record.id, revision: record.revision, text: "", confirm: true }, cookie)).json.result.data;
    const template = (await rpc("templates.create", templateInput, cookie)).json.result.data;
    const result = (await rpc("records.createReport", { id: record.id, revision: record.revision, templateId: template.id }, cookie)).json.result.data;
    record = (await rpc("records.setStep", { id: record.id, revision: result.record.revision, step: 6 }, cookie)).json.result.data;
    await rpc("reports.delete", { id: result.report.id, revision: result.report.revision }, cookie);
    const reopened = (await rpc("records.get", { id: record.id }, cookie, "GET")).json.result.data;
    expect(reopened.currentStep).toBe(4);
    expect(reopened.reportId).toBeNull();
    const rebuilt = await rpc("records.createReport", { id: record.id, revision: reopened.revision, templateId: template.id }, cookie);
    expect(rebuilt.response.status).toBe(200);
  });

  test("真正 tRPC client 可解析來源拒絕，且未執行註冊", async () => {
    const client = createTRPCClient<AppRouter>({ links: [httpLink({
      url: "http://localhost:3000/trpc",
      fetch: (url, options) => {
        const headers = new Headers(options?.headers);
        headers.set("origin", "http://127.0.0.1:5173");
        return handle(new Request(url, { ...options, headers }));
      },
    })] });
    try {
      await client.auth.register.mutate({ username: "alice", password });
      throw new Error("Expected origin rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(TRPCClientError);
      const clientError = error as TRPCClientError<AppRouter>;
      expect(clientError.data?.code).toBe("FORBIDDEN");
      expect(clientError.data?.httpStatus).toBe(403);
      expect(clientError.message).toContain(origin);
      expect(clientError.message).not.toContain("Unable to transform");
    }
    expect(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM users").get()!.count).toBe(0);
  });

  test("真正 tRPC client 可註冊、帶 Session 查詢及登出", async () => {
    let cookie = "";
    const client = createTRPCClient<AppRouter>({ links: [httpLink({
      url: "http://localhost:3000/trpc",
      fetch: async (url, options) => {
        const headers = new Headers(options?.headers);
        if (cookie) headers.set("cookie", cookie);
        headers.set("origin", origin);
        const response = await handle(new Request(url, { ...options, headers }));
        const session = response.headers.get("set-cookie");
        if (session) cookie = session.split(";")[0];
        return response;
      },
    })] });
    const user = await client.auth.register.mutate({ username: "alice", password });
    expect(user.username).toBe("alice");
    expect((await client.auth.me.query())?.id).toBe(user.id);
    await client.auth.logout.mutate();
    expect(await client.auth.me.query()).toBeNull();
  });

  test("tRPC 路徑的 HTTP 方法拒絕也使用可解析的錯誤格式", async () => {
    const response = await handle(new Request("http://localhost:3000/trpc/auth.me", { method: "PUT", headers: { origin } }));
    expect(response.status).toBe(405);
    const json = await response.json();
    expect(typeof json.error.code).toBe("number");
    expect(json.error.data.code).toBe("METHOD_NOT_SUPPORTED");
  });

  test("註冊使用雜湊密碼及 HttpOnly Session，登出後失效", async () => {
    const registered = await rpc("auth.register", { username: "Alice", password });
    expect(registered.response.status).toBe(200);
    const cookie = registered.response.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(registered.json.result.data.username).toBe("alice");
    const row = db.query<{ password_hash: string }, []>("SELECT password_hash FROM users").get()!;
    expect(row.password_hash).not.toBe(password);
    const token = cookie.split(";")[0];
    expect((await rpc("auth.me", undefined, token, "GET")).json.result.data.username).toBe("alice");
    await rpc("auth.logout", undefined, token);
    expect((await rpc("auth.me", undefined, token, "GET")).json.result.data).toBeNull();
  });

  test("登入失敗訊息一致，正確登入可建立新 Session", async () => {
    await register("alice");
    const wrong = await rpc("auth.login", { username: "alice", password: "Wrong-password-1234" });
    const unknown = await rpc("auth.login", { username: "unknown", password });
    expect(wrong.response.status).toBe(401);
    expect(unknown.response.status).toBe(401);
    expect(wrong.json.error.message).toBe(unknown.json.error.message);
    expect((await rpc("auth.login", { username: "alice", password })).response.status).toBe(200);
    expect((await rpc("auth.register", { username: "ALICE", password })).response.status).toBe(409);
  });

  test("拒絕未登入與跨來源的操作，並驗證欄位", async () => {
    expect((await rpc("templates.list", undefined, undefined, "GET")).response.status).toBe(401);
    expect((await rpc("auth.register", { username: "alice", password }, undefined, "POST", "https://other.example")).response.status).toBe(403);
    expect((await rpc("auth.register", { username: "alice", password }, undefined, "POST", null)).response.status).toBe(403);
    expect((await rpc("auth.register", { username: "a", password: "short" })).response.status).toBe(400);
  });

  test("範本與報告的讀寫、下載及 AI 操作均隔離使用者", async () => {
    const alice = await register("alice");
    const bob = await register("bob");
    const template = (await rpc("templates.create", templateInput, alice.cookie)).json.result.data;
    const report = (await rpc("reports.create", { templateId: template.id, title: "私人報告" }, alice.cookie)).json.result.data;
    expect((await rpc("templates.list", undefined, bob.cookie, "GET")).json.result.data).toEqual([]);
    expect((await rpc("reports.list", undefined, bob.cookie, "GET")).json.result.data).toEqual([]);
    for (const [path, input, method] of [
      ["templates.get", { id: template.id }, "GET"],
      ["templates.update", { ...templateInput, id: template.id, revision: 1 }, "POST"],
      ["templates.delete", { id: template.id, revision: 1 }, "POST"],
      ["reports.create", { templateId: template.id, title: "偷用範本" }, "POST"],
      ["reports.get", { id: report.id }, "GET"],
      ["reports.update", { id: report.id, revision: 1, title: "竄改", contentMarkdown: "竄改" }, "POST"],
      ["reports.delete", { id: report.id, revision: 1 }, "POST"],
      ["reports.generate", { id: report.id, revision: 1 }, "POST"],
    ] as const) expect((await rpc(path, input, bob.cookie, method)).response.status).toBe(404);
    const response = await handle(new Request(`http://localhost:3000/api/reports/${report.id}/export`, { headers: { cookie: bob.cookie } }));
    expect(response.status).toBe(404);
    expect(services.reports.get(alice.user.id, report.id).title).toBe("私人報告");
  });

  test("報告保留範本快照，生成要求不進入正文，刪除範本不刪報告", async () => {
    const { cookie, user } = await register("alice");
    const template = (await rpc("templates.create", templateInput, cookie)).json.result.data;
    const report = (await rpc("reports.create", { templateId: template.id, title: "報告" }, cookie)).json.result.data;
    expect(report.contentMarkdown).toBe("# 報告\n\n## 摘要\n\n## 重點\n\n請在此填寫\n");
    expect(report.contentMarkdown).not.toContain(templateInput.sections[0].generationInstruction);
    await rpc("templates.update", { ...templateInput, name: "新名稱", id: template.id, revision: 1 }, cookie);
    expect(services.reports.get(user.id, report.id).templateSnapshot.name).toBe("會議範本");
    await rpc("templates.delete", { id: template.id, revision: 2 }, cookie);
    expect(services.reports.get(user.id, report.id).templateId).toBeNull();
    expect(services.reports.get(user.id, report.id).templateSnapshot.name).toBe("會議範本");
  });

  test("空白範本與手動正文均可匯出，含中文檔名", async () => {
    const { cookie } = await register("alice");
    const template = (await rpc("templates.create", { ...templateInput, sections: [templateInput.sections[0]] }, cookie)).json.result.data;
    const report = (await rpc("reports.create", { templateId: template.id, title: "訪談報告" }, cookie)).json.result.data;
    const download = () => handle(new Request(`http://localhost:3000/api/reports/${report.id}/export`, { headers: { cookie } }));
    expect(await (await download()).text()).toBe("# 訪談報告\n\n## 摘要\n");
    await rpc("reports.update", { id: report.id, revision: 1, title: "訪談報告", contentMarkdown: "# 使用者內容\n\n繁體中文 ✓" }, cookie);
    const response = await download();
    expect(response.headers.get("content-type")).toContain("text/markdown");
    expect(response.headers.get("content-disposition")).toContain("filename*=UTF-8''");
    expect(await response.text()).toBe("# 使用者內容\n\n繁體中文 ✓");
    await rpc("reports.delete", { id: report.id, revision: 2 }, cookie);
    expect((await download()).status).toBe(404);
  });

  test("過期 revision 不可覆蓋或刪除較新的資料", async () => {
    const { cookie } = await register("alice");
    const template = (await rpc("templates.create", templateInput, cookie)).json.result.data;
    await rpc("templates.update", { ...templateInput, id: template.id, revision: 1, name: "新版本" }, cookie);
    expect((await rpc("templates.delete", { id: template.id, revision: 1 }, cookie)).response.status).toBe(409);
    const report = (await rpc("reports.create", { templateId: template.id, title: "報告" }, cookie)).json.result.data;
    await rpc("reports.update", { id: report.id, revision: 1, title: "報告", contentMarkdown: "最新內容" }, cookie);
    expect((await rpc("reports.update", { id: report.id, revision: 1, title: "報告", contentMarkdown: "舊內容" }, cookie)).response.status).toBe(409);
    expect((await rpc("reports.delete", { id: report.id, revision: 1 }, cookie)).response.status).toBe(409);
    expect((await rpc("reports.get", { id: report.id }, cookie, "GET")).json.result.data.contentMarkdown).toBe("最新內容");
  });

  test("AI 未設定時回傳 503，原文與匯出保留", async () => {
    const { cookie } = await register("alice");
    const template = (await rpc("templates.create", templateInput, cookie)).json.result.data;
    const report = (await rpc("reports.create", { templateId: template.id, title: "報告" }, cookie)).json.result.data;
    const result = await rpc("reports.generate", { id: report.id, revision: 1 }, cookie);
    expect(result.response.status).toBe(503);
    expect(result.json.error.data.appCode).toBe("AI_NOT_CONFIGURED");
    expect(result.json.error.message).toContain("尚未設定 AI 服務");
    expect(result.json.error.data.stack).toBeUndefined();
    expect((await rpc("reports.get", { id: report.id }, cookie, "GET")).json.result.data.contentMarkdown).toBe(report.contentMarkdown);
  });

  test("同一來源的認證請求達上限後限制嘗試", async () => {
    for (let count = 0; count < 15; count++) {
      const request = new Request("http://localhost:3000/trpc/auth.login", {
        method: "POST", headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ username: "a", password: "short" }),
      });
      expect((await handle(request, "same-ip")).status).toBe(400);
    }
    const response = await handle(new Request("http://localhost:3000/trpc/auth.login", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ username: "a", password: "short" }),
    }), "same-ip");
    expect(response.status).toBe(429);
  });
});
