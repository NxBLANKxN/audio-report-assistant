import { DiarizationService, type SpeakerProvider } from "./modules/diarization/service";
import type { Database } from "bun:sqlite";
import { AuthService } from "./modules/auth/service";
import { TemplateService } from "./modules/templates/service";
import { ReportService } from "./modules/reports/service";
import { ReportGenerationService, UnconfiguredReportGenerator, type ReportGenerator } from "./modules/report-generation/service";
import { RecordService } from "./modules/records/service";
import { AudioService, type AudioOptions } from "./modules/audio/service";
import { TranscriptionService, type TranscriptionOptions } from "./modules/transcription/service";
import { LiveTranscriptionService } from "./modules/transcription/live-service";
import type { LiveWorkerFactory } from "./modules/transcription/live-provider";

export function createServices(db: Database, audioOptions?: AudioOptions, transcriptionOptions?: TranscriptionOptions, liveFactory?: LiveWorkerFactory,
  reportGenerator: ReportGenerator = new UnconfiguredReportGenerator(), speakerProvider?: SpeakerProvider) {
  const reports = new ReportService(db);
  const records = new RecordService(db);
  const liveTranscription = new LiveTranscriptionService(db, records, liveFactory);
  return {
    auth: new AuthService(db), templates: new TemplateService(db),
    reports, records, audio: new AudioService(db, records, audioOptions),
    speakers: new DiarizationService(db, records, audioOptions?.directory, speakerProvider),
    reportGeneration: new ReportGenerationService(reports, records, reportGenerator),
    transcription: new TranscriptionService(db, records, transcriptionOptions ? { ...transcriptionOptions, liveBusy: () => liveTranscription.busy } : undefined),
    liveTranscription,
  };
}
export type Services = ReturnType<typeof createServices>;
