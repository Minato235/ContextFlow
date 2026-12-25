import { describe, expect, it } from "vitest";
import { hasAudibleSpeech } from "./speech";
import { removeOverlappingPrefix } from "./stitch";

describe("live transcription guards", () => {
  it("skips digital silence, quiet noise, and isolated clicks", () => {
    expect(hasAudibleSpeech(new Float32Array(48_000))).toBe(false);
    expect(hasAudibleSpeech(new Float32Array(48_000).fill(0.001))).toBe(false);
    const click = new Float32Array(48_000); click[20] = 1;
    expect(hasAudibleSpeech(click)).toBe(false);
    expect(hasAudibleSpeech(new Float32Array(960).fill(0.02))).toBe(true);
  });

  it("removes only exact multi-word overlap and preserves the rest", () => {
    expect(removeOverlappingPrefix("We should deploy the service.", "Deploy the service, then check latency.")).toBe("then check latency.");
    expect(removeOverlappingPrefix("check the latency", "the latency")).toBe("");
    expect(removeOverlappingPrefix("please check", "check again")).toBe("check again");
    expect(removeOverlappingPrefix("hello world", "different words")).toBe("different words");
  });
});
