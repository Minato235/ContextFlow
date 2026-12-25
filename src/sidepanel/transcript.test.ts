import { describe, expect, it } from "vitest";
import { endedTranscriptEmptyState, shouldConfirmNewSession, transcriptParagraphs } from "./transcript";
import type { TranscriptSegment } from "../services/transcription/types";

describe("transcript paragraphs", () => {
  it("groups consecutive segments by source without losing segment timestamps", () => {
    const segments: TranscriptSegment[] = [
      { id: "1", text: "Hello", startMs: 100, endMs: 300, source: "microphone", isFinal: true },
      { id: "2", text: "there", startMs: 300, endMs: 700, source: "microphone", isFinal: true },
      { id: "3", text: "Hi", startMs: 500, endMs: 800, source: "tab", isFinal: true },
      { id: "4", text: "Again", startMs: 900, endMs: 1100, source: "microphone", isFinal: true },
    ];
    const paragraphs = transcriptParagraphs(segments);
    expect(paragraphs.map((p) => p.segments.map((segment) => segment.id))).toEqual([["1", "2"], ["3"], ["4"]]);
    expect(paragraphs[0].startMs).toBe(100);
    expect(paragraphs.flatMap((p) => p.segments)).toEqual(segments);
  });
});

describe("ended transcript empty state", () => {
  it("shows Processing while transcription is still loading", () => {
    const state = endedTranscriptEmptyState({
      state: "loading",
      progress: 60,
      message: "Transcribing final audio...",
      segments: [],
    });
    expect(state).toEqual({
      kind: "processing",
      title: "Processing...",
      description: "Transcribing final audio...",
      checkMicrophone: false,
    });
  });

  it("shows the real transcription error instead of no-speech copy", () => {
    const state = endedTranscriptEmptyState({
      state: "error",
      progress: 100,
      message: "Local transcription worker failed.",
      segments: [],
    });
    expect(state).toEqual({
      kind: "error",
      title: "Transcription failed",
      description: "Local transcription worker failed.",
      checkMicrophone: false,
    });
  });

  it("shows No speech detected after completed transcription with no segments", () => {
    const state = endedTranscriptEmptyState({
      state: "ready",
      progress: 100,
      message: "Ready.",
      segments: [],
      diagnostics: {
        pcmSamples: 16000,
        decodedChunks: 1,
        droppedChunks: 0,
        queuedChunks: 0,
      },
    });
    expect(state).toEqual({
      kind: "no-speech",
      title: "No speech detected",
      description: "Check microphone permission and tab audio.",
      checkMicrophone: true,
    });
  });
});

describe("copyable transcript", () => {
  it("confirms only when a completed session has transcript text", () => {
    expect(shouldConfirmNewSession("ended", [{ id: "1", text: "Hello", startMs: 0, endMs: 100, isFinal: true }])).toBe(true);
    expect(shouldConfirmNewSession("running", [{ id: "1", text: "Hello", startMs: 0, endMs: 100, isFinal: true }])).toBe(false);
    expect(shouldConfirmNewSession("ended", [{ id: "1", text: " ", startMs: 0, endMs: 100, isFinal: true }])).toBe(false);
  });
  it("formats every segment of a simulated two-hour session including the last timestamp", async () => {
    const { formatTranscript } = await import("./transcript");
    const segments: TranscriptSegment[] = Array.from({ length: 2400 }, (_, index) => ({
      id: String(index), text: `Spoken segment ${index}`, startMs: index * 3000,
      endMs: (index + 1) * 3000, isFinal: true, source: index % 2 ? "tab" : "microphone",
    }));
    const lines = formatTranscript(segments).split("\n");
    expect(lines).toHaveLength(2400);
    expect(lines[0]).toBe("[00:00] Microphone: Spoken segment 0");
    expect(lines.at(-1)).toBe("[01:59:57] Meeting tab: Spoken segment 2399");
    expect(formatTranscript([...segments, { ...segments[0], id: "empty", text: " " }])).toBe(lines.join("\n"));
  });
});
