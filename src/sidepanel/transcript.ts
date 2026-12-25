import type { TranscriptSegment } from "../services/transcription/types";
import type { TranscriptSnapshot } from "../services/transcription/types";

export interface EndedTranscriptEmptyState {
  kind: "processing" | "error" | "no-speech";
  title: string;
  description: string;
  checkMicrophone: boolean;
}

export function endedTranscriptEmptyState(snapshot: TranscriptSnapshot | null | undefined): EndedTranscriptEmptyState {
  if (snapshot?.state === "error") {
    return {
      kind: "error",
      title: "Transcription failed",
      description: snapshot.message || "Local transcription failed.",
      checkMicrophone: false,
    };
  }
  if (!snapshot || snapshot.state === "loading" || (snapshot.diagnostics?.queuedChunks ?? 0) > 0) {
    return {
      kind: "processing",
      title: "Processing...",
      description: snapshot?.message || "Finalizing local transcription.",
      checkMicrophone: false,
    };
  }
  return {
    kind: "no-speech",
    title: "No speech detected",
    description: "Check microphone permission and tab audio.",
    checkMicrophone: true,
  };
}

export interface TranscriptParagraph {
  source: TranscriptSegment["source"];
  startMs: number;
  segments: TranscriptSegment[];
}

/** Group by audio source only: this is not speaker diarization. */
export function transcriptParagraphs(segments: TranscriptSegment[]): TranscriptParagraph[] {
  const paragraphs: TranscriptParagraph[] = [];
  for (const segment of segments) {
    const previous = paragraphs[paragraphs.length - 1];
    if (previous && previous.source === segment.source) previous.segments.push(segment);
    else paragraphs.push({ source: segment.source, startMs: segment.startMs, segments: [segment] });
  }
  return paragraphs;
}

export const SIMULATION_SEGMENTS: TranscriptSegment[] = [{
  id: "simulation-sample", text: "Let’s start with the decision we need to make today. We can record the next steps at the end.",
  startMs: 0, endMs: 0, isFinal: true,
}];

export function shouldConfirmNewSession(status: string, segments: TranscriptSegment[]): boolean {
  return status === "ended" && segments.some((segment) => segment.text.trim().length > 0);
}

export function formatTranscript(segments: TranscriptSegment[], simulated = false): string {
  return segments.filter((segment) => segment.text.trim()).map((segment) => {
    const seconds = Math.floor(Math.max(0, segment.startMs) / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const time = `${hours ? `${String(hours).padStart(2, "0")}:` : ""}${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    const speaker = simulated ? "Sample speaker" : segment.source === "microphone" ? "Microphone" : segment.source === "tab" ? "Meeting tab" : "Speaker";
    return `[${time}] ${speaker}: ${segment.text.trim()}`;
  }).join("\n");
}
