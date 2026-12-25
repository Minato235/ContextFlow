import "./styles.css";
import { CHATGPT_CONNECTION_KEY } from "../services/ai/chatgpt";
import { ArrowLeft, ChevronDown, Copy, MessageSquareText, NotebookPen, Palette, Pause, Play, Settings2, Square, createIcons } from "lucide";
import { animateButton, animateTranscriptEntry, bindLiveMotion } from "./motion";
import { createCapturePanel } from "./capture";
import { setupAppearance } from "./appearance";
import { endedTranscriptEmptyState, formatTranscript, shouldConfirmNewSession, SIMULATION_SEGMENTS, transcriptParagraphs } from "./transcript";
import {
  SESSION_STORAGE_KEY,
  createInitialSessionState,
  formatElapsedTime,
  getElapsedMs,
  isSessionState,
  type RuntimeMessage,
  type RuntimeResponse,
  type SessionCommand,
  type SessionState,
} from "../shared/session";

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing required element: #${id}`);
  return element as T;
}

const elements = {
  session: getElement<HTMLElement>("session"),
  orb: getElement<HTMLDivElement>("voice-orb"),
  statusIndicator: getElement<HTMLSpanElement>("status-indicator"),
  statusLabel: getElement<HTMLSpanElement>("status-label"),
  modeLabel: getElement<HTMLSpanElement>("session-mode-label"),
  timer: getElement<HTMLTimeElement>("session-timer"),
  startButton: getElement<HTMLButtonElement>("start-button"),
  pauseButton: getElement<HTMLButtonElement>("pause-button"),
  endButton: getElement<HTMLButtonElement>("end-button"),
  prompt: getElement<HTMLTextAreaElement>("custom-prompt"),
  characterCount: getElement<HTMLSpanElement>("character-count"),
  saveState: getElement<HTMLSpanElement>("save-state"),
  transcript: getElement<HTMLDivElement>("transcript"),
  copyTranscript: getElement<HTMLButtonElement>("copy-transcript"),
  copyStatus: getElement<HTMLSpanElement>("copy-status"),
  liveLatency: getElement<HTMLParagraphElement>("live-latency"),
  context: getElement<HTMLDetailsElement>("meeting-context"),
  contextBody: getElement<HTMLDivElement>("context-body"),
  transcriptShell: getElement<HTMLDivElement>("transcript-shell"),
  whatToSay: getElement<HTMLButtonElement>("what-to-say"),
  whatToSayStatus: getElement<HTMLElement>("what-to-say-status"),
  chatGptConnect: getElement<HTMLButtonElement>("chatgpt-connect"),
  chatGptStatus: getElement<HTMLElement>("chatgpt-status"),
  chatGptTest: getElement<HTMLButtonElement>("chatgpt-test"),
  chatGptContinuousDraft: getElement<HTMLInputElement>("chatgpt-continuous-draft"),
};

let sessionState = createInitialSessionState();
let saveStateTimer: number | undefined;
let copyStatusTimer: number | undefined;
let promptRevision = 0;
let initialised = false;
let renderedStatus: SessionState["status"] = "idle";
let renderedSessionId: SessionState["id"] = null;
let renderedTranscriptKey = "";
let chatGptConnected = false;
const syncLiveMotion = bindLiveMotion(elements.statusIndicator, elements.orb);
const capture = createCapturePanel(() => {
  render();
});

async function sendMessage(message: RuntimeMessage): Promise<SessionState> {
  const response = (await chrome.runtime.sendMessage(message)) as RuntimeResponse;
  if (!response.ok) throw new Error(response.error);
  return response.state;
}

async function dispatch(command: SessionCommand): Promise<void> {
  const focusedControl = document.activeElement;
  setControlsBusy(true);
  renderControls();
  try {
    sessionState = await sendMessage({ type: "SESSION_COMMAND", command });
    render();
  } catch (error) {
    capture.showError(error);
  } finally {
    setControlsBusy(false);
    renderControls();
    if (focusedControl instanceof HTMLButtonElement && document.activeElement === document.body) {
      const nextControl = elements.startButton.hidden ? elements.pauseButton : elements.startButton;
      (focusedControl.hidden ? nextControl : focusedControl).focus();
    }
  }
}

function setControlsBusy(isBusy: boolean): void {
  elements.startButton.dataset.busy = String(isBusy);
  elements.pauseButton.dataset.busy = String(isBusy);
  elements.endButton.dataset.busy = String(isBusy);
}

function isBusy(): boolean {
  return elements.startButton.dataset.busy === "true";
}

function render(): void {
  renderStatus();
  renderControls();
  renderTimer();
  renderPrompt();
  renderTranscript();
  const hasTranscript = copyableSegments().some((segment) => segment.text.trim());
  elements.copyTranscript.disabled = !hasTranscript;
  elements.copyTranscript.title = hasTranscript ? "Copy transcript" : "Copy All is available after speech is transcribed";
  elements.copyTranscript.setAttribute("aria-label", hasTranscript ? "Copy All transcript" : "Copy All unavailable: no transcript text");
  elements.whatToSay.disabled = !hasTranscript;
  elements.whatToSay.title = !hasTranscript
    ? "What to Say is available after speech is transcribed"
    : chatGptConnected
      ? "Prepare a What to Say prompt for the connected ChatGPT tab"
      : "Prepare a What to Say prompt in an open ChatGPT tab";
  elements.whatToSay.setAttribute("aria-label", elements.whatToSay.disabled
    ? "What to Say unavailable: no transcript text"
    : "What to Say");
  elements.whatToSayStatus.textContent = chatGptConnected ? "ChatGPT ready" : "Use ChatGPT";
  const active = sessionState.status === "running" || sessionState.status === "paused";
  const workspaceView = getElement<HTMLElement>("workspace-view");
  if (!active && workspaceView.firstElementChild !== elements.context) {
    workspaceView.prepend(elements.context);
  } else if (active && workspaceView.firstElementChild === elements.context) {
    workspaceView.insertBefore(elements.transcriptShell, elements.context);
  }
}

function renderStatus(): void {
  const active = sessionState.status === "running" || sessionState.status === "paused";
  const real = sessionState.capture === true;
  const sources = capture.snapshot?.sources.filter((source) => source.state === (sessionState.status === "paused" ? "paused" : "listening")) ?? [];
  const activeSource = sources.length > 1 ? "Microphone + tab" : sources[0]?.source === "tab" ? "Tab audio" : "Microphone";
  const labels: Record<SessionState["status"], string> = {
    idle: "Ready to start",
    running: real
      ? (sources.length ? `Recording · ${activeSource}` : capture.snapshot ? "Audio unavailable" : "Connecting audio")
      : "Simulated listening",
    paused: real && sources.length ? `Paused · ${activeSource}` : "Session paused",
    ended: "Session ended",
  };
  const label = capture.waiting ? "Waiting for tab consent" : labels[sessionState.status];
  if (elements.statusLabel.textContent !== label) elements.statusLabel.textContent = label;
  const mode = active ? (real ? "Local audio" : "Simulation") : (capture.simulatedSelection ? "Simulation" : "Audio capture");
  if (elements.modeLabel.textContent !== mode) elements.modeLabel.textContent = mode;
  elements.orb.dataset.live = String(real);
  elements.session.dataset.status = sessionState.status;
  elements.statusIndicator.className = `status-indicator status-${sessionState.status}`;
  if (!settingsView.hidden) {
    const recording = sessionState.status === "running" || sessionState.status === "paused";
    settingsRecording.hidden = !recording;
    const label = settingsRecording.querySelector<HTMLElement>("span:nth-of-type(2)");
    if (label) label.textContent = sessionState.status === "paused" ? "Paused" : "Recording";
  }
  capture.render(active, real, sessionState.status === "paused");
}

function renderControls(): void {
  const active = sessionState.status === "running" || sessionState.status === "paused";
  const busy = !initialised || isBusy() || capture.busy;
  elements.startButton.hidden = active || capture.waiting;
  elements.pauseButton.hidden = !active;
  elements.endButton.hidden = !active;
  elements.startButton.disabled = active || busy;
  const startLabel = sessionState.status === "ended" ? "New session" : "Start session";
  if (elements.startButton.querySelector("span")!.textContent !== startLabel) {
    elements.startButton.querySelector("span")!.textContent = startLabel;
  }
  elements.startButton.setAttribute("aria-label", startLabel);
  elements.pauseButton.disabled = !active || busy;
  elements.pauseButton.classList.toggle("is-resume", sessionState.status === "paused");
  const pauseText = sessionState.status === "paused" ? "Resume" : "Pause";
  if (elements.pauseButton.querySelector("span")!.textContent !== pauseText) {
    elements.pauseButton.querySelector("span")!.textContent = pauseText;
  }
  elements.endButton.disabled = !active || busy;
}

function renderTimer(): void {
  const elapsed = getElapsedMs(sessionState);
  elements.timer.textContent = formatElapsedTime(elapsed);
  elements.timer.dateTime = `PT${Math.floor(elapsed / 1000)}S`;
}

function renderPrompt(): void {
  if (document.activeElement !== elements.prompt && elements.prompt.value !== sessionState.prompt) {
    elements.prompt.value = sessionState.prompt;
  }
  elements.characterCount.textContent = `${elements.prompt.value.length} / 1000`;
}

function createTranscriptLine(speaker: string, timestamp: string, text: string): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "transcript-line";

  const meta = document.createElement("div");
  meta.className = "transcript-meta";
  const speakerElement = document.createElement("span");
  speakerElement.textContent = speaker;
  const timeElement = document.createElement("time");
  timeElement.textContent = timestamp;
  meta.append(timeElement, speakerElement);

  const content = document.createElement("p");
  content.textContent = text;
  row.append(meta, content);
  return row;
}

function createEmptyTranscript(): HTMLDivElement {
  const empty = document.createElement("div");
  empty.className = "empty-transcript";
  const title = document.createElement("p");
  title.textContent = "A quiet page.";
  const description = document.createElement("span");
  description.textContent = sessionState.capture
    ? "Start a new local audio session to transcribe speech."
    : "Start a session to transcribe audio on this device.";
  empty.append(title, description);
  return empty;
}

function renderTranscript(): void {
  const isNewSession = renderedSessionId !== sessionState.id;
  if (!sessionState.capture && !isNewSession && renderedStatus === sessionState.status) return;
  renderedSessionId = sessionState.id;
  renderedStatus = sessionState.status;
  if (isNewSession) {
    renderedTranscriptKey = "";
    elements.liveLatency.textContent = "";
    delete elements.liveLatency.dataset.latencyMs;
  }

  if (sessionState.status === "idle") {
    const empty = createEmptyTranscript();
    elements.transcript.replaceChildren(empty);
    syncLiveMotion();
    return;
  }

  if (sessionState.capture) {
    const snapshot = capture.snapshot?.transcript;
    const key = snapshot?.segments.length
      ? JSON.stringify(snapshot.segments.map((segment) => [segment.id, segment.text, segment.isFinal, segment.source]))
      : JSON.stringify([sessionState.status, snapshot?.state, snapshot?.message]);
    if (key === renderedTranscriptKey) return;
    renderedTranscriptKey = key;
    if (!snapshot || snapshot.segments.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-transcript";
      const hasTranscriptError = snapshot ? snapshot.state === "error" : false;
      const endedEmpty = sessionState.status === "ended"
        ? endedTranscriptEmptyState(snapshot)
        : null;
      if (hasTranscriptError || endedEmpty?.kind === "error") empty.classList.add("is-error");
      else if (sessionState.status === "running") empty.classList.add("is-recording");
      const title = document.createElement("p");
      title.textContent = endedEmpty?.title
        ?? (hasTranscriptError ? "Transcription unavailable." : "Listening for speech.");
      const description = document.createElement("span");
      description.textContent = endedEmpty?.description
        ?? (snapshot?.message || "A local Whisper model is loading.");
      empty.append(title, description);
      if (endedEmpty?.checkMicrophone) {
        const check = document.createElement("button");
        check.type = "button";
        check.className = "quiet-button empty-mic-check";
        check.textContent = "Check microphone";
        check.addEventListener("click", () => capture.setupMicrophone());
        empty.append(check);
      }
      elements.transcript.replaceChildren(empty);
      syncLiveMotion();
      return;
    }
    const entries = transcriptParagraphs(snapshot.segments).map((paragraph) => {
      const seconds = Math.floor(paragraph.startMs / 1000);
      const timestamp = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      const speaker = paragraph.source === "microphone" ? "Microphone" : paragraph.source === "tab" ? "Meeting tab" : "Speaker";
      return createTranscriptLine(speaker, timestamp, paragraph.segments.map((segment) => segment.text).filter(Boolean).join(" "));
    });
    const scrollTop = elements.transcript.scrollTop;
    const following = elements.transcript.scrollHeight - scrollTop - elements.transcript.clientHeight < 32;
    elements.transcript.replaceChildren(...entries);
    elements.transcript.scrollTop = following ? elements.transcript.scrollHeight : scrollTop;
    const latest = snapshot.segments[snapshot.segments.length - 1];
    if (sessionState.status === "running" && latest.capturedThrough != null) {
      const latency = Math.max(0, Date.now() - latest.capturedThrough);
      elements.liveLatency.textContent = `Last chunk end to display: ${latency} ms`;
      elements.liveLatency.dataset.latencyMs = String(latency);
    }
    syncLiveMotion();
    return;
  }

  if (isNewSession || !elements.transcript.querySelector(".transcript-line")) {
    const entry = createTranscriptLine(
      "Sample speaker",
      "00:00",
      SIMULATION_SEGMENTS[0].text,
    );
    elements.transcript.replaceChildren(entry);
    animateTranscriptEntry(entry);
  }

  syncLiveMotion();
}

function showSaveState(message: string, isError = false): void {
  window.clearTimeout(saveStateTimer);
  elements.saveState.textContent = message;
  elements.saveState.classList.toggle("is-error", isError);
  saveStateTimer = window.setTimeout(() => {
    elements.saveState.textContent = "";
    elements.saveState.classList.remove("is-error");
  }, 2200);
}

createIcons({
  icons: { ArrowLeft, ChevronDown, Copy, MessageSquareText, NotebookPen, Palette, Pause, Play, Settings2, Square },
  attrs: { "aria-hidden": "true", focusable: "false" },
});

setupAppearance();

function copyableSegments() {
  if (sessionState.capture) return capture.snapshot?.transcript?.segments ?? [];
  return sessionState.status === "idle" ? [] : SIMULATION_SEGMENTS;
}
elements.copyTranscript.addEventListener("click", () => {
  const text = formatTranscript(copyableSegments(), !sessionState.capture);
  if (!text) return;
  const copyText = async () => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    if (!document.execCommand("copy")) throw new Error("Clipboard copy is unavailable.");
    textarea.remove();
  };
  void copyText().then(() => {
    elements.copyTranscript.querySelector("span")!.textContent = "Copied!";
    elements.copyTranscript.classList.add("is-copied");
    elements.copyStatus.textContent = "Transcript copied.";
  }).catch(() => {
    elements.copyTranscript.querySelector("span")!.textContent = "Copy failed";
    elements.copyStatus.textContent = "Could not copy the transcript.";
  }).finally(() => {
    window.clearTimeout(copyStatusTimer);
    copyStatusTimer = window.setTimeout(() => {
      elements.copyTranscript.querySelector("span")!.textContent = "Copy All";
      elements.copyTranscript.classList.remove("is-copied");
      elements.copyStatus.textContent = "";
    }, 2200);
  });
});

const settingsToggle = getElement<HTMLButtonElement>("settings-toggle");
const settingsBack = getElement<HTMLButtonElement>("settings-back");
const settingsView = getElement<HTMLElement>("settings-view");
const workspaceView = getElement<HTMLElement>("workspace-view");
const settingsRecording = getElement<HTMLElement>("settings-recording");
const settingsStop = getElement<HTMLButtonElement>("settings-stop");
function showSettings(show: boolean): void {
  settingsView.hidden = !show;
  workspaceView.hidden = show;
  elements.session.hidden = show;
  const recording = sessionState.status === "running" || sessionState.status === "paused";
  settingsRecording.hidden = !recording;
  const label = settingsRecording.querySelector<HTMLElement>("span:nth-of-type(2)");
  if (label) label.textContent = sessionState.status === "paused" ? "Paused" : "Recording";
  settingsToggle.setAttribute("aria-expanded", String(show));
  settingsToggle.setAttribute("aria-label", show ? "Close settings" : "Open settings");
  if (show) getElement<HTMLElement>("settings-title").focus();
  else settingsToggle.focus();
}
settingsToggle.addEventListener("click", () => showSettings(settingsView.hidden));
settingsBack.addEventListener("click", () => showSettings(false));
settingsStop.addEventListener("click", () => {
  animateButton(settingsStop);
  void dispatch({ type: "END" });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !settingsView.hidden) showSettings(false);
});

elements.context.addEventListener("toggle", () => {
  if (elements.context.open) animateTranscriptEntry(elements.contextBody);
});

elements.startButton.addEventListener("click", () => {
  animateButton(elements.startButton);
  if (shouldConfirmNewSession(sessionState.status, copyableSegments())) {
    const confirmed = window.confirm("Starting a new session will clear the current transcript. Continue?");
    if (!confirmed) return;
  }
  if (capture.simulatedSelection) {
    void dispatch({ type: "START" });
  } else {
    const focused = document.activeElement === elements.startButton;
    void capture.start().then(() => {
      if (focused && document.activeElement === document.body) {
        const destination = capture.waiting ? document.getElementById("cancel-capture")
          : elements.startButton.hidden ? elements.pauseButton : elements.startButton;
        destination?.focus();
      }
    }).catch(capture.showError);
  }
});
elements.pauseButton.addEventListener("click", () => {
  animateButton(elements.pauseButton);
  void dispatch({ type: sessionState.status === "paused" ? "RESUME" : "PAUSE" });
});
elements.endButton.addEventListener("click", () => {
  animateButton(elements.endButton);
  void dispatch({ type: "END" });
});

elements.prompt.addEventListener("input", () => {
  elements.characterCount.textContent = `${elements.prompt.value.length} / 1000`;
  elements.saveState.textContent = "Saving…";
  elements.saveState.classList.remove("is-error");
  const revision = ++promptRevision;
  const prompt = elements.prompt.value;

  void sendMessage({
    type: "SESSION_COMMAND",
    command: { type: "UPDATE_PROMPT", prompt },
  })
    .then((state) => {
      sessionState = state;
      if (revision !== promptRevision) return;
      showSaveState("Saved locally");
    })
    .catch((error: unknown) => {
      if (revision !== promptRevision) return;
      showSaveState(error instanceof Error ? error.message : "Could not save", true);
    });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (CHATGPT_CONNECTION_KEY in changes) {
    chatGptConnected = Boolean(changes[CHATGPT_CONNECTION_KEY].newValue);
    render();
  }
  const changedState = changes[SESSION_STORAGE_KEY]?.newValue;
  if (!isSessionState(changedState)) return;
  sessionState = changedState;
  render();
});

async function sendChatGptMessage(message: object): Promise<{ok: true; [key: string]: unknown} | {ok: false; error: string}> {
  let response: unknown;
  try {
    response = await chrome.runtime.sendMessage(message);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/Extension context invalidated|Receiving end does not exist|Could not establish connection/i.test(detail)) {
      throw new Error("CueFlick was reloaded. Close and reopen this side panel.");
    }
    throw error instanceof Error ? error : new Error(detail);
  }
  return response as {ok: true; [key: string]: unknown} | {ok: false; error: string};
}

async function refreshChatGptStatus(): Promise<void> {
  try {
    const response = await sendChatGptMessage({ type: "CHATGPT_STATUS" });
    const draft = await sendChatGptMessage({ type: "CHATGPT_DRAFT_STATUS" });
    elements.chatGptContinuousDraft.checked = draft.ok && draft.enabled === true;
    if (!response.ok) throw new Error(response.error);
    const connection = response.connection as {tabId:number;tabTitle:string}|null|undefined;
    chatGptConnected = connection != null;
    elements.chatGptStatus.textContent = chatGptConnected
      ? `ChatGPT connected: ${connection?.tabTitle || "Conversation"}. What to Say uses manual Send.`
      : "No ChatGPT tab selected.";
  } catch (error) {
    chatGptConnected = false;
    elements.chatGptStatus.textContent = error instanceof Error ? error.message : "Could not check ChatGPT.";
  }
  render();
}

elements.chatGptConnect.addEventListener("click", () => {
  animateButton(elements.chatGptConnect);
  void (async () => {
    const response = await sendChatGptMessage({ type: "CHATGPT_LIST_TABS" });
    if (!response.ok) throw new Error(response.error);
    const tabs = (response.tabs as Array<{id: number; title: string; url: string}> | undefined) ?? [];
    if (!tabs.length) {
      elements.chatGptStatus.textContent = "Open a ChatGPT conversation in another tab, then try again.";
      return;
    }
    let selected = tabs[0];
    if (tabs.length > 1) {
      const choices = tabs.map((tab, index) => `${index + 1}. ${tab.title}`).join("\n");
      const answer = window.prompt(`Choose a ChatGPT tab:\n${choices}`, "1");
      const index = answer ? Number(answer) - 1 : -1;
      if (!Number.isInteger(index) || !tabs[index]) return;
      selected = tabs[index];
    }
    const connect = await sendChatGptMessage({ type: "CHATGPT_CONNECT", tabId: selected.id });
    if (!connect.ok) throw new Error(connect.error);
    await refreshChatGptStatus();
  })().catch((error: unknown) => {
    elements.chatGptStatus.textContent = error instanceof Error ? error.message : "Could not connect ChatGPT.";
  });
});

elements.chatGptContinuousDraft.addEventListener("change", () => {
  const enabled = elements.chatGptContinuousDraft.checked;
  void sendChatGptMessage({ type: "CHATGPT_DRAFT_SET", enabled }).then((response) => {
    if (!response.ok) throw new Error(response.error);
  }).catch((error: unknown) => {
    elements.chatGptContinuousDraft.checked = !enabled;
    elements.chatGptStatus.textContent = error instanceof Error ? error.message : "Could not update draft setting.";
  });
});

elements.whatToSay.addEventListener("click", () => {
  animateButton(elements.whatToSay);
  elements.chatGptStatus.textContent = "1/8 Button click received.";
  void sendChatGptMessage({ type: "WHAT_TO_SAY" }).then((response) => {
    const value = response as {ok:boolean;error?:string;diagnostics?:Array<{step:string;ok:boolean;error?:string}>};
    const failed = value.diagnostics?.find((entry) => !entry.ok);
    if (!value.ok) {
      elements.whatToSayStatus.textContent = "Retry";
      elements.chatGptStatus.textContent = failed
        ? `Failed: ${failed.step}${failed.error ? ` — ${failed.error}` : ""}${value.error ? ` | ${value.error}` : ""}`
        : `Failed: ${value.error || "ChatGPT transfer failed."}`;
      return;
    }
    elements.whatToSayStatus.textContent = "Prompt transferred";
    elements.chatGptStatus.textContent = "Prompt transferred. Review it and send manually in ChatGPT.";
  }).catch((error: unknown) => {
    elements.whatToSayStatus.textContent = "Retry";
    elements.chatGptStatus.textContent = error instanceof Error ? error.message : "Could not transfer the prompt.";
  });
});

elements.chatGptTest.addEventListener("click", () => {
  animateButton(elements.chatGptTest);
  elements.chatGptStatus.textContent = "1/8 Button click received.";
  void sendChatGptMessage({ type: "CHATGPT_TEST" }).then((response) => {
    const value = response as {ok:boolean;error?:string;diagnostics?:Array<{step:string;ok:boolean;error?:string}>};
    const failed = value.diagnostics?.find((entry) => !entry.ok);
    if (!value.ok) {
      elements.chatGptStatus.textContent = failed
        ? `Failed: ${failed.step}${failed.error ? ` — ${failed.error}` : ""}${value.error ? ` | ${value.error}` : ""}`
        : `Failed: ${value.error || "ChatGPT connection test failed."}`;
      return;
    }
    elements.chatGptStatus.textContent = "ChatGPT connection test passed. Fixed test message inserted.";
  }).catch((error: unknown) => {
    elements.chatGptStatus.textContent = `Failed: ${error instanceof Error ? error.message : "ChatGPT connection test failed."}`;
  });
});

async function initialise(): Promise<void> {
  try {
    sessionState = await sendMessage({ type: "GET_SESSION_STATE" });
  } catch (error) {
    capture.showError(error);
  }
  initialised = true;
  await refreshChatGptStatus();
  render();
}

window.setInterval(renderTimer, 250);
void initialise();
