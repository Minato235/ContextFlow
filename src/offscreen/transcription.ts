import type { TranscriptionModel } from "../services/transcription/models";
import type { TranscriptSegment, TranscriptionService } from "../services/transcription/types";

interface WorkerResponse {
  id?: number;
  type?: "progress";
  progress?: number;
  message?: string;
  ok?: boolean;
  error?: string;
  segments?: TranscriptSegment[];
}

/** The dedicated worker keeps inference away from capture and panel event loops. */
export class LocalWhisperService implements TranscriptionService {
  private worker?: Worker;
  private loading?: Promise<void>;
  private nextId = 0;
  private pending = new Map<number, { resolve: (value: WorkerResponse) => void; reject: (error: Error) => void }>();

  constructor(
    private readonly onProgress: (progress: number, message: string) => void,
    private readonly model: TranscriptionModel = "tiny",
    private readonly timeouts: { initialisationMs: number; transcribeMs: number } = {
      initialisationMs: 180_000,
      transcribeMs: 45_000,
    },
  ) {}

  private recreateWorker(): void {
    this.worker?.terminate();
    this.pending.forEach(({ reject }) => reject(new Error("Local transcription worker was stopped.")));
    this.pending.clear();
    this.worker = new Worker(chrome.runtime.getURL("scripts/transcription-worker.js"), { type: "module" });
  }

  private bindWorker(): void {
    const worker = this.worker;
    if (!worker) return;
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (data.type === "progress") {
        this.onProgress(data.progress ?? 0, data.message ?? "Preparing local transcription…");
        return;
      }
      if (data.id === undefined) return;
      const pending = this.pending.get(data.id);
      if (!pending) return;
      this.pending.delete(data.id);
      if (data.ok) pending.resolve(data);
      else pending.reject(new Error(data.error ?? "Local transcription failed."));
    };
    worker.onerror = () => {
      const error = new Error("Local transcription worker failed.");
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
      this.worker?.terminate();
      this.worker = undefined;
    };
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(chrome.runtime.getURL("scripts/transcription-worker.js"), { type: "module" });
    }
    this.bindWorker();
    return this.worker;
  }

  private request(
    message: Record<string, unknown>,
    timeoutMs: number,
    timeoutMessage: string,
  ): Promise<WorkerResponse> {
    const worker = this.ensureWorker();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const pending = {
        resolve: (response: WorkerResponse) => {
          if (timer) clearTimeout(timer);
          resolve(response);
        },
        reject: (error: Error) => {
          if (timer) clearTimeout(timer);
          reject(error);
        },
      };
      this.pending.set(id, pending);
      timer = setTimeout(() => {
        this.pending.delete(id);
        const error = new Error(timeoutMessage);
        reject(error);
        this.recreateWorker();
      }, timeoutMs);
      try { worker.postMessage({ ...message, id }); }
      catch (error) {
        if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error("Local transcription worker request failed."));
        this.recreateWorker();
      }
    });
  }

  initialise(): Promise<void> {
    if (!this.loading) {
      this.loading = this.load().catch((error) => {
        this.loading = undefined;
        throw error;
      });
    }
    return this.loading;
  }

  private async load(): Promise<void> {
    await this.request({ type: "init", model: this.model, paths: {
      models: chrome.runtime.getURL("models/"),
      mjs: chrome.runtime.getURL("onnx/ort-wasm-simd-threaded.asyncify.mjs"),
      wasm: chrome.runtime.getURL("onnx/ort-wasm-simd-threaded.asyncify.wasm"),
    } }, this.timeouts.initialisationMs,
    "Local Whisper initialisation timed out. The worker was stopped; no further retry will run.");
  }

  async transcribe(chunk: Float32Array | AudioData | Blob): Promise<TranscriptSegment[]> {
    if (!(chunk instanceof Float32Array)) throw new Error("Local Whisper requires a PCM audio chunk.");
    await this.initialise();
    return (await this.request({ type: "transcribe", samples: chunk }, this.timeouts.transcribeMs,
      "Local Whisper transcription timed out. The worker was stopped; no further retry will run.")).segments ?? [];
  }

  async dispose(): Promise<void> {
    try {
      await this.loading?.catch(() => {});
      if (this.worker && this.pending.size === 0) await this.request({ type: "dispose" }, this.timeouts.transcribeMs,
        "Local Whisper worker shutdown timed out.").catch(() => {});
    } finally {
      this.worker?.terminate();
      this.worker = undefined;
    }
  }
}
