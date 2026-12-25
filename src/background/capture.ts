import { transcriptionModel, type TranscriptionModel } from "../services/transcription/models";
import type {
  CaptureSnapshot, CaptureUiState, DesktopRequest, OffscreenCommand, OffscreenResponse,
} from "../services/audio/types";
import type { SessionCommand, SessionState } from "../shared/session";
import { dispatchSessionCommand, loadSessionState } from "./session-store";

const OFFSCREEN = "offscreen.html";
const ARM_KEY = "contextflow.capture.arm";
const ERROR_KEY = "contextflow.capture.error";
const TRANSCRIPT_KEY = "contextflow.capture.last";
const TRANSCRIPT_LOCAL_KEY = "contextflow.transcript.v1";
const ARM_MS = 120_000;

interface ArmedTab {
  preview: boolean;
  model: TranscriptionModel;
  tabId: number;
  expiresAt: number;
}

let operation: Promise<unknown> = Promise.resolve();
let starting = false;
let armedMemory: ArmedTab | undefined;
let lastCapture: CaptureSnapshot | undefined;
let lastPersistedTranscript = "";

export function serializeCapture<T>(task: () => Promise<T>): Promise<T> {
  const result = operation.then(task);
  operation = result.catch(() => {});
  return result;
}

async function armedTab(): Promise<ArmedTab | undefined> {
  if (armedMemory && armedMemory.expiresAt > Date.now()) return armedMemory;
  const result = await chrome.storage.session.get(ARM_KEY);
  const armed = result[ARM_KEY] as ArmedTab | undefined;
  return armed && armed.expiresAt > Date.now() ? armed : undefined;
}

async function clearRequest(): Promise<void> {
  armedMemory = undefined;
  await chrome.storage.session.remove([ARM_KEY, ERROR_KEY]);
}

async function rememberCapture(capture: CaptureSnapshot | null): Promise<void> {
  if (!capture) return;
  lastCapture = capture;
  // Source meters change many times a second; do not rewrite the entire
  // transcript to storage on every status poll.
  const key = JSON.stringify([capture.transcript.state, capture.transcript.progress,
    capture.transcript.message, capture.transcript.segments.map((segment) => [segment.id, segment.text, segment.isFinal])]);
  if (key === lastPersistedTranscript) return;
  await Promise.all([
    chrome.storage.session.set({ [TRANSCRIPT_KEY]: capture }),
    chrome.storage.local.set({ [TRANSCRIPT_LOCAL_KEY]: capture.transcript }),
  ]);
  lastPersistedTranscript = key;
}

async function recallCapture(): Promise<CaptureSnapshot | null> {
  if (!lastCapture) {
    const [sessionStored, localStored] = await Promise.all([
      chrome.storage.session.get(TRANSCRIPT_KEY),
      chrome.storage.local.get(TRANSCRIPT_LOCAL_KEY),
    ]);
    lastCapture = sessionStored[TRANSCRIPT_KEY] as CaptureSnapshot | undefined;
    if (lastCapture?.transcript) {
      const localTranscript = localStored[TRANSCRIPT_LOCAL_KEY];
      if (localTranscript && typeof localTranscript === "object") {
        lastCapture = { ...lastCapture, transcript: localTranscript as CaptureSnapshot["transcript"] };
      }
    }
  }
  return lastCapture ?? null;
}

async function hasOffscreen(): Promise<boolean> {
  return (await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN)],
  })).length > 0;
}

async function sendOffscreen(command: OffscreenCommand) {
  const result = await chrome.runtime.sendMessage({ target: "audio-offscreen", command }) as OffscreenResponse;
  if (!result?.ok) throw new Error(result?.error ?? "Audio capture is unavailable.");
  return result.capture;
}

async function closeOffscreen(): Promise<void> {
  if (await hasOffscreen()) await chrome.offscreen.closeDocument();
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: "Keep the microphone and meeting tab connected when the side panel closes.",
  });
}

async function badge(status: SessionState["status"]): Promise<void> {
  const text = status === "running" ? "REC" : status === "paused" ? "II" : "";
  await chrome.action.setBadgeText({ text }).catch(() => {});
}

function requestTabStream(tabId: number): Promise<{ id: number; streamId: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chrome did not respond to the tab audio request.")), 5_000);
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (streamId) => {
      clearTimeout(timer);
      const error = chrome.runtime.lastError;
      if (error || !streamId) reject(new Error(error?.message ?? "Chrome returned no tab audio stream."));
      else resolve({ id: tabId, streamId });
    });
  });
}

async function start(preview: boolean, model: TranscriptionModel, tab?: { id: number; streamId: string }): Promise<void> {
  starting = true;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await clearRequest();
    await ensureOffscreen();
    await Promise.race([
      sendOffscreen({ type: "START", microphone: true, preview, model, tab }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Audio startup timed out. Check microphone permissions and try again.")), 12_000);
      }),
    ]);
    lastCapture = undefined;
    lastPersistedTranscript = "";
    await Promise.all([
      chrome.storage.session.remove(TRANSCRIPT_KEY),
      chrome.storage.local.remove(TRANSCRIPT_LOCAL_KEY),
    ]);
    await dispatchSessionCommand({ type: "START", capture: true });
    await badge("running");
  } catch (error) {
    await closeOffscreen();
    throw error;
  } finally {
    clearTimeout(timeout);
    starting = false;
  }
}

export async function captureView(): Promise<CaptureUiState> {
  const [armed, info, exists] = await Promise.all([
    armedTab(), chrome.storage.session.get(ERROR_KEY), hasOffscreen(),
  ]);
  let statusError = "";
  const live = exists && !starting
    ? await sendOffscreen({ type: "STATUS" }).catch(async (error: unknown) => {
      if (await hasOffscreen()) {
        statusError = error instanceof Error ? error.message : "Audio status is unavailable.";
      }
      return null;
    })
    : null;
  // Storage errors must not prevent the panel receiving the live snapshot.
  if (live) await rememberCapture(live).catch((error: unknown) => {
    console.warn("Could not persist the latest transcript snapshot", error);
  });
  return {
    waitingForTab: Boolean(armed),
    starting,
    error: statusError || (typeof info[ERROR_KEY] === "string" ? info[ERROR_KEY] : ""),
    capture: live ?? await recallCapture(),
  };
}

export async function getSession(): Promise<SessionState> {
  const state = await loadSessionState();
  if (state.capture && (state.status === "running" || state.status === "paused") && !(await hasOffscreen())) {
    await chrome.storage.session.set({ [ERROR_KEY]: "Audio capture was interrupted. Start a new session to reconnect." });
    await badge("ended");
    return dispatchSessionCommand({ type: "END" });
  }
  return state;
}

export async function captureCommand(message: DesktopRequest): Promise<CaptureUiState> {
  switch (message.type) {
    case "CANCEL_CAPTURE":
      await clearRequest();
      break;
    case "START_CAPTURE": {
      const state = await getSession();
      if (state.status === "running" || state.status === "paused") throw new Error("End the current session before starting audio capture.");
      const { preview, tabId } = message;
      const model = transcriptionModel(message.model);
      if (tabId === undefined) {
        await start(preview, model);
      } else {
        if (!(await chrome.tabs.get(tabId)).active) throw new Error("Switch to your meeting tab before starting.");
        await startWithTab(preview, model, tabId);
      }
      break;
    }
    case "PLAY_CLIP":
      await sendOffscreen({ type: "PLAY_CLIP", source: message.source });
      break;
  }
  return captureView();
}

async function startWithTab(preview: boolean, model: TranscriptionModel, tabId: number, confirmed = false): Promise<void> {
  starting = true;
  try {
    // The toolbar click that opened the panel may already have granted
    // activeTab. Prepare the consumer before requesting the short-lived ID.
    await ensureOffscreen();
    const tab = await requestTabStream(tabId).catch(() => null);
    if (tab) {
      await start(preview, model, tab);
      return;
    }
    await closeOffscreen();
    if (confirmed) {
      throw new Error("Chrome could not capture this tab. Check that it is a regular web page and no other extension is capturing it, or turn off tab audio and try again.");
    }
    const pending: ArmedTab = { preview, model, tabId, expiresAt: Date.now() + ARM_MS };
    await clearRequest();
    armedMemory = pending;
    await chrome.storage.session.set({ [ARM_KEY]: pending });
  } finally {
    starting = false;
  }
}

export async function beginArmedCapture(tabId?: number): Promise<void> {
  const pending = await armedTab();
  if (!pending || pending.tabId !== tabId) return;
  await clearRequest();
  const state = await getSession();
  if (state.status === "running" || state.status === "paused") return;
  try {
    await startWithTab(pending.preview === true, transcriptionModel(pending.model), pending.tabId, true);
  } catch (error) {
    await closeOffscreen();
    await chrome.storage.session.set({ [ERROR_KEY]: error instanceof Error ? error.message : "Could not start audio capture." });
  }
}

export async function tabClosed(tabId: number): Promise<void> {
  const pending = await armedTab();
  if (pending?.tabId === tabId) {
    await clearRequest();
    await chrome.storage.session.set({ [ERROR_KEY]: "The selected meeting tab was closed. Switch to another tab or start with microphone only." });
  }
  if (await hasOffscreen()) await sendOffscreen({ type: "TAB_CLOSED", tabId });
}

export async function sessionCommand(command: SessionCommand): Promise<SessionState> {
  if (command.type === "UPDATE_PROMPT") return dispatchSessionCommand(command);
  const state = await getSession();
  if (command.type === "START") {
    if (state.status === "running" || state.status === "paused") return state;
    await clearRequest();
    return dispatchSessionCommand({ type: "START" });
  }
  if (!state.capture || state.status === "idle" || state.status === "ended") return dispatchSessionCommand(command);
  if (command.type === "END") {
    // Closing the owner stops all tracks, even if its message listener has failed.
    try {
      const finalCapture = await sendOffscreen({ type: "END" });
      await rememberCapture(finalCapture);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The audio document did not respond.";
      await chrome.storage.session.set({ [ERROR_KEY]: `Could not finalize transcription. ${detail}` });
    } finally {
      await closeOffscreen();
    }
  } else {
    await sendOffscreen({ type: command.type });
  }
  const next = await dispatchSessionCommand(command);
  await badge(next.status);
  return next;
}
