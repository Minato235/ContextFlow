import { WhisperEngine } from "./whisper-engine";
import type { TranscriptionModel } from "../services/transcription/models";

type Command =
  | { id: number; type: "init"; model: TranscriptionModel; paths: { models: string; mjs: string; wasm: string } }
  | { id: number; type: "transcribe"; samples: Float32Array }
  | { id: number; type: "dispose" };
let engine: WhisperEngine | undefined;
self.onmessage = ({ data }: MessageEvent<Command>) => {
  void (async () => {
    try {
      if (data.type === "init") {
        engine = new WhisperEngine((progress, message) => self.postMessage({ type: "progress", progress, message }), data.model, data.paths);
        await engine.initialise();
        self.postMessage({ id: data.id, ok: true });
      } else if (data.type === "transcribe") {
        if (!engine) throw new Error("Transcription model is not initialized.");
        self.postMessage({ id: data.id, ok: true, segments: await engine.transcribe(data.samples) });
      } else {
        await engine?.dispose();
        engine = undefined;
        self.postMessage({ id: data.id, ok: true });
      }
    } catch (error) {
      self.postMessage({ id: data.id, ok: false, error: error instanceof Error ? error.message : "Local transcription failed." });
    }
  })();
};
