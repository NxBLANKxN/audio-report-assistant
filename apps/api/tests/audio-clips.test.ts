import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "bun:sqlite";
import { openDatabase } from "../src/db/database";
import { createServices, type Services } from "../src/services";
import { createHttpHandler } from "../src/http";
import { AppError } from "../src/errors";
import { maxRecordingSeconds } from "../src/modules/audio/clips";
import { formatAudioTime } from "../../web/src/features/records/audio-time";

const root = fileURLToPath(new URL("../../../test-results", import.meta.url));
let directory: string, db: Database, services: Services, record: ReturnType<Services["records"]["get"]>;
const owner = "clip-owner", other = "clip-other";
const files = () => readdirSync(directory);
beforeEach(() => {
  directory = join(root, `clips-${crypto.randomUUID()}`); mkdirSync(directory, { recursive: true });
  db = openDatabase(":memory:");
  for (const id of [owner, other]) db.query("INSERT INTO users VALUES (?, ?, ?, ?)").run(id, id, "test-hash", "2026-11-02");
  services = createServices(db, { directory, maxBytes: 4, chunkBytes: 8 * 1024 * 1024, probe: async () => ({ mimeType: "audio/wav", durationSeconds: 10 }) });
  record = services.records.create(owner, "多段錄音");
});
afterEach(() => {
  db.close();
  if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error("Unsafe test cleanup");
  rmSync(directory, { recursive: true, force: true });
});
function begin(name = "一段錄音.wav") {
  const latest = services.records.get(owner, record.id);
  return services.audio.clips.begin(owner, record.id, latest.revision, { audioId: crypto.randomUUID(), name, origin: "microphone", mimeType: "audio/wav" });
}
async function complete(name?: string) {
  const clip = begin(name);
  await services.audio.clips.append(owner, record.id, clip.id, 0, new Blob(["one-"]));
  await services.audio.clips.append(owner, record.id, clip.id, 1, new Blob(["two"]));
  await services.audio.clips.finish(owner, record.id, clip.id, 2);
  return services.audio.clips.list(owner, record.id).find(item => item.id === clip.id)!;
}

test("同筆紀錄可有多段，組裝 bytes 順序正確，不覆蓋前段，停留第二步", async () => {
  const first = await complete("第一段.wav"), second = await complete("第二段.wav");
  const rows = services.audio.clips.list(owner, record.id);
  expect(rows).toHaveLength(2); expect(rows.every(row => row.status === "complete")).toBe(true);
  expect(services.records.list(owner)).toHaveLength(1);
  expect(services.records.get(owner, record.id).audioCount).toBe(2);
  expect(services.records.get(owner, record.id).currentStep).toBe(2);
  for (const id of [first.id, second.id]) expect(await (await services.audio.clips.read(owner, record.id, id)).file.text()).toBe("one-two");
  expect(files()).toHaveLength(2); expect(db.query("SELECT * FROM audio_chunks").all()).toHaveLength(0);
});

test("建立及上傳重試冪等，同編號不同 bytes 拒絕且不重複計數", async () => {
  const clip = begin();
  const again = services.audio.clips.begin(owner, record.id, record.revision, { audioId: clip.id, name: "忽略的重試名稱", origin: "microphone", mimeType: "audio/wav" });
  expect(again.id).toBe(clip.id); expect(services.audio.clips.list(owner, record.id)).toHaveLength(1);
  const blob = new Blob(["same"]);
  await services.audio.clips.append(owner, record.id, clip.id, 0, blob);
  await services.audio.clips.append(owner, record.id, clip.id, 0, blob);
  await expect(services.audio.clips.append(owner, record.id, clip.id, 0, new Blob(["different"]))).rejects.toMatchObject({ code: "CONFLICT" });
  const stored = services.audio.clips.list(owner, record.id)[0];
  expect(stored.chunkCount).toBe(1); expect(stored.byteSize).toBe(4); expect(files()).toHaveLength(1);
});

test("缺區塊、空區塊、超過單次傳輸限制或亂序不得完成", async () => {
  const clip = begin();
  await expect(services.audio.clips.append(owner, record.id, clip.id, 1, new Blob(["gap"]))).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(services.audio.clips.append(owner, record.id, clip.id, 0, new Blob())).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  await expect(services.audio.clips.append(owner, record.id, clip.id, 0, new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]))).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  await services.audio.clips.append(owner, record.id, clip.id, 0, new Blob(["prefix"]));
  await expect(services.audio.clips.finish(owner, record.id, clip.id, 2)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(services.audio.clips.list(owner, record.id)[0].status).toBe("uploading"); expect(files()).toHaveLength(1);
});

test("API 重啟後保留已收到區塊，可整理中斷錄音並新增下一段", async () => {
  const clip = begin();
  await services.audio.clips.append(owner, record.id, clip.id, 0, new Blob(["survived"]));
  services = createServices(db, { directory, probe: async () => ({ mimeType: "audio/wav", durationSeconds: 2 }) });
  await services.audio.cleanup();
  const recovered = services.audio.clips.list(owner, record.id)[0]; expect(recovered.chunkCount).toBe(1);
  await services.audio.clips.finish(owner, record.id, clip.id, 1);
  expect(await (await services.audio.clips.read(owner, record.id, clip.id)).file.text()).toBe("survived");
  await complete("中斷後新增.wav"); expect(services.audio.clips.list(owner, record.id)).toHaveLength(2);
});

test("24 小時邊界可完成，超出拒絕且保留區塊；時鐘不在 24 小時歸零", async () => {
  expect(formatAudioTime(86400)).toBe("24:00:00"); expect(formatAudioTime(86399)).toBe("23:59:59");
  for (const duration of [maxRecordingSeconds, maxRecordingSeconds + 1]) {
    const clip = begin(); await services.audio.clips.append(owner, record.id, clip.id, 0, new Blob(["bytes"]));
    const custom = createServices(db, { directory, probe: async () => ({ mimeType: "audio/wav", durationSeconds: duration }) });
    if (duration === maxRecordingSeconds) await custom.audio.clips.finish(owner, record.id, clip.id, 1);
    else {
      await expect(custom.audio.clips.finish(owner, record.id, clip.id, 1)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(custom.audio.clips.list(owner, record.id).find(item => item.id === clip.id)?.chunkCount).toBe(1);
    }
  }
});

test("分塊總量 104 MiB 可完成，不受舊整檔上傳限制", async () => {
  const clip = begin(), bytes = new Blob([new Uint8Array(8 * 1024 * 1024)]);
  for (let sequence = 0; sequence < 13; sequence++) await services.audio.clips.append(owner, record.id, clip.id, sequence, bytes);
  await services.audio.clips.finish(owner, record.id, clip.id, 13);
  const { file } = await services.audio.clips.read(owner, record.id, clip.id);
  expect(file.size).toBe(104 * 1024 * 1024);
  expect(services.audio.clips.list(owner, record.id)[0].byteSize).toBe(file.size);
  expect(files()).toHaveLength(1);
}, 30_000);

test("刪除單段只刪該檔案及區塊，其他音段保留", async () => {
  const first = await complete(), second = await complete();
  await services.audio.clips.remove(owner, record.id, first.id, first.revision);
  expect(services.audio.clips.list(owner, record.id).map(row => row.id)).toEqual([second.id]); expect(files()).toHaveLength(1);
  const pending = begin(); await services.audio.clips.append(owner, record.id, pending.id, 0, new Blob(["part"]));
  const latest = services.audio.clips.list(owner, record.id).find(item => item.id === pending.id)!;
  await services.audio.clips.remove(owner, record.id, pending.id, latest.revision);
  expect(files()).toHaveLength(1);
  await expect(services.audio.clips.remove(owner, record.id, second.id, second.revision - 1)).rejects.toMatchObject({ code: "CONFLICT" });
});

test("音段新增及刪除讓逐字稿待確認但保留文字，解除報告並保留正文", async () => {
  const first = await complete();
  let latest = services.records.get(owner, record.id);
  latest = services.records.saveTranscript(owner, record.id, latest.revision, "保留原逐字稿", true);
  const template = services.templates.create(owner, { name: "範本", description: "", sections: [{ key: "notes", heading: "筆記", defaultContentMarkdown: "原報告內容", generationInstruction: "" }] });
  const report = services.reports.create(owner, "報告", template, { id: record.id, revision: latest.revision });
  await complete("補充錄音.wav");
  latest = services.records.get(owner, record.id);
  expect(latest.transcriptText).toBe("保留原逐字稿"); expect(latest.transcriptConfirmed).toBe(false); expect(latest.currentStep).toBe(2);
  expect(services.reports.get(owner, report.id).recordId).toBeNull(); expect(services.reports.get(owner, report.id).contentMarkdown).toContain("原報告內容");
  await services.audio.clips.remove(owner, record.id, first.id, first.revision);
  expect(services.records.get(owner, record.id).transcriptText).toBe("保留原逐字稿");
});

test("完成重試不再改版本，完成後拒絕追加，取消不暴露他人音段", async () => {
  const clip = await complete(), revision = services.records.get(owner, record.id).revision;
  await services.audio.clips.finish(owner, record.id, clip.id, 2);
  expect(services.records.get(owner, record.id).revision).toBe(revision);
  await expect(services.audio.clips.append(owner, record.id, clip.id, 2, new Blob(["late"]))).rejects.toMatchObject({ code: "CONFLICT" });
  expect(() => services.audio.clips.list(other, record.id)).toThrow("找不到轉錄紀錄");
  await expect(services.audio.clips.read(other, record.id, clip.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(services.audio.clips.remove(other, record.id, clip.id, clip.revision)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("探測失敗及完成交易失敗保留原音段及可重試區塊，不留組裝半成品", async () => {
  const first = await complete(), pending = begin();
  await services.audio.clips.append(owner, record.id, pending.id, 0, new Blob(["new"]));
  const bad = createServices(db, { directory, probe: async () => { throw new AppError("BAD_REQUEST", "invalid"); } });
  await expect(bad.audio.clips.finish(owner, record.id, pending.id, 1)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  db.exec("CREATE TRIGGER fail_clip BEFORE UPDATE ON transcription_records BEGIN SELECT RAISE(ABORT, 'injected'); END;");
  await expect(services.audio.clips.finish(owner, record.id, pending.id, 1)).rejects.toThrow("injected");
  expect(services.audio.clips.list(owner, record.id).find(item => item.id === pending.id)?.chunkCount).toBe(1);
  expect(files()).toHaveLength(2); expect((await services.audio.clips.read(owner, record.id, first.id)).file.size).toBe(7);
});

test("覆蓋移轉多音段與未完成區塊，刪除紀錄清除全部檔案", async () => {
  await complete(); await complete(); const pending = begin(); await services.audio.clips.append(owner, record.id, pending.id, 0, new Blob(["pending"]));
  const target = services.records.create(owner, "目標"); const source = services.records.get(owner, record.id);
  const merged = services.records.update(owner, source.id, source.revision, target.title, { action: "overwrite", targetId: target.id, targetRevision: target.revision });
  expect(services.audio.clips.list(owner, merged.id)).toHaveLength(3);
  services.records.delete(owner, merged.id, merged.revision); await services.audio.cleanup(); expect(files()).toHaveLength(0);
});

test("真實 HTTP 分塊、權限、Origin、Range 及 tRPC 清單可運作", async () => {
  const handle = createHttpHandler({ services, webOrigin: "http://localhost:5173", secureCookie: false });
  const cookie = `assistant_session=${services.auth.createSession(owner)}`, otherCookie = `assistant_session=${services.auth.createSession(other)}`;
  const clip = begin();
  const chunk = (session = cookie, origin = "http://localhost:5173") => handle(new Request(`http://localhost/api/records/${record.id}/audio/${clip.id}/chunks/0`, { method: "POST", body: "abc", headers: { cookie: session, origin } }));
  expect((await chunk("")).status).toBe(401); expect((await chunk(otherCookie)).status).toBe(404); expect((await chunk(cookie, "http://evil.test")).status).toBe(403);
  expect((await chunk()).status).toBe(200); expect((await chunk()).status).toBe(200);
  await services.audio.clips.finish(owner, record.id, clip.id, 1);
  const response = await handle(new Request(`http://localhost/api/records/${record.id}/audio/${clip.id}`, { headers: { cookie, range: "bytes=0-1" } }));
  expect(response.status).toBe(206); expect(await response.text()).toBe("ab");
  const list = await handle(new Request(`http://localhost/trpc/audio.list?input=${encodeURIComponent(JSON.stringify({ id: record.id }))}`, { headers: { cookie } }));
  expect(list.status).toBe(200); expect((await list.json()).result.data).toHaveLength(1);
});

test("未完成音段不能跳過來源步驟確認逐字稿或建立報告", async () => {
  record = services.records.chooseManual(owner, record.id, record.revision);
  record = services.records.saveTranscript(owner, record.id, record.revision, "既有文字", true);
  const template = services.templates.create(owner, { name: "範本", description: "", sections: [{ key: "notes", heading: "筆記", defaultContentMarkdown: "", generationInstruction: "" }] });
  const clip = begin();
  expect(services.records.get(owner, record.id).pendingAudioCount).toBe(1);
  expect(() => services.records.chooseManual(owner, record.id, record.revision)).toThrow("未完成錄音");
  expect(() => services.records.saveTranscript(owner, record.id, record.revision, "新文", true)).toThrow("未完成錄音");
  expect(() => services.records.setStep(owner, record.id, record.revision, 4)).toThrow("未完成錄音");
  expect(() => services.reports.create(owner, "報告", template, { id: record.id, revision: record.revision })).toThrow("未完成錄音");
  await services.audio.clips.remove(owner, record.id, clip.id, clip.revision);
  expect(services.records.get(owner, record.id).pendingAudioCount).toBe(0);
  expect(services.records.get(owner, record.id).transcriptText).toBe("既有文字");
});
