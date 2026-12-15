import { AppError } from "../../errors";

/** Boundary for a future llama.cpp adapter; no model calls or fake results. */
export interface ReportGenerationInput {
  transcriptText: string;
  templateSnapshot: unknown;
  contentMarkdown: string;
  sourceRevision: number;
}
export interface ReportGenerator {
  generate(input: ReportGenerationInput): Promise<{ candidateMarkdown: string; sourceRevision: number }>;
}
export class UnconfiguredReportGenerator implements ReportGenerator {
  async generate(_input: ReportGenerationInput): Promise<never> {
    throw new AppError("SERVICE_UNAVAILABLE", "尚未設定 AI 服務；你仍可編輯、儲存及匯出報告。");
  }
}
