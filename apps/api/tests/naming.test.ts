import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { openDatabase } from "../src/db/database";
import { RecordService } from "../src/modules/records/service";
import { ReportService } from "../src/modules/reports/service";
import { TemplateService } from "../src/modules/templates/service";
import { NameConflictError, type CollisionResolution } from "../src/naming";
import { formatDateTime } from "../../web/src/lib/date-time";

let db: Database;
let records: RecordService;
let reports: ReportService;
let templates: TemplateService;
beforeEach(() => {
  db = openDatabase(":memory:");
  for (const id of ["alice", "bob"]) db.query("INSERT INTO users VALUES (?, ?, ?, ?)").run(id, id, "test-only", new Date().toISOString());
  records = new RecordService(db); reports = new ReportService(db); templates = new TemplateService(db);
});
afterEach(() => db.close());

const templateInput = { name: "範本", description: "", sections: [{ key: "summary", heading: "摘要", defaultContentMarkdown: "", generationInstruction: "不匯出" }] };
function linked(title: string, reportTitle = title) {
  let record = records.create("alice", title);
  record = records.chooseManual("alice", record.id, record.revision);
  record = records.saveTranscript("alice", record.id, record.revision, `逐字稿：${title}`, true);
  const template = templates.create("alice", templateInput);
  const report = reports.create("alice", reportTitle, template, { id: record.id, revision: record.revision });
  return { record: records.get("alice", record.id), report, template };
}
const overwrite = (target: { id: string; revision: number }): CollisionResolution => ({ action: "overwrite", targetId: target.id, targetRevision: target.revision });

test("台北時間固定顯示年月日與 24 小時制時分秒", () => {
  expect(formatDateTime("2026-11-02T06:35:08.123Z")).toBe("2026/11/02 14:35:08");
  expect(formatDateTime("2026-11-01T16:00:00.000Z")).toBe("2026/11/02 00:00:00");
  expect(formatDateTime("invalid")).toBe("—");
  const record = records.create("alice", "含秒的時間");
  expect(record.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect(record.updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
});

test("同名先回報衝突，未選擇處理方式前不寫入資料", () => {
  const original = linked("會議");
  try {
    records.create("alice", "會議");
    throw new Error("Expected name conflict");
  } catch (error) {
    expect(error).toBeInstanceOf(NameConflictError);
    const conflict = (error as NameConflictError).conflict;
    expect(conflict.kind).toBe("record");
    expect(conflict.suggestedTitle).toBe("會議 (1)");
    expect(conflict.candidates[0].id).toBe(original.record.id);
  }
  expect(records.list("alice")).toHaveLength(1);
  expect(records.get("alice", original.record.id).transcriptText).toBe(original.record.transcriptText);
  expect(reports.get("alice", original.report.id).recordId).toBe(original.record.id);
});

test("編號避開現有名稱、避免巢狀編號並保留長度限制", () => {
  records.create("alice", "會議");
  records.create("alice", "會議 (1)");
  expect(records.create("alice", "會議", { action: "number" }).title).toBe("會議 (2)");
  expect(records.create("alice", "會議 (1)", { action: "number" }).title).toBe("會議 (3)");
  const longTitle = "長".repeat(200);
  records.create("alice", longTitle);
  const numbered = records.create("alice", longTitle, { action: "number" });
  expect(numbered.title.length).toBe(200);
  expect(numbered.title.endsWith(" (1)")).toBe(true);
});

test("同名檢查依使用者與類型隔離，同筆再次儲存不改名", () => {
  const original = linked("共用名稱");
  expect(records.create("bob", "共用名稱").title).toBe("共用名稱");
  const saved = records.update("alice", original.record.id, original.record.revision, "共用名稱");
  expect(saved.id).toBe(original.record.id);
  expect(saved.title).toBe("共用名稱");
  const report = reports.update("alice", original.report.id, original.report.revision, "共用名稱", "更新正文");
  expect(report.id).toBe(original.report.id);
  expect(report.title).toBe("共用名稱");
});

test("長名稱加上兩位數編號時不截斷 emoji", () => {
  const title = "😀".repeat(100);
  records.create("alice", title);
  let numbered = records.create("alice", title, { action: "number" });
  for (let index = 2; index <= 10; index++) numbered = records.create("alice", title, { action: "number" });
  expect(numbered.title.endsWith(" (10)")).toBe(true);
  expect(numbered.title.length).toBeLessThanOrEqual(200);
  expect(Array.from(numbered.title).some(char => char.length === 1 && /[\uD800-\uDFFF]/.test(char))).toBe(false);
});

test("建立紀錄時覆蓋會重設文字與進度，保留舊報告及建立時間", () => {
  const original = linked("待覆蓋紀錄");
  const result = records.create("alice", original.record.title, overwrite(original.record));
  expect(result.id).toBe(original.record.id);
  expect(result.createdAt).toBe(original.record.createdAt);
  expect(result.revision).toBe(original.record.revision + 1);
  expect(result.currentStep).toBe(2);
  expect(result.sourceType).toBe("pending");
  expect(result.transcriptText).toBe("");
  expect(result.transcriptConfirmed).toBe(false);
  expect(result.reportId).toBeNull();
  const kept = reports.get("alice", original.report.id);
  expect(kept.contentMarkdown).toBe(original.report.contentMarkdown);
  expect(kept.recordId).toBeNull();
  expect(records.list("alice")).toHaveLength(1);
});

test("紀錄改名覆蓋採用目前文字與進度，移轉目前報告，保留被覆蓋的舊報告", () => {
  const source = linked("來源紀錄");
  const target = linked("目標紀錄");
  const result = records.update("alice", source.record.id, source.record.revision, target.record.title, overwrite(target.record));
  expect(result.id).toBe(target.record.id);
  expect(result.createdAt).toBe(target.record.createdAt);
  expect(result.transcriptText).toBe(source.record.transcriptText);
  expect(result.currentStep).toBe(source.record.currentStep);
  expect(result.reportId).toBe(source.report.id);
  expect(reports.get("alice", source.report.id).recordId).toBe(target.record.id);
  expect(reports.get("alice", target.report.id).recordId).toBeNull();
  expect(reports.get("alice", target.report.id).contentMarkdown).toBe(target.report.contentMarkdown);
  expect(() => records.get("alice", source.record.id)).toThrow("找不到");
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
});

test("建立同名報告可另存編號，正文標題與檔名來源一致", () => {
  const template = templates.create("alice", templateInput);
  reports.create("alice", "報告", template);
  const numbered = reports.create("alice", "報告", template, undefined, { action: "number" });
  expect(numbered.title).toBe("報告 (1)");
  expect(numbered.contentMarkdown).toStartWith("# 報告 (1)\n");
  const other = reports.create("alice", "原稿", template);
  const renamed = reports.update("alice", other.id, other.revision, "報告", "原樣保留的正文", { action: "number" });
  expect(renamed.id).toBe(other.id);
  expect(renamed.title).toBe("報告 (2)");
  expect(renamed.contentMarkdown).toBe("原樣保留的正文");
});

test("新紀錄覆蓋同名報告後接管報告，原紀錄退回第四步", () => {
  const target = linked("原紀錄", "同名報告");
  let incoming = records.create("alice", "同名報告");
  incoming = records.chooseManual("alice", incoming.id, incoming.revision);
  incoming = records.saveTranscript("alice", incoming.id, incoming.revision, "新逐字稿", true);
  expect(() => reports.create("alice", "同名報告", target.template, { id: incoming.id, revision: incoming.revision })).toThrow(NameConflictError);
  const result = reports.create("alice", "同名報告", target.template, { id: incoming.id, revision: incoming.revision }, overwrite(target.report));
  expect(result.id).toBe(target.report.id);
  expect(result.createdAt).toBe(target.report.createdAt);
  expect(result.recordId).toBe(incoming.id);
  const oldRecord = records.get("alice", target.record.id);
  expect(oldRecord.currentStep).toBe(4);
  expect(oldRecord.reportId).toBeNull();
  expect(oldRecord.transcriptText).toBe(target.record.transcriptText);
  expect(records.get("alice", incoming.id).reportId).toBe(target.report.id);
  expect(records.get("alice", incoming.id).currentStep).toBe(5);
});

test("報告改名覆蓋保留目標 ID、套用目前正文與範本，來源報告合併移除", () => {
  const source = linked("來源");
  const target = linked("目標");
  const result = reports.update("alice", source.report.id, source.report.revision, target.report.title, "新的完整內容", overwrite(target.report));
  expect(result.id).toBe(target.report.id);
  expect(result.contentMarkdown).toBe("新的完整內容");
  expect(result.templateId).toBe(source.template.id);
  expect(result.recordId).toBe(source.record.id);
  expect(records.get("alice", target.record.id).currentStep).toBe(4);
  expect(records.get("alice", target.record.id).reportId).toBeNull();
  expect(records.get("alice", source.record.id).reportId).toBe(target.report.id);
  expect(() => reports.get("alice", source.report.id)).toThrow("找不到");
  expect(reports.list("alice")).toHaveLength(1);
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
});

test("過期的覆蓋目標版本拒絕寫入，不清空文字或改動關聯", () => {
  const source = linked("來源");
  const target = linked("目標");
  reports.update("alice", target.report.id, target.report.revision, target.report.title, "其他分頁的新正文");
  expect(() => reports.update("alice", source.report.id, source.report.revision, target.report.title, "不應儲存", overwrite(target.report))).toThrow("覆蓋目標已變更");
  expect(reports.get("alice", target.report.id).contentMarkdown).toBe("其他分頁的新正文");
  expect(records.get("alice", target.record.id).currentStep).toBe(5);
  expect(reports.get("alice", source.report.id).recordId).toBe(source.record.id);
  records.setStep("alice", target.record.id, target.record.revision, 6);
  expect(() => records.create("alice", target.record.title, overwrite(target.record))).toThrow("覆蓋目標已變更");
  expect(records.get("alice", target.record.id).transcriptText).toBe(target.record.transcriptText);
});

test("不能藉由指定 targetId 覆蓋他人資料，名稱候選不洩漏其他帳號", () => {
  const own = records.create("alice", "同名");
  const other = records.create("bob", "同名");
  expect(() => records.create("alice", "同名", overwrite(other))).toThrow("覆蓋目標已變更");
  expect(records.get("bob", other.id).revision).toBe(other.revision);
  try { records.create("alice", "同名") } catch (error) {
    expect((error as NameConflictError).conflict.candidates.map(item => item.id)).toEqual([own.id]);
  }
});

test("舊有重名資料可選定單一覆蓋對象，同筆儲存不因舊重名而失敗", () => {
  const first = records.create("alice", "舊重名");
  const secondId = crypto.randomUUID();
  db.query(`INSERT INTO transcription_records (id, user_id, title, created_at, updated_at)
    SELECT ?, user_id, title, created_at, updated_at FROM transcription_records WHERE id = ?`).run(secondId, first.id);
  const same = records.update("alice", first.id, first.revision, first.title);
  expect(same.title).toBe(first.title);
  try { records.create("alice", "舊重名") } catch (error) {
    expect((error as NameConflictError).conflict.candidates).toHaveLength(2);
  }
  const second = records.get("alice", secondId);
  const result = records.create("alice", "舊重名", overwrite(second));
  expect(result.id).toBe(secondId);
  expect(records.get("alice", first.id).revision).toBe(same.revision);
});

test("紀錄合併中途失敗會回復來源、目標及所有報告關聯", () => {
  const source = linked("來源");
  const target = linked("目標");
  db.exec(`CREATE TRIGGER block_record_delete BEFORE DELETE ON transcription_records WHEN OLD.id = '${source.record.id}' BEGIN SELECT RAISE(ABORT, 'test rollback'); END;`);
  expect(() => records.update("alice", source.record.id, source.record.revision, target.record.title, overwrite(target.record))).toThrow("test rollback");
  expect(records.get("alice", source.record.id).reportId).toBe(source.report.id);
  expect(records.get("alice", target.record.id).reportId).toBe(target.report.id);
  expect(records.get("alice", target.record.id).transcriptText).toBe(target.record.transcriptText);
  expect(records.get("alice", target.record.id).revision).toBe(target.record.revision);
});

test("報告合併中途失敗不會讓原紀錄錯誤退回第四步", () => {
  const source = linked("來源");
  const target = linked("目標");
  db.exec(`CREATE TRIGGER block_report_delete BEFORE DELETE ON reports WHEN OLD.id = '${source.report.id}' BEGIN SELECT RAISE(ABORT, 'test rollback'); END;`);
  expect(() => reports.update("alice", source.report.id, source.report.revision, target.report.title, "新正文", overwrite(target.report))).toThrow("test rollback");
  expect(records.get("alice", target.record.id).currentStep).toBe(5);
  expect(records.get("alice", target.record.id).revision).toBe(target.record.revision);
  expect(reports.get("alice", source.report.id).recordId).toBe(source.record.id);
  expect(reports.get("alice", target.report.id).contentMarkdown).toBe(target.report.contentMarkdown);
});
