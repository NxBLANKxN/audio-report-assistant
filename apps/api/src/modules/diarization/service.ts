import type { Database } from "bun:sqlite";
import { z } from "zod";
import { AppError } from "../../errors";
import { AudioStorage } from "../audio/storage";
import type { RecordService } from "../records/service";
import { maximumSegments } from "../transcription/schema";
import { validateSegments } from "../transcription/transcript";

type Window = { startSeconds: number; endSeconds: number };
export type SpeakerClip = { path: string; durationSeconds: number; segments: Window[] };
export type SpeakerProvider = {
  ready(): Promise<boolean>;
  analyze(clips: SpeakerClip[], numSpeakers: number): Promise<unknown>;
};
const labelsSchema = z.array(z.number().int().min(0).max(25).nullable()).max(maximumSegments);
const conflict = () => new AppError("CONFLICT", "音檔或逐字稿已變更，請重新載入後再分析。");

// Inference is read-only. The reviewed labels follow the existing versioned transcript save path.
export class DiarizationService {
  private readonly storage: AudioStorage;
  private busy = false;
  private readonly db: Database;
  private readonly records: RecordService;
  private readonly provider?: SpeakerProvider;
  constructor(db: Database, records: RecordService, directory?: string, provider?: SpeakerProvider) {
    this.db = db;
    this.records = records;
    this.storage = new AudioStorage(db, directory);
    this.provider = provider;
  }

  async settings() { return { available: await this.provider?.ready() ?? false }; }

  async analyze(userId: string, id: string, revision: number, numSpeakers: number) {
    const record = this.records.get(userId, id);
    if (record.revision !== revision) throw conflict();
    if (record.pendingAudioCount) throw new AppError("BAD_REQUEST", "請先完成音檔上傳。");
    if (!record.transcriptSegments.length) throw new AppError("BAD_REQUEST", "請先套用含時間區段的轉錄結果。");
    if (!this.provider) throw new AppError("SERVICE_UNAVAILABLE", "尚未啟用講者分析。");
    if (this.busy) throw new AppError("TOO_MANY_REQUESTS", "講者分析進行中，請稍後再試。");

    // Both the file paths and intervals come from the owned, persisted snapshot, never from a request.
    const segments = validateSegments(this.db, id, record.transcriptSegments);
    const rows = this.db.query<{id: string; storage_key: string; duration_seconds: number}, [string]>(
      "SELECT id, storage_key, duration_seconds FROM record_audio WHERE record_id = ? AND status = 'complete'"
    ).all(id);
    const audio = new Map(rows.map(clip => [clip.id, clip]));
    const groups = new Map<string, SpeakerClip>();
    let seconds = 0;
    for (const { audioId, startSeconds, endSeconds } of segments) {
      let group = groups.get(audioId);
      if (!group) {
        const clip = audio.get(audioId);
        if (!clip || !(clip.duration_seconds > 0)) throw conflict();
        seconds += clip.duration_seconds;
        group = { path: this.storage.path(clip.storage_key), durationSeconds: clip.duration_seconds, segments: [] };
        groups.set(audioId, group);
      }
      group.segments.push({ startSeconds, endSeconds });
    }
    if (groups.size > 1000 || seconds > 3600)
      throw new AppError("BAD_REQUEST", "講者分析單次限 60 分鐘、1,000 段音檔，請拆分紀錄。");
    this.busy = true;
    try {
      const output = await this.provider.analyze([...groups.values()], numSpeakers);
      const current = this.records.get(userId, id);
      if (current.revision !== revision || current.pendingAudioCount) throw conflict();
      const result = labelsSchema.safeParse(output);
      if (!result.success || result.data.length !== segments.length)
        throw new AppError("SERVICE_UNAVAILABLE", "講者結果無法對應逐字稿，請重試。");
      if (result.data.every(x => x === null))
        throw new AppError("BAD_REQUEST", "音檔中沒有足夠清楚的發言，請手動標記講者。");
      return { revision, labels: result.data };
    } finally { this.busy = false; }
  }
}
