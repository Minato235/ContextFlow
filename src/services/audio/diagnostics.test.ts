import { describe, expect, it } from "vitest";
import { SAMPLE_TIMEOUT_MS, meterLevel, microphoneError, sourceHealth } from "./diagnostics";

const healthy = {
  paused: false, ended: "", muted: false, contextRunning: true, elapsedSinceSample: 0,
};

describe("audio diagnostics", () => {
  it("treats silent samples as a healthy stream with a zero meter", () => {
    expect(meterLevel(0)).toBe(0);
    expect(sourceHealth(healthy).state).toBe("listening");
    expect(meterLevel(0.01)).toBeLessThan(meterLevel(0.2));
    expect(meterLevel(1)).toBe(1);
  });

  it("detects missing samples on an otherwise live stream", () => {
    expect(sourceHealth({ ...healthy, elapsedSinceSample: SAMPLE_TIMEOUT_MS - 1 }).state).toBe("listening");
    expect(sourceHealth({ ...healthy, elapsedSinceSample: SAMPLE_TIMEOUT_MS })).toMatchObject({
      state: "interrupted", diagnostic: expect.stringContaining("No audio samples"),
    });
  });

  it("distinguishes source mute, paused collection, and track loss", () => {
    expect(sourceHealth({ ...healthy, muted: true }).state).toBe("interrupted");
    expect(sourceHealth({ ...healthy, contextRunning: false }).state).toBe("interrupted");
    expect(sourceHealth({ ...healthy, paused: true, elapsedSinceSample: 90_000 }).state).toBe("paused");
    expect(sourceHealth({ ...healthy, paused: true, ended: "Meeting tab closed." }))
      .toEqual({ state: "ended", diagnostic: "Meeting tab closed." });
  });

  it("gives different remedies for permission and device errors", () => {
    expect(microphoneError(new DOMException("", "NotAllowedError"))).toContain("denied");
    expect(microphoneError(new DOMException("", "NotFoundError"))).toContain("No usable microphone");
  });
});
