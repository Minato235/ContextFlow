// This entry runs in AudioWorkletGlobalScope, outside the document event loop.
declare const currentTime: number;
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class CaptureMeter extends AudioWorkletProcessor {
  private sequence = 0;
  private endFrameTime = 0;
  private energy = 0;
  private samples = 0;
  private nextReport = 0;
  private firstFrameTime = 0;
  private pcm = new Float32Array(0);

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === "FLUSH") {
        this.report();
        this.port.postMessage({ flushed: true });
      }
    };
  }

  private report(): void {
    if (!this.samples) return;
    this.port.postMessage({
      sequence: this.sequence++,
      rms: Math.sqrt(this.energy / this.samples),
      firstFrameTime: this.firstFrameTime,
      endFrameTime: this.endFrameTime,
      pcm: this.pcm,
    }, [this.pcm.buffer]);
    this.energy = 0;
    this.samples = 0;
    this.pcm = new Float32Array(0);
    this.nextReport = this.endFrameTime + 0.08;
  }

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0];
    if (!channels?.[0]?.length) return true;
    if (!this.samples) this.firstFrameTime = currentTime;
    for (const channel of channels) {
      for (const sample of channel) this.energy += sample * sample;
      this.samples += channel.length;
    }
    const combined = new Float32Array(this.pcm.length + channels[0].length);
    combined.set(this.pcm);
    combined.set(channels[0], this.pcm.length);
    this.pcm = combined;
    this.endFrameTime = currentTime + channels[0].length / sampleRate;
    if (this.endFrameTime >= this.nextReport) this.report();
    // The analysis branch emits silence. Tab monitoring uses a separate connection.
    return true;
  }
}

registerProcessor("cueflick-capture-meter", CaptureMeter);
