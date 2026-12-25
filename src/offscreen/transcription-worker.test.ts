import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalWhisperService } from "./transcription";

class FakeWorker {
  static instance: FakeWorker;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  postMessage = vi.fn((message: { id: number; type: string }) => {
    queueMicrotask(() => this.onmessage?.({ data: { id: message.id, ok: true,
      ...(message.type === "transcribe" ? { segments: [{ id: "1", text: "Hello", startMs: 0, endMs: 100, isFinal: true }] } : {}) } }));
  });
  terminate = vi.fn();
  constructor() { FakeWorker.instance = this; }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("transcription worker service", () => {
  it("loads only the selected model once, sends audio, and releases the worker", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } });
    const service = new LocalWhisperService(() => {}, "base");
    await Promise.all([service.initialise(), service.initialise()]);
    expect(FakeWorker.instance.postMessage).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instance.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "init", model: "base" }));
    expect(await service.transcribe(new Float32Array(1600))).toMatchObject([{ text: "Hello" }]);
    await service.dispose();
    expect(FakeWorker.instance.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "dispose" }));
    expect(FakeWorker.instance.terminate).toHaveBeenCalledOnce();
  });

  it("times out a never-responding worker initialization, stops it, and recreates it once", async () => {
    vi.useFakeTimers();
    class NeverWorker {
      static instance: NeverWorker;
      onmessage?: (event: { data: unknown }) => void;
      onerror?: () => void;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        NeverWorker.instance = this;
      }
    }
    vi.stubGlobal("Worker", NeverWorker);
    vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } });
    const service = new LocalWhisperService(() => {}, "tiny", {
      initialisationMs: 100,
      transcribeMs: 50,
    });

    const initialisation = service.initialise();
    const stoppedWorker = NeverWorker.instance;
    const rejection = initialisation.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(100);
    const error = await rejection;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Local Whisper initialisation timed out");
    expect(stoppedWorker.terminate).toHaveBeenCalledOnce();
    expect(NeverWorker.instance).not.toBe(stoppedWorker);
    vi.useRealTimers();
  });

  it("times out a never-responding transcribe call, stops it, and recreates the worker once", async () => {
    vi.useFakeTimers();
    class InitOnlyWorker {
      static instances: InitOnlyWorker[] = [];
      onmessage?: (event: { data: unknown }) => void;
      onerror?: () => void;
      postMessage = vi.fn((message: { id: number; type: string }) => {
        if (message.type === "init") {
          queueMicrotask(() => this.onmessage?.({ data: { id: message.id, ok: true } }));
        }
      });
      terminate = vi.fn();
      constructor() {
        InitOnlyWorker.instances.push(this);
      }
    }
    vi.stubGlobal("Worker", InitOnlyWorker);
    vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } });
    const service = new LocalWhisperService(() => {}, "tiny", {
      initialisationMs: 100,
      transcribeMs: 50,
    });

    await service.initialise();
    const transcription = service.transcribe(new Float32Array(1600));
    const rejection = transcription.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(50);
    const error = await rejection;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Local Whisper transcription timed out");
    expect(InitOnlyWorker.instances).toHaveLength(2);
    expect(InitOnlyWorker.instances[0].terminate).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
