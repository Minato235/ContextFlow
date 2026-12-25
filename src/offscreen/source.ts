import { meterLevel, sourceHealth } from "../services/audio/diagnostics";
import type { AudioSource, SourceSnapshot } from "../services/audio/types";
import { CLIP_DURATION_MS, TestClip } from "./preview";
import type { PcmChunk } from "../services/transcription/types";

interface MeterWindow {
  sequence: number;
  rms: number;
  firstFrameTime: number;
  endFrameTime: number;
  pcm: Float32Array;
}

export function downsamplePcm(pcm: Float32Array, inputRate: number, outputRate = 16_000): Float32Array {
  if (inputRate <= 0 || outputRate <= 0) throw new Error("Audio sample rates must be positive.");
  if (inputRate === outputRate) return pcm.slice();
  const outputLength = Math.max(0, Math.round(pcm.length * outputRate / inputRate));
  const output = new Float32Array(outputLength);
  for (let index = 0; index < outputLength; index++) {
    const position = Math.min(pcm.length - 1, Math.round(index * inputRate / outputRate));
    output[index] = pcm[position] ?? 0;
  }
  return output;
}

export class CapturedSource {
  private readonly track: MediaStreamTrack;
  private readonly input: MediaStreamAudioSourceNode;
  private readonly meter: AudioWorkletNode;
  private readonly startedAt = Date.now();
  private firstSampleAt: number | null = null;
  private lastSampleAt: number | null = null;
  private lastSampleClock = performance.now();
  private meterStartTime = 0;
  private level = 0;
  private paused = false;
  private meterConnected = true;
  private ended = "";
  private interruptions = 0;
  private lastInterruption: SourceSnapshot["lastInterruption"] = null;
  private previousState: SourceSnapshot["state"] = "listening";
  private clip?: TestClip;
  private transcriptBuffer: number[] = [];
  private transcriptResampleAccumulator = 0;
  private transcriptOverlapSamples = 0;
  private expectedSequence = 0;
  private flushAck?: () => void;
  missingWindows = 0;
  flushTimeouts = 0;

  constructor(
    readonly source: AudioSource,
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
    preview: boolean,
    private readonly onTranscriptChunk?: (chunk: PcmChunk) => void,
    private readonly sessionStartedAt = Date.now(),
  ) {
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState === "ended") throw new Error("The selected source has no live audio track.");
    this.track = track;
    this.meter = new AudioWorkletNode(context, "cueflick-capture-meter", { outputChannelCount: [1] });
    this.input = context.createMediaStreamSource(stream);
    this.meter.port.onmessage = ({ data }: MessageEvent<MeterWindow | { flushed: true }>) => {
      if ("flushed" in data) this.flushAck?.();
      else this.receiveMeter(data);
    };
    this.meter.connect(context.destination);
    this.input.connect(this.meter);
    if (source === "tab") this.input.connect(context.destination);
    track.addEventListener("ended", () => this.end(source === "tab"
      ? "Meeting tab closed or tab capture ended."
      : "Microphone disconnected or access was revoked."), { once: true });
    track.addEventListener("mute", () => this.snapshot());
    track.addEventListener("unmute", () => {
      this.lastSampleClock = performance.now();
      this.snapshot();
    });
    if (preview) this.clip = new TestClip(stream);
  }

  get live(): boolean {
    return !this.ended && this.track.readyState === "live";
  }

  get deviceId(): string | undefined {
    return this.track.getSettings().deviceId;
  }

  private receiveMeter(data: MeterWindow): void {
    this.missingWindows += Math.max(0, data.sequence - this.expectedSequence);
    this.expectedSequence = data.sequence + 1;
    if (this.paused || !this.live || this.track.muted || data.endFrameTime <= this.meterStartTime) return;
    const now = Date.now();
    const audioNow = this.context.currentTime;
    this.firstSampleAt ??= Math.max(this.startedAt, Math.round(now - (audioNow - data.firstFrameTime) * 1000));
    this.lastSampleAt = Math.min(now, Math.round(now - (audioNow - data.endFrameTime) * 1000));
    this.addTranscriptPcm(data.pcm);
    this.lastSampleClock = performance.now() - Math.max(0, (audioNow - data.endFrameTime) * 1000);
    this.level = meterLevel(data.rms);
    if (this.lastSampleAt - this.startedAt >= CLIP_DURATION_MS) this.clip?.finish();
  }

  private addTranscriptPcm(pcm: Float32Array): void {
    if (!this.onTranscriptChunk) return;
    for (const sample of pcm) {
      this.transcriptResampleAccumulator += 16_000 / this.context.sampleRate;
      if (this.transcriptResampleAccumulator >= 1) {
        this.transcriptBuffer.push(sample);
        this.transcriptResampleAccumulator -= 1;
      }
    }
    if (this.transcriptBuffer.length >= 16_000 * 3) {
      this.flushTranscript(true);
    }
  }

  setPaused(paused: boolean): void {
    if (!this.live || this.paused === paused) return;
    this.paused = paused;
    this.level = 0;
    if (paused) {
      this.clip?.finish();
      this.disconnectMeter();
      this.flushTranscript();
    } else {
      this.meterStartTime = this.context.currentTime;
      this.lastSampleClock = performance.now();
      this.input.connect(this.meter);
      this.meterConnected = true;
    }
    if (this.source === "microphone") this.track.enabled = !paused;
    this.snapshot();
  }

  end(reason: string): void {
    if (this.ended) return;
    this.flushTranscript();
    this.ended = reason;
    this.clip?.finish();
    this.input.disconnect();
    this.meter.disconnect();
    this.meter.port.close();
    this.stream.getTracks().forEach((track) => track.stop());
    this.snapshot();
  }

  dispose(): void {
    this.clip?.discard();
    this.end("Session ended.");
  }

  get preview(): Blob | undefined {
    return this.clip?.audio;
  }

  private disconnectMeter(): void {
    if (!this.meterConnected) return;
    this.input.disconnect(this.meter);
    this.meterConnected = false;
  }

  async finishAudio(): Promise<void> {
    if (this.live && !this.paused && this.context.state === "running") {
      this.disconnectMeter();
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          this.flushTimeouts++;
          resolve();
        }, 750);
        this.flushAck = () => {
          window.clearTimeout(timer);
          resolve();
        };
        this.meter.port.postMessage("FLUSH");
      });
      this.flushAck = undefined;
    }
    this.flushTranscript();
  }

  private flushTranscript(continueWithOverlap = false): void {
    if (this.transcriptBuffer.length <= this.transcriptOverlapSamples || this.lastSampleAt === null) {
      if (!continueWithOverlap) { this.transcriptBuffer = []; this.transcriptOverlapSamples = 0; }
      return;
    }
    this.onTranscriptChunk?.({
      source: this.source,
      overlapSamples: this.transcriptOverlapSamples,
      samples: new Float32Array(this.transcriptBuffer),
      capturedThrough: this.lastSampleAt,
      sessionEndMs: Math.max(0, this.lastSampleAt - this.sessionStartedAt),
    });
    const overlap = continueWithOverlap ? Math.min(5_120, this.transcriptBuffer.length) : 0;
    this.transcriptBuffer = overlap ? this.transcriptBuffer.slice(-overlap) : [];
    this.transcriptOverlapSamples = overlap;
  }

  snapshot(): SourceSnapshot {
    const health = sourceHealth({
      paused: this.paused,
      ended: this.ended,
      muted: this.track.muted,
      contextRunning: this.context.state === "running",
      elapsedSinceSample: performance.now() - this.lastSampleClock,
    });
    if (health.state !== this.previousState && (health.state === "interrupted" || (health.state === "ended" && this.ended !== "Session ended."))) {
      this.interruptions += 1;
      this.lastInterruption = { at: Date.now(), detail: health.diagnostic };
    }
    this.previousState = health.state;
    return {
      ...health,
      source: this.source,
      level: health.state === "listening" ? this.level : 0,
      startedAt: this.startedAt,
      firstSampleAt: this.firstSampleAt,
      lastSampleAt: this.lastSampleAt,
      interruptions: this.interruptions,
      lastInterruption: this.lastInterruption,
      clip: this.clip?.state ?? "off",
    };
  }
}
