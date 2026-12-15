import type { TranscriptSegment } from "./schema";
export type { TranscriptSegment } from "./schema";
export type TranscriptionResult = {
  language: string | null;
  text: string;
  segments: TranscriptSegment[];
};
export type AudioSnapshot = { id: string; name: string; storageKey: string; revision: number; durationSeconds: number };
export type TranscriptionInput = { clips: Array<AudioSnapshot & { path: string }>; language: "zh" | "auto"; signal: AbortSignal; onProgress: (progress: number) => void };
export interface TranscriptionProvider {
  transcribe(input: TranscriptionInput): Promise<TranscriptionResult>;
}
