import { z } from "zod";

export const maximumTranscriptLength = 2_000_000;
export const maximumSegments = 100_000;
export const segmentSchema = z.object({
  audioId: z.uuid(), audioName: z.string().min(1).max(400),
  startSeconds: z.number().finite().nonnegative().max(86400.5),
  endSeconds: z.number().finite().positive().max(86400.5),
  text: z.string().max(10_000), speaker: z.string().trim().min(1).max(60).nullable(),
}).refine(segment => segment.endSeconds > segment.startSeconds, "結束時間必須晚於開始時間。");
export const segmentsSchema = z.array(segmentSchema).max(maximumSegments).refine(segments => segments.reduce((sum, segment) => sum + segment.text.length + 1, 0) <= maximumTranscriptLength, "逐字稿內容過長。");
export type TranscriptSegment = z.infer<typeof segmentSchema>;
export const transcriptText = (segments: TranscriptSegment[]) => segments.map(segment => segment.text).join("\n");
