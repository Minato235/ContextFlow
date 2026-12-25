import { describe, expect, it } from "vitest";
import { buildDraftAppendix, buildWhatToSayPrompt } from "./chatgpt";
import type { TranscriptSegment } from "../transcription/types";

describe("ChatGPT What to Say prompt", () => {
  const segments: TranscriptSegment[] = [
    { id: "1", text: "We can ship Friday.", startMs: 0, endMs: 1000, isFinal: true, source: "microphone" },
    { id: "2", text: "The client asked for a test.", startMs: 1000, endMs: 2000, isFinal: true, source: "tab" },
  ];

  it("includes context and only newly captured segments after the cursor", () => {
    const result = buildWhatToSayPrompt("Decision deadline is Friday", segments, 1);
    expect(result.nextCursor).toBe(2);
    expect(result.newSegmentCount).toBe(1);
    expect(result.prompt).toContain("Meeting context:\nDecision deadline is Friday");
    expect(result.prompt).toContain("Meeting tab: The client asked for a test.");
    expect(result.prompt).not.toContain("Microphone: We can ship Friday.");
  });

  it("preserves the full segment list and advances the cursor to the current segment count", () => {
    const result = buildWhatToSayPrompt("", segments, 0);
    expect(segments).toHaveLength(2);
    expect(result.nextCursor).toBe(2);
    expect(result.newSegmentCount).toBe(2);
  });

  it("snapshots live transcript segments at click time while new audio continues", () => {
    const liveSegments = segments.map((segment) => ({ ...segment }));
    const prepared = buildWhatToSayPrompt("Active meeting", liveSegments, 0);

    liveSegments.push({
      id: "3",
      text: "This text arrived while the prompt was transferring.",
      startMs: 2000,
      endMs: 3000,
      isFinal: true,
      source: "microphone",
    });

    expect(prepared.prompt).not.toContain("This text arrived while the prompt was transferring.");
    expect(prepared.nextCursor).toBe(2);
    expect(liveSegments).toHaveLength(3);
  });

  it("does not include a pending unsent range twice", () => {
    const prepared = buildWhatToSayPrompt("", segments, 0, 1);
    expect(prepared.prompt).toContain("We can ship Friday.");
    expect(prepared.prompt).not.toContain("The client asked for a test.");
    expect(prepared.nextCursor).toBe(1);
  });

  it("builds only newly completed draft text and advances beyond the snapshot", () => {
    const first = buildDraftAppendix(segments, 0);
    expect(first.text).toBe("Microphone: We can ship Friday.\nMeeting tab: The client asked for a test.");
    expect(first.nextCursor).toBe(2);

    const newer = [...segments, {
      id: "3",
      text: "We should confirm coverage.",
      startMs: 2000,
      endMs: 3000,
      isFinal: true,
      source: "microphone" as const,
    }];
    const second = buildDraftAppendix(newer, first.nextCursor);
    expect(second.text).toBe("Microphone: We should confirm coverage.");
    expect(second.segmentCount).toBe(1);
  });

  it("progressively covers a 30-second conversation without repeating earlier segments", () => {
    const thirtySeconds: TranscriptSegment[] = [
      { id: "1", text: "Opening", startMs: 0, endMs: 3000, isFinal: true, source: "microphone" },
      { id: "2", text: "First update", startMs: 3000, endMs: 9000, isFinal: true, source: "tab" },
      { id: "3", text: "Midpoint decision", startMs: 9000, endMs: 18000, isFinal: true, source: "microphone" },
      { id: "4", text: "Closing summary", startMs: 18000, endMs: 30000, isFinal: true, source: "tab" },
    ];
    let cursor = 0;
    const updates: string[] = [];
    for (const end of [1, 2, 3, 4]) {
      const update = buildDraftAppendix(thirtySeconds, cursor, end);
      updates.push(update.text);
      cursor = update.nextCursor;
    }
    expect(updates).toEqual([
      "Microphone: Opening",
      "Meeting tab: First update",
      "Microphone: Midpoint decision",
      "Meeting tab: Closing summary",
    ]);
    expect(cursor).toBe(4);
  });
});
