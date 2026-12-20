import { AppError } from "../../errors";
import type { RecordService, TranscriptionRecord } from "../records/service";
import type { ReportService } from "../reports/service";

export interface ReportGenerationInput {
  title: string;
  transcriptText: string;
  templateSnapshot: unknown;
  contentMarkdown: string;
  sourceRevision: number;
}

export interface ReportGenerator {
  readonly configured: boolean;
  generate(input: ReportGenerationInput): Promise<{ candidateMarkdown: string; sourceRevision: number }>;
}

type ReportErrorCode = "AI_NOT_CONFIGURED" | "AI_TIMEOUT" | "AI_UNAVAILABLE" | "AI_INVALID_RESPONSE" | "AI_INPUT_TOO_LONG";
export class ReportGenerationError extends AppError {
  readonly appCode: ReportErrorCode;
  constructor(appCode: ReportErrorCode, message: string) {
    super(appCode === "AI_INPUT_TOO_LONG" ? "PAYLOAD_TOO_LARGE" : "SERVICE_UNAVAILABLE", message);
    this.appCode = appCode;
  }
}

function missingConfiguration() {
  return new ReportGenerationError("AI_NOT_CONFIGURED", "尚未設定 AI 服務，仍可編輯、儲存及匯出報告。");
}

export class UnconfiguredReportGenerator implements ReportGenerator {
  readonly configured = false;
  async generate(_input: ReportGenerationInput): Promise<never> {
    throw missingConfiguration();
  }
}

// Only the label and text are needed. Audio filenames, timestamps and IDs stay local.
function speakerTranscript(record: TranscriptionRecord) {
  if (!record.transcriptSegments.length) return record.transcriptText;
  return record.transcriptSegments.map(({ speaker, text }) => speaker ? speaker + "：" + text : text).join("\n");
}

/** Generate a preview from a consistent snapshot. Never hold a DB transaction during HTTP. */
export class ReportGenerationService {
  private readonly active = new Set<string>();
  private readonly reports: ReportService;
  private readonly records: RecordService;
  private readonly generator: ReportGenerator;

  constructor(reports: ReportService, records: RecordService, generator: ReportGenerator) {
    this.reports = reports;
    this.records = records;
    this.generator = generator;
  }
  get configured() { return this.generator.configured; }

  async preview(userId: string, id: string, revision: number) {
    const report = this.reports.get(userId, id);
    if (report.revision !== revision) throw new AppError("CONFLICT", "報告已有新版本，請重新載入後再整理。");
    if (!this.configured) throw missingConfiguration();
    const record = report.recordId && this.records.get(userId, report.recordId);
    if (!record || !record.transcriptConfirmed || !record.transcriptText.trim()) {
      throw new AppError("BAD_REQUEST", "AI 整理需要已確認且有內容的逐字稿。仍可手動編輯及匯出。");
    }
    if (this.active.has(id)) throw new AppError("TOO_MANY_REQUESTS", "同一份報告正在整理中，請稍候。");
    this.active.add(id);
    try {
      const { candidateMarkdown } = await this.generator.generate({
        title: report.title, templateSnapshot: report.templateSnapshot, contentMarkdown: report.contentMarkdown,
        transcriptText: speakerTranscript(record), sourceRevision: report.revision,
      });
      const current = this.reports.get(userId, id);
      if (current.revision !== revision || current.recordId !== record.id ||
          this.records.get(userId, record.id).revision !== record.revision) {
        throw new AppError("CONFLICT", "整理期間報告或逐字稿已變更，請重新載入後再整理。");
      }
      return { candidateMarkdown, sourceRevision: revision, sourceRecordId: record.id, sourceRecordRevision: record.revision };
    } finally {
      this.active.delete(id);
    }
  }
}
