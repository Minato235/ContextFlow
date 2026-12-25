export const CLIP_DURATION_MS = 10_000;
const MAX_CLIP_BYTES = 2 * 1024 * 1024;

export class TestClip {
  private recorder?: MediaRecorder;
  private timer?: number;
  private chunks: Blob[] = [];
  private bytes = 0;
  private discarded = false;
  private clip?: Blob;

  constructor(stream: MediaStream) {
    try {
      const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64_000 });
      this.recorder = recorder;
      recorder.ondataavailable = ({ data }) => {
        if (this.discarded || !data.size) return;
        if (this.bytes + data.size > MAX_CLIP_BYTES) {
          this.discard();
          return;
        }
        this.bytes += data.size;
        this.chunks.push(data);
      };
      recorder.onstop = () => {
        if (!this.discarded && this.bytes) this.clip = new Blob(this.chunks, { type: recorder.mimeType });
        this.chunks = [];
        this.recorder = undefined;
      };
      recorder.onerror = () => this.discard();
      recorder.start(500);
      this.timer = window.setTimeout(() => this.finish(), CLIP_DURATION_MS);
    } catch {
      this.discard();
    }
  }

  get state(): "collecting" | "ready" | "unavailable" {
    if (this.clip) return "ready";
    return this.recorder && !this.discarded ? "collecting" : "unavailable";
  }

  get audio(): Blob | undefined {
    return this.clip;
  }

  finish(): void {
    window.clearTimeout(this.timer);
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
  }

  discard(): void {
    this.discarded = true;
    this.clip = undefined;
    this.chunks = [];
    this.finish();
  }
}
