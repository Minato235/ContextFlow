import { describe, expect, it, vi } from "vitest";
import { CapturedSource, downsamplePcm } from "./source";

describe("captured source PCM delivery", () => {
  it("downsamples audio to 16 kHz and preserves the measured sample shape", () => {
    const pcm = new Float32Array(480);
    pcm.fill(0.25);
    const result = downsamplePcm(pcm, 48_000);
    expect(result).toHaveLength(160);
    expect(Array.from(result).every((sample) => sample === 0.25)).toBe(true);
  });

  it("rejects invalid sample rates", () => {
    expect(() => downsamplePcm(new Float32Array(16), 0)).toThrow("sample rates");
  });

  it("delivers a short tail and counts a missing worklet window before stopping", async () => {
    const port = {
      onmessage: (_event: { data: unknown }) => {},
      postMessage: vi.fn(() => {
        port.onmessage({ data: {
          sequence: 1, firstFrameTime: 0.92, endFrameTime: 1,
          rms: 0.2, pcm: new Float32Array(1_280).fill(0.2),
        } });
        port.onmessage({ data: { flushed: true } });
      }),
    };
    vi.stubGlobal("AudioWorkletNode", class {
      port = port;
      connect() {}
    });
    vi.stubGlobal("window", globalThis);
    const stream = { getAudioTracks: () => [{ readyState: "live", addEventListener() {} }] } as unknown as MediaStream;
    const context = {
      sampleRate: 16_000, currentTime: 1, state: "running",
      createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
    } as unknown as AudioContext;
    const submit = vi.fn();
    try {
      const source = new CapturedSource("microphone", stream, context, false, submit);
      await source.finishAudio();
      expect(port.postMessage).toHaveBeenCalledWith("FLUSH");
      expect(submit).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0][0].samples).toHaveLength(1_280);
      expect(source.missingWindows).toBe(1);
      expect(source.flushTimeouts).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("emits overlapping live windows without emitting the overlap twice on flush", async () => {
    const port = {
      onmessage: (_event: { data: unknown }) => {},
      postMessage: vi.fn(() => port.onmessage({ data: { flushed: true } })),
    };
    vi.stubGlobal("AudioWorkletNode", class { port = port; connect() {} });
    vi.stubGlobal("window", globalThis);
    const stream = { getAudioTracks: () => [{ readyState: "live", addEventListener() {} }] } as unknown as MediaStream;
    const context = {
      sampleRate: 16_000, currentTime: 7, state: "running",
      createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
    } as unknown as AudioContext;
    const submit = vi.fn();
    try {
      const source = new CapturedSource("microphone", stream, context, false, submit);
      port.onmessage({ data: { sequence: 0, firstFrameTime: 1, endFrameTime: 4, rms: 0.1, pcm: new Float32Array(48_000).fill(0.1) } });
      port.onmessage({ data: { sequence: 1, firstFrameTime: 4, endFrameTime: 6.68, rms: 0.1, pcm: new Float32Array(42_880).fill(0.1) } });
      expect(submit).toHaveBeenCalledTimes(2);
      expect(submit.mock.calls[0][0]).toMatchObject({ source: "microphone", overlapSamples: 0 });
      expect(submit.mock.calls[1][0]).toMatchObject({ source: "microphone", overlapSamples: 5_120 });
      expect(submit.mock.calls[1][0].samples).toHaveLength(48_000);
      await source.finishAudio();
      expect(submit).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });

  it("flushes before pause without disconnecting the meter twice and reconnects on resume", async () => {
    const port = { onmessage: (_event: { data: unknown }) => {}, postMessage: vi.fn(() => port.onmessage({ data: { flushed: true } })) };
    vi.stubGlobal("AudioWorkletNode", class { port = port; connect() {} });
    vi.stubGlobal("window", globalThis);
    let connected = false;
    const input = {
      connect: vi.fn(() => { connected = true; }),
      disconnect: vi.fn(() => { if (!connected) throw new Error("already disconnected"); connected = false; }),
    };
    const track = { readyState: "live", enabled: true, addEventListener() {} };
    const stream = { getAudioTracks: () => [track] } as unknown as MediaStream;
    const context = { sampleRate: 16_000, currentTime: 1, state: "running", createMediaStreamSource: () => input } as unknown as AudioContext;
    try {
      const source = new CapturedSource("microphone", stream, context, false);
      await source.finishAudio();
      source.setPaused(true);
      expect(track.enabled).toBe(false);
      expect(input.disconnect).toHaveBeenCalledTimes(1);
      source.setPaused(false);
      expect(track.enabled).toBe(true);
      expect(connected).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

});
