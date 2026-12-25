import { modelLabel, type TranscriptionModel } from "../services/transcription/models";
import type { TranscriptSegment, TranscriptionService } from "../services/transcription/types";

type WhisperPipeline = ((
  audio: Float32Array,
  options?: { sampling_rate?: number; return_timestamps?: boolean; language?: string; task?: string },
) => Promise<{ text: string; chunks?: Array<{ timestamp?: [number | null, number | null]; text: string }> }>) & { dispose?: () => Promise<void> };

export function normalizeTranscriptText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export class WhisperEngine implements TranscriptionService {
  private pipeline?: WhisperPipeline;
  private loading?: Promise<void>;
  private progress = 0;
  private segmentIndex = 0;

  constructor(private readonly onProgress: (progress: number, message: string) => void, private readonly model: TranscriptionModel, private readonly paths: { models: string; mjs: string; wasm: string }) {}

  async initialise(): Promise<void> {
    this.loading ??= this.load();
    return this.loading;
  }

  private async load(): Promise<void> {
    this.onProgress(5, `Loading ${modelLabel(this.model)}…`);
    try {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      env.localModelPath = this.paths.models;
      env.useBrowserCache = false;
      env.useWasmCache = false;
      const onnx = env.backends.onnx as unknown as {
        wasm: {
          numThreads?: number;
          proxy?: boolean;
          wasmPaths?: { mjs: string; wasm: string };
        };
      };
      // Transformers exposes a shallow copy of ORT's environment. Mutate the
      // shared WASM settings so ORT itself sees the extension resource URLs.
      Object.assign(onnx.wasm, {
        numThreads: 1,
        proxy: false,
        wasmPaths: {
          mjs: this.paths.mjs,
          wasm: this.paths.wasm,
        },
      });
      const transcriber = await pipeline(
        "automatic-speech-recognition",
        `Xenova/whisper-${this.model}.en`,
        {
          dtype: "q8",
          device: "wasm",
          progress_callback: (event: { status?: string; progress?: number }) => {
            if (typeof event.progress === "number") {
              this.progress = Math.max(this.progress, Math.min(95, 5 + event.progress * 0.9));
              this.onProgress(this.progress, `Loading ${modelLabel(this.model)}…`);
            } else if (event.status === "done") {
              this.onProgress(95, "Preparing local speech recognition…");
            }
          },
        },
      );
      this.pipeline = transcriber as unknown as WhisperPipeline;
      this.progress = 100;
      this.onProgress(100, `${modelLabel(this.model)} ready.`);
    } catch (error) {
      throw new Error(error instanceof Error
        ? `Could not load local transcription: ${error.message}`
        : "Could not load the local transcription model.");
    }
  }

  async transcribe(chunk: Float32Array | AudioData | Blob): Promise<TranscriptSegment[]> {
    if (!(chunk instanceof Float32Array)) throw new Error("Local Whisper requires a PCM audio chunk.");
    if (!this.pipeline) await this.initialise();
    const output = await this.pipeline!(chunk, {
      sampling_rate: 16_000,
      return_timestamps: false,
    });
    const text = normalizeTranscriptText(output.text);
    if (!text) return [];
    return [{
      id: `whisper-${Date.now()}-${this.segmentIndex++}`,
      text,
      startMs: 0,
      endMs: Math.round(chunk.length / 16),
      isFinal: true,
    }];
  }

  async dispose(): Promise<void> {
    await this.loading?.catch(() => {});
    await this.pipeline?.dispose?.();
    this.pipeline = undefined;
  }
}
