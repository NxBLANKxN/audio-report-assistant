import type { Database } from "bun:sqlite";
import { AppError } from "../../errors";
import { segmentsSchema, type TranscriptSegment } from "./schema";

/** Canonical source names come from owned record audio, never the request. */
export function validateSegments(db: Database, recordId: string, input: TranscriptSegment[]) {
  const segments = segmentsSchema.parse(input);
  const clips = db.query<{ id: string; original_name: string; duration_seconds: number }, [string]>("SELECT id, original_name, duration_seconds FROM record_audio WHERE record_id = ? AND status = 'complete' ORDER BY created_at, id").all(recordId);
  const byId = new Map(clips.map((clip, index) => [clip.id, { clip, index }]));
  const previous = new Map<string, number>();
  let previousIndex = -1;
  return segments.map(segment => {
    const entry = byId.get(segment.audioId);
    const index = entry?.index ?? -1;
    const clip = entry?.clip;
    if (!clip || index < previousIndex || segment.startSeconds < (previous.get(segment.audioId) ?? 0) - 0.001 || segment.endSeconds > clip.duration_seconds + 0.5) throw new AppError("BAD_REQUEST", "逐字稿來源或時間戳記不正確，請重新載入。");
    previousIndex = index; previous.set(segment.audioId, segment.endSeconds);
    return { ...segment, audioName: clip.original_name };
  });
}

function timestamp(seconds: number) {
  const value = Math.floor(seconds);
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60].map(part => String(part).padStart(2, "0")).join(":");
}
export function exportTranscript(record: { transcriptText: string; transcriptSegments: TranscriptSegment[] }) {
  if (!record.transcriptSegments.length) return record.transcriptText;
  let audioId = "";
  const lines: string[] = [];
  for (const segment of record.transcriptSegments) {
    if (audioId !== segment.audioId) {
      if (lines.length) lines.push("");
      lines.push(`【${segment.audioName}】`); audioId = segment.audioId;
    }
    lines.push(`[${timestamp(segment.startSeconds)}–${timestamp(segment.endSeconds)}] ${segment.speaker ?? "講者未辨識"}：${segment.text}`);
  }
  return lines.join("\n");
}
