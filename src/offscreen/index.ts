import { microphoneError } from "../services/audio/diagnostics";
import type { AudioSource, CaptureSnapshot, OffscreenCommand, OffscreenResponse } from "../services/audio/types";
import { CapturedSource } from "./source";
import { LocalWhisperService } from "./transcription";
import { hasAudibleSpeech } from "./speech";
import { removeOverlappingPrefix } from "./stitch";
import { modelLabel, transcriptionModel } from "../services/transcription/models";
import type { PcmChunk, TranscriptSnapshot } from "../services/transcription/types";

let context: AudioContext | undefined;
let sources: CapturedSource[] = [];
let meetingTab: number | undefined;
let paused = false;
let startup = false;
let watchdog: number | undefined;
let playback: { element: HTMLAudioElement; url: string } | undefined;
let whisper: LocalWhisperService | undefined;
let transcript: TranscriptSnapshot = { state: "loading", progress: 0, message: "Local transcription will start with the session.", segments: [] };
let chunkQueue: PcmChunk[] = [];
let drain: Promise<void> | undefined;
let pcmSamples = 0;
let decodedChunks = 0;
let droppedChunks = 0;
let processingErrors = 0;
let lastLatencyMs: number | null = null;
let lastInferenceMs: number | null = null;
const lastSegments: Partial<Record<AudioSource, { text: string; endMs: number }>> = {};

function onWhisperProgress(progress: number, message: string): void {
  transcript = { ...transcript, state: progress >= 100 ? "ready" : "loading", progress, message };
}

async function processTranscriptQueue(): Promise<void> {
  try {
    if (!whisper) throw new Error("Local transcription is not initialized.");
    await whisper.initialise();
    while (chunkQueue.length) {
      const chunk = chunkQueue.shift()!;
      const inferenceStarted = performance.now();
      const segments = hasAudibleSpeech(chunk.samples.subarray(chunk.overlapSamples))
        ? await whisper.transcribe(chunk.samples) : [];
      lastInferenceMs = Math.round(performance.now() - inferenceStarted);
      lastLatencyMs = Math.max(0, Date.now() - chunk.capturedThrough);
      decodedChunks++;
      if (segments.length) {
        const offset = Math.max(0, chunk.sessionEndMs - Math.round(chunk.samples.length / 16));
        const previous = lastSegments[chunk.source];
        const next = segments.map((segment) => {
          const startMs = offset + segment.startMs;
          const rawText = segment.text;
          const text = previous && chunk.overlapSamples > 0 && previous.endMs >= startMs
            ? removeOverlappingPrefix(previous.text, rawText) : rawText;
          return { ...segment, text, rawText, source: chunk.source, capturedThrough: chunk.capturedThrough,
            startMs, endMs: offset + segment.endMs };
        });
        const latest = next[next.length - 1];
        lastSegments[chunk.source] = { text: segments[segments.length - 1].text, endMs: latest.endMs };
        transcript = { ...transcript, segments: [...transcript.segments, ...next] };
      }
      // Yield to capture messages and controls even while a slow model has a backlog.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  } catch (error) {
    transcript = {
      ...transcript,
      state: "error",
      message: error instanceof Error ? error.message : "Local transcription failed.",
    };
    processingErrors++;
    droppedChunks += chunkQueue.length;
    chunkQueue = [];
  }
}

function enqueueTranscriptChunk(chunk: PcmChunk): void {
  pcmSamples += chunk.samples.length - chunk.overlapSamples;
  if (transcript.state === "error") {
    droppedChunks++;
    return;
  }
  chunkQueue.push(chunk);
  drain ??= processTranscriptQueue().finally(() => { drain = undefined; });
}

function snapshot(): CaptureSnapshot | null {
  return sources.length || transcript.segments.length || transcript.state === "error"
    ? { sources: sources.map((source) => source.snapshot()), paused, transcript: {
      ...transcript, diagnostics: {
        pcmSamples, decodedChunks, droppedChunks, queuedChunks: chunkQueue.length,
        missingWindows: sources.reduce((total, source) => total + source.missingWindows, 0),
        flushTimeouts: sources.reduce((total, source) => total + source.flushTimeouts, 0),
        processingErrors, lastLatencyMs, lastInferenceMs,
      },
    } }
    : null;
}

function stopPlayback(): void {
  if (!playback) return;
  playback.element.pause();
  playback.element.removeAttribute("src");
  URL.revokeObjectURL(playback.url);
  playback = undefined;
}

async function stop(): Promise<CaptureSnapshot | null> {
  window.clearInterval(watchdog);
  stopPlayback();
  try {
    await Promise.all(sources.map((source) => source.finishAudio()));
    for (const source of sources) source.dispose();
    await drain;
    return snapshot();
  } finally {
    for (const source of sources) source.dispose();
    await whisper?.dispose();
    whisper = undefined;
    sources = [];
    meetingTab = undefined;
    paused = false;
    const previousContext = context;
    context = undefined;
    await previousContext?.close();
  }
}

async function openMicrophone(): Promise<MediaStream> {
  try {
    const permission = await navigator.permissions.query({ name: "microphone" }).catch(() => undefined);
    if (permission?.state === "denied") throw new DOMException("Microphone permission denied.", "NotAllowedError");
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    throw new Error(microphoneError(error));
  }
}

async function openTab(streamId: string): Promise<MediaStream> {
  // Chrome uses these prefixed constraints to redeem a tabCapture stream ID.
  const audio = { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: audio as MediaTrackConstraints, video: false });
  } catch (error) {
    const detail = error instanceof Error ? ` Chrome reported: ${error.message}` : "";
    throw new Error(`Could not open meeting tab audio. Return to the meeting tab and retry, or turn off tab audio to use your microphone.${detail}`);
  }
}

async function start(command: Extract<OffscreenCommand, { type: "START" }>): Promise<void> {
  if (context || startup) throw new Error("An audio session is already open.");
  startup = true;
  const sessionStartedAt = Date.now();
  pcmSamples = decodedChunks = droppedChunks = processingErrors = 0;
  lastLatencyMs = lastInferenceMs = null;
  delete lastSegments.microphone;
  delete lastSegments.tab;
  const model = transcriptionModel(command.model);
  transcript = { model, state: "loading", progress: 0, message: `Loading ${modelLabel(model)}…`, segments: [] };
  whisper = new LocalWhisperService(onWhisperProgress, model);
  const streams: MediaStream[] = [];
  try {
    const audio = new AudioContext();
    context = audio;
    await audio.audioWorklet.addModule(chrome.runtime.getURL("scripts/audio-meter.js"));
    await audio.resume();
    if (command.tab) {
      const stream = await openTab(command.tab.streamId);
      streams.push(stream);
      meetingTab = command.tab.id;
      // Restore playback immediately, even if microphone acquisition is still pending.
      sources.push(new CapturedSource("tab", stream, audio, command.preview, enqueueTranscriptChunk, sessionStartedAt));
    }
    if (command.microphone) {
      const stream = await openMicrophone();
      streams.push(stream);
      sources.push(new CapturedSource("microphone", stream, audio, command.preview, enqueueTranscriptChunk, sessionStartedAt));
    }
    void whisper.initialise().catch((error: unknown) => {
      if (transcript.state === "error") return;
      processingErrors++;
      transcript = {
        ...transcript,
        state: "error",
        progress: 0,
        message: error instanceof Error ? error.message : "Local transcription failed.",
        segments: [],
      };
    });
    watchdog = window.setInterval(() => { snapshot(); }, 500);
  } catch (error) {
    for (const stream of streams) stream.getTracks().forEach((track) => track.stop());
    await stop();
    throw error;
  } finally {
    startup = false;
  }
}

navigator.mediaDevices.addEventListener("devicechange", () => {
  const microphone = sources.find((source) => source.source === "microphone" && source.live);
  const deviceId = microphone?.deviceId;
  if (!microphone || !deviceId || deviceId === "default") return;
  void navigator.mediaDevices.enumerateDevices().then((devices) => {
    if (devices.some((device) => device.kind === "audioinput" && device.deviceId === deviceId)) return;
    if (sources.includes(microphone)) microphone.end("Microphone disconnected or access was revoked.");
  }).catch(() => {});
});

async function playClip(source: AudioSource): Promise<void> {
  const blob = sources.find((entry) => entry.source === source)?.preview;
  if (!blob) throw new Error("No test clip is ready for this source.");
  stopPlayback();
  const url = URL.createObjectURL(blob);
  const element = new Audio(url);
  playback = { element, url };
  element.addEventListener("ended", () => {
    if (playback?.element === element) stopPlayback();
  }, { once: true });
  try {
    await element.play();
  } catch {
    if (playback?.element === element) stopPlayback();
    throw new Error("Chrome could not play the temporary test clip.");
  }
}

async function handle(command: OffscreenCommand): Promise<OffscreenResponse> {
  switch (command.type) {
    case "START":
      await start(command);
      break;
    case "PAUSE":
      if (!context) throw new Error("Audio capture is no longer open.");
      paused = true;
      stopPlayback();
      // Drain worklet audio already captured before disabling each source.
      await Promise.all(sources.map((source) => source.finishAudio()));
      sources.forEach((source) => source.setPaused(true));
      break;
    case "RESUME":
      if (!context || !sources.some((source) => source.live)) throw new Error("No audio source is still connected. End this session and start again.");
      await context.resume();
      sources.forEach((source) => source.setPaused(false));
      paused = false;
      break;
    case "END":
      return { ok: true, capture: await stop() };
    case "TAB_CLOSED":
      if (meetingTab === command.tabId) sources.find((source) => source.source === "tab")?.end("Meeting tab closed.");
      break;
    case "PLAY_CLIP":
      await playClip(command.source);
      break;
  }
  return { ok: true, capture: snapshot() };
}

chrome.runtime.onMessage.addListener((message, sender, respond: (response: OffscreenResponse) => void) => {
  if (sender.id !== chrome.runtime.id || message?.target !== "audio-offscreen") return false;
  if (message.command?.type === "STATUS") {
    respond({ ok: true, capture: snapshot() });
    return false;
  }
  let responded = false;
  const respondOnce = (response: OffscreenResponse): void => {
    if (responded) return;
    responded = true;
    respond(response);
  };
  void handle(message.command).then(respondOnce, (error: unknown) => {
    respondOnce({ ok: false, error: error instanceof Error ? error.message : "Audio capture failed." });
  });
  return true;
});
