import { describe, expect, it } from "vitest";
import {
  applySessionCommand,
  createInitialSessionState,
  formatElapsedTime,
  getElapsedMs,
  isSessionState,
} from "./session";

describe("session state", () => {
  it("preserves capture mode across transitions and reads older simulation records", () => {
    const initial = createInitialSessionState(0);
    expect(isSessionState(initial)).toBe(true);
    const running = applySessionCommand(initial, { type: "START", capture: true }, 100, () => "audio");
    const paused = applySessionCommand(running, { type: "PAUSE" }, 200);
    const ended = applySessionCommand(paused, { type: "END" }, 300);
    expect(ended.capture).toBe(true);
    expect(applySessionCommand(ended, { type: "START" }, 400, () => "simulation").capture).toBeUndefined();
  });
  it("starts a new session while preserving the custom prompt", () => {
    const idle = { ...createInitialSessionState(100), prompt: "Track decisions" };
    const running = applySessionCommand(idle, { type: "START" }, 1_000, () => "session-1");

    expect(running).toMatchObject({
      id: "session-1",
      status: "running",
      prompt: "Track decisions",
      startedAt: 1_000,
      resumedAt: 1_000,
      accumulatedMs: 0,
    });
  });

  it("accumulates elapsed time across pause and resume", () => {
    const started = applySessionCommand(createInitialSessionState(), { type: "START" }, 1_000, () => "id");
    const paused = applySessionCommand(started, { type: "PAUSE" }, 6_500);
    const resumed = applySessionCommand(paused, { type: "RESUME" }, 10_000);
    const ended = applySessionCommand(resumed, { type: "END" }, 13_000);

    expect(paused.accumulatedMs).toBe(5_500);
    expect(getElapsedMs(resumed, 12_000)).toBe(7_500);
    expect(ended.accumulatedMs).toBe(8_500);
    expect(ended.status).toBe("ended");
  });

  it("ignores commands that are invalid for the current state", () => {
    const idle = createInitialSessionState();
    expect(applySessionCommand(idle, { type: "PAUSE" }, 1_000)).toBe(idle);
    expect(applySessionCommand(idle, { type: "END" }, 1_000)).toBe(idle);
  });

  it("limits custom prompts to the UI storage limit", () => {
    const state = applySessionCommand(
      createInitialSessionState(),
      { type: "UPDATE_PROMPT", prompt: "a".repeat(1_100) },
      1_000,
    );
    expect(state.prompt).toHaveLength(1_000);
  });

  it("validates persisted data and formats timer values", () => {
    expect(isSessionState(createInitialSessionState())).toBe(true);
    expect(isSessionState({ status: "running" })).toBe(false);
    expect(formatElapsedTime(3_661_999)).toBe("01:01:01");
    expect(formatElapsedTime(-1)).toBe("00:00:00");
  });
});
