import { describe, expect, it, vi } from "vitest";
import { WhisperEngine, normalizeTranscriptText } from "./whisper-engine";
const paths = { models: "chrome-extension://test/models/", mjs: "chrome-extension://test/onnx/runtime.mjs", wasm: "chrome-extension://test/onnx/runtime.wasm" };

const model = vi.hoisted(() => ({
  wasm: { wasmPaths: { mjs: "https://cdn.example/ort.mjs", wasm: "https://cdn.example/ort.wasm" } },
  pipeline: vi.fn(async () => vi.fn(async () => ({ text: "Known speech." }))),
}));

vi.mock("@huggingface/transformers", () => ({
  env: { backends: { onnx: { wasm: model.wasm } } },
  pipeline: model.pipeline,
}));

describe("local transcript text", () => {
  it("normalizes whitespace while preserving recognized words", () => {
    expect(normalizeTranscriptText("  Hello\n  from   CueFlick  ")).toBe("Hello from CueFlick");
  });

  it("drops empty recognition output", () => {
    expect(normalizeTranscriptText(" \n\t ")).toBe("");
  });

  it("sets local runtime paths on the shared ORT object and loads the model once", async () => {
    vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } });
    try {
      const whisper = new WhisperEngine(() => {}, "tiny", paths);
      await Promise.all([whisper.initialise(), whisper.initialise()]);
      expect(model.wasm.wasmPaths.mjs).toMatch(/^chrome-extension:\/\/test\/onnx\//);
      expect(model.wasm.wasmPaths.wasm).toMatch(/^chrome-extension:\/\/test\/onnx\//);
      expect(model.pipeline).toHaveBeenCalledTimes(1);
      expect(model.pipeline).toHaveBeenCalledWith("automatic-speech-recognition", "Xenova/whisper-tiny.en", expect.objectContaining({ dtype: "q8", device: "wasm" }));
      expect(await whisper.transcribe(new Float32Array(8_000))).toMatchObject([{ text: "Known speech.", endMs: 500 }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("loads only the selected Base q8 pipeline and disposes it", async () => {
    vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } });
    const dispose = vi.fn(async () => {});
    const transcriber = Object.assign(vi.fn(async () => ({ text: "Base output" })), { dispose });
    model.pipeline.mockClear();
    model.pipeline.mockResolvedValueOnce(transcriber);
    try {
      const progress = vi.fn();
      const whisper = new WhisperEngine(progress, "base", paths);
      await whisper.initialise();
      expect(model.pipeline).toHaveBeenCalledTimes(1);
      expect(model.pipeline).toHaveBeenCalledWith("automatic-speech-recognition", "Xenova/whisper-base.en", expect.objectContaining({ dtype: "q8", device: "wasm" }));
      expect(progress).toHaveBeenCalledWith(100, "Whisper Base q8 ready.");
      expect(await whisper.transcribe(new Float32Array(16_000))).toMatchObject([{ text: "Base output" }]);
      await whisper.dispose();
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

});
