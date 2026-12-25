import type { TranscriptionModel } from "../transcription/models";
import type { TranscriptSnapshot } from "../transcription/types";

export type AudioSource = "microphone" | "tab";

export interface SourceSnapshot {
  source: AudioSource;
  state: "listening" | "paused" | "interrupted" | "ended";
  level: number;
  startedAt: number;
  firstSampleAt: number | null;
  lastSampleAt: number | null;
  interruptions: number;
  lastInterruption: { at: number; detail: string } | null;
  diagnostic: string;
  clip: "off" | "collecting" | "ready" | "unavailable";
}

export interface CaptureSnapshot {
  sources: SourceSnapshot[];
  paused: boolean;
  transcript: TranscriptSnapshot;
}

export type DesktopRequest =
  | { type: "START_CAPTURE"; preview: boolean; tabId?: number; model?: TranscriptionModel }
  | { type: "CANCEL_CAPTURE" }
  | { type: "GET_CAPTURE" }
  | { type: "PLAY_CLIP"; source: AudioSource };

export interface CaptureUiState {
  waitingForTab: boolean;
  starting: boolean;
  error: string;
  capture: CaptureSnapshot | null;
}

export type CaptureResponse = { ok: true; view: CaptureUiState } | { ok: false; error: string };

export type OffscreenCommand =
  | { type: "START"; microphone: boolean; tab?: { id: number; streamId: string }; preview: boolean; model: TranscriptionModel }
  | { type: "PAUSE" | "RESUME" | "END" | "STATUS" }
  | { type: "TAB_CLOSED"; tabId: number }
  | { type: "PLAY_CLIP"; source: AudioSource };

export type OffscreenResponse =
  | { ok: true; capture: CaptureSnapshot | null }
  | { ok: false; error: string };
