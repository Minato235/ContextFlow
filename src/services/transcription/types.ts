import type { AudioSource } from "../audio/types";
import type { TranscriptionModel } from "./models";

export interface TranscriptSegment {
  id: string;
  text: string;
  rawText?: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
  source?: AudioSource;
  capturedThrough?: number;
}

export interface TranscriptionService {
  initialise(): Promise<void>;
  transcribe(chunk: Float32Array | AudioData | Blob): Promise<TranscriptSegment[]>;
  dispose(): Promise<void>;
}

export interface PcmChunk {
  source: AudioSource;
  overlapSamples: number;
  samples: Float32Array;
  capturedThrough: number;
  sessionEndMs: number;
}

export interface TranscriptSnapshot {
  model?: TranscriptionModel;
  diagnostics?: {
    pcmSamples: number;
    decodedChunks: number;
    droppedChunks: number;
    queuedChunks: number;
    missingWindows?: number;
    flushTimeouts?: number;
    processingErrors?: number;
    lastLatencyMs?: number | null;
    lastInferenceMs?: number | null;
  };
  state: "loading" | "ready" | "error";
  progress: number;
  message: string;
  segments: TranscriptSegment[];
}
