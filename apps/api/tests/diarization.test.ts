import { afterEach, describe, test, expect } from "bun:test";
import { resolve } from "node:path";
import { openDatabase } from "../src/db/database";
import { createHttpHandler } from "../src/http";
import { createServices } from "../src/services";
import { PythonSpeakerProvider } from "../src/modules/diarization/provider";
import type { SpeakerProvider } from "../src/modules/diarization/service";

const dbs: ReturnType<typeof openDatabase>[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function fixture(analyze: SpeakerProvider["analyze"] = async () => [0, 1, 0]) {
  const db = openDatabase(":memory:");
  dbs.push(db);
  const origin = "http://localhost:5173";
  const services = createServices(db, { directory: "/tmp/meeting-test" }, undefined, undefined, undefined,
    { ready: async () => true, analyze });
  const handle = createHttpHandler({ services, webOrigin: origin, secureCookie: false });
  const owner = crypto.randomUUID(), other = crypto.randomUUID();
  const insert = db.query("INSERT INTO users VALUES (?, ?, ?, ?)");
  insert.run(owner, "alice", "disabled", new Date().toISOString());
  insert.run(other, "bob", "disabled", new Date().toISOString());
  const login = (id: string) => "assistant_session=" + services.auth.createSession(id);
  const user = login(owner), stranger = login(other);
  let rec = services.records.create(owner, "例會");
  const id = rec.id;
  rec = services.records.chooseManual(owner, id, rec.revision);
  const add = db.query(`INSERT INTO record_audio
    (id, record_id, storage_key, original_name, origin, mime_type, byte_size, duration_seconds, created_at, status)
    VALUES(?, ?, ?, ?, 'upload', 'audio/wav', 128, 4, ?, 'complete')`);
  const files = [crypto.randomUUID(), crypto.randomUUID()];
  files.forEach((file, i) => add.run(file, id, file + ".audio", "聲音" + i, "2026-01-01T00:00:0" + i));
  const segments = [0, 0, 1].map((n, i) => ({
    audioId: files[n], audioName: "聲音" + n, startSeconds: i === 1 ? 2 : 0, endSeconds: i === 1 ? 4 : 2,
    speaker: i === 1 ? "主持人" : null, text: "發言內容" + i,
  }));
  rec = services.records.saveTranscript(owner, id, rec.revision, segments.map(s => s.text).join("\n"), false, segments);
  const invoke = async (extra = {}, cookie = user) => {
    const response = await handle(new Request("http://localhost:3000/trpc/speakers.analyze", {
      method: "POST", headers: { origin, cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id, revision: rec.revision, ...extra }),
    }));
    return { status: response.status, data: (await response.json()).result?.data };
  };
  return { db, services, rec, id, files, owner, user, stranger, invoke };
}

describe("講者辨識預覽", () => {
  test("時間區段按原始音檔分組，預覽不儲存，確認後保留講者並匯出", async () => {
    let request = "";
    const { services, owner, rec, invoke, files } = fixture(async (clips, count) => {
      request = JSON.stringify({ clips, count });
      return [0, 1, 0];
    });
    const { data, status } = await invoke({ numSpeakers: 2, path: "ignored", segments: [] });
    expect(status).toBe(200);
    expect(data).toEqual({ revision: rec.revision, labels: [0, 1, 0] });
    const input = JSON.parse(request);
    expect(input.count).toBe(2);
    expect(input.clips[0].path).toBe(resolve("/tmp/meeting-test", files[0] + ".audio"));
    expect(input.clips[0].segments).toEqual([{ startSeconds: 0, endSeconds: 2 }, { startSeconds: 2, endSeconds: 4 }]);
    expect(input.clips[1].segments).toHaveLength(1);
    expect(request).not.toContain("發言內容");
    expect(request).not.toContain("主持人");
    expect(services.records.get(owner, rec.id)).toEqual(rec);
    const labels = rec.transcriptSegments.map((s, i) => ({ ...s, speaker: s.speaker ?? "講者 " + String.fromCharCode(65 + data.labels[i]) }));
    const saved = services.records.saveTranscript(owner, rec.id, rec.revision, rec.transcriptText, true, labels);
    expect(saved.transcriptSegments.map(s => s.speaker)).toEqual(["講者 A", "主持人", "講者 A"]);
    const { exportTranscript } = await import("../src/modules/transcription/transcript");
    expect(exportTranscript(saved)).toContain("講者 A：發言內容0");
    expect((await invoke()).status).toBe(409);
  });
  test("拒絕無權限、過期版本、錯誤人數、超長音訊及無時間區段的要求", async () => {
    let calls = 0;
    const { invoke, db, services, owner, rec, stranger } = fixture(async () => { calls++; return []; });
    expect((await invoke({}, "")).status).toBe(401);
    expect((await invoke({}, stranger)).status).toBe(404);
    expect((await invoke({ revision: rec.revision - 1 })).status).toBe(409);
    expect((await invoke({ numSpeakers: 9 })).status).toBe(400);
    db.run("UPDATE record_audio SET duration_seconds = 2000");
    expect((await invoke()).status).toBe(400);
    const manual = services.records.saveTranscript(owner, rec.id, rec.revision, "純文字", true, []);
    expect((await invoke({ revision: manual.revision })).status).toBe(400);
    expect(calls).toBe(0);
  });
  test("分析期間拒絕重複工作，逐字稿變動使舊結果失效", async () => {
    let done!: (labels: number[]) => void;
    let started!: () => void;
    const ready = new Promise<void>(r => { started = r; });
    const { services, invoke, rec, owner } = fixture(() => new Promise(resolve => { done = resolve; started(); }));
    const first = invoke();
    await ready;
    expect((await invoke()).status).toBe(429);
    services.records.saveTranscript(owner, rec.id, rec.revision, "已手動更新", false, []);
    done([0, 1, 0]);
    expect((await first).status).toBe(409);
    expect(services.records.get(owner, rec.id).transcriptText).toBe("已手動更新");
  });
  test("無效、靜音或不完整的結果不改動原稿，失敗後可以重試", async () => {
    const cases = [[0, 1], [-1, 1, 0], [null, null, null], [null, 0, 0]];
    const { services, invoke, rec, owner } = fixture(async () => cases.shift());
    for (const expected of [503, 503, 400, 200]) expect((await invoke()).status).toBe(expected);
    expect(services.records.get(owner, rec.id)).toEqual(rec);
  });
  test("未安裝模型時提供可讀提示，保留手動標記", async () => {
    const provider = new PythonSpeakerProvider({ pythonPath: "no-python", workerPath: "none", modelDir: "none", timeoutMs: 5 });
    expect(await provider.ready()).toBe(false);
    await expect(provider.analyze([], 0)).rejects.toThrow("安裝講者分析");
  });
});
