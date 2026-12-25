import { modelLabel, transcriptionModel, TRANSCRIPTION_MODEL_KEY } from "../services/transcription/models";
import type {
  AudioSource, CaptureResponse, CaptureUiState, DesktopRequest, SourceSnapshot,
} from "../services/audio/types";
import type { TranscriptSnapshot } from "../services/transcription/types";

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const ui = {
  simulation: element<HTMLInputElement>("simulate-session"),
  setup: element<HTMLButtonElement>("mic-setup"),
  preview: element<HTMLInputElement>("preview-option"),
  model: element<HTMLSelectElement>("transcription-model"),
  modelStatus: element("model-status"),
  note: element("capture-note"),
  message: element("capture-message"),
  cancel: element<HTMLButtonElement>("cancel-capture"),
  sources: element("capture-sources"),
  diagnostics: element("audio-diagnostics"),
  orb: element("voice-orb"),
};

const sourceNames: Record<AudioSource, string> = { microphone: "Microphone", tab: "Meeting tab" };
const sourceViews = (["microphone", "tab"] as const).map((type) => ({
  type,
  row: element(`source-${type}`),
  meter: element<HTMLMeterElement>(`level-${type}`),
  play: document.querySelector<HTMLButtonElement>(`[data-play="${type}"]`)!,
}));

function write(target: HTMLElement, content: string): void {
  if (target.textContent !== content) target.textContent = content;
}

async function request(message: DesktopRequest): Promise<CaptureUiState> {
  const response = await chrome.runtime.sendMessage(message) as CaptureResponse;
  if (!response?.ok) throw new Error(response?.error ?? "Audio capture is unavailable.");
  return response.view;
}

export function createCapturePanel(onChange: () => void) {
  let view: CaptureUiState = { waitingForTab: false, starting: false, error: "", capture: null };
  let localError = "";
  let requesting = false;
  let polling = false;
  let revision = 0;
  let modelPending = true;
  let modelError = "";

  void chrome.storage.local.get(TRANSCRIPTION_MODEL_KEY).then((stored) => {
    ui.model.value = transcriptionModel(stored[TRANSCRIPTION_MODEL_KEY]);
  }).catch(() => {
    modelError = "Could not load model preference; Tiny is selected.";
  }).finally(() => { modelPending = false; onChange(); });
  ui.model.addEventListener("change", () => {
    const selected = transcriptionModel(ui.model.value);
    modelPending = true;
    modelError = "";
    onChange();
    void chrome.storage.local.set({ [TRANSCRIPTION_MODEL_KEY]: selected }).catch(() => {
      modelError = "Could not save model preference; this selection applies to the next session only.";
    }).finally(() => { modelPending = false; onChange(); });
  });

  async function action(message: DesktopRequest): Promise<void> {
    requesting = true;
    localError = "";
    revision += 1;
    onChange();
    try {
      view = await request(message);
    } catch (error) {
      localError = error instanceof Error ? error.message : "Audio capture failed.";
    } finally {
      requesting = false;
      onChange();
    }
  }

  async function refresh(): Promise<void> {
    if (requesting || polling) return;
    polling = true;
    const before = revision;
    try {
      const next = await request({ type: "GET_CAPTURE" });
      if (before === revision) {
        view = next;
        onChange();
      }
    } catch {
      // A reload can invalidate this panel. Poll again when it is available.
    } finally {
      polling = false;
    }
  }

  for (const setting of [ui.simulation]) {
    setting.addEventListener("change", () => {
      localError = "";
      onChange();
    });
  }
  ui.setup.addEventListener("click", () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") });
  });
  ui.cancel.addEventListener("click", () => void action({ type: "CANCEL_CAPTURE" }));
  for (const source of sourceViews) {
    source.play.addEventListener("click", () => void action({ type: "PLAY_CLIP", source: source.type }));
  }
  async function poll(): Promise<void> {
    await refresh();
    window.setTimeout(() => void poll(), view.capture ? 175 : 600);
  }
  void poll();
  document.addEventListener("visibilitychange", () => void refresh());

  return {
    get simulatedSelection() { return ui.simulation.checked; },
    get waiting() { return view.waitingForTab; },
    get busy() { return requesting || view.starting || modelPending; },
    get snapshot() { return view.capture; },
    setupMicrophone() {
      void chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") });
    },
    async start() {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const tabUrl = tab?.url ?? "";
      const eligibleTab = tab?.id !== undefined
        && /^https?:\/\//i.test(tabUrl)
        && !tabUrl.startsWith(chrome.runtime.getURL(""))
        ? tab
        : undefined;
      const tabId = eligibleTab?.id;
      await action({ type: "START_CAPTURE", preview: ui.preview.checked, tabId, model: transcriptionModel(ui.model.value) });
    },
    showError(error: unknown) {
      localError = error instanceof Error ? error.message : "Could not update capture.";
      onChange();
    },
    render(active: boolean, real: boolean, paused: boolean) {
      const locked = active || requesting || view.waitingForTab || view.starting;
      ui.simulation.disabled = locked;
      ui.preview.disabled = locked || ui.simulation.checked;
      ui.model.disabled = locked || modelPending;
      const transcript = active && real ? view.capture?.transcript : undefined;
      const inference = transcript?.diagnostics?.lastInferenceMs;
      const queued = transcript?.diagnostics?.queuedChunks ?? 0;
      const status = transcript
        ? `${modelLabel(transcriptionModel(transcript.model))} · ${transcript.message} · Last inference: ${inference == null ? "—" : `${inference} ms`}${queued > 1 ? ` · Backlog: ${queued} chunks` : ""}`
        : modelPending ? "Saving or loading model preference…"
        : modelError || `${modelLabel(transcriptionModel(ui.model.value))} selected for the next session.`;
      write(ui.modelStatus, status);
      ui.cancel.hidden = !view.waitingForTab;
      ui.cancel.disabled = requesting;
      ui.sources.hidden = !active || !real;

      const note = view.waitingForTab
        ? "Click the CueFlick toolbar icon on your meeting tab to grant access and start."
        : (active && !real) || (!active && ui.simulation.checked)
          ? "Simulation only. No microphone or tab audio is captured."
          : paused && view.capture?.sources.some((source) => source.source === "tab" && source.state !== "ended")
            ? "Collection is paused. Meeting audio still plays."
            : "Records your mic and meeting tab (if open)";
      write(ui.note, note);
      const sourceIssue = active && real ? view.capture?.sources.find(
        (source) => source.state === "interrupted" || source.state === "ended",
      ) : undefined;
      const message = localError || view.error || (view.starting ? "Connecting audio sources…"
        : sourceIssue ? `${sourceNames[sourceIssue.source]}: ${sourceIssue.diagnostic}`
        : "");
      ui.message.hidden = !message;
      write(ui.message, message);

      let level = 0;
      const diagnostics: string[] = [];
      for (const { type, meter, play, row } of sourceViews) {
        const source = real && active ? view.capture?.sources.find((entry) => entry.source === type) : undefined;
        row.hidden = !source;
        meter.value = source?.level ?? 0;
        play.hidden = source?.clip !== "ready";
        play.disabled = requesting;
        if (!source) continue;
        level = Math.max(level, source.level);
        write(row.querySelector(".source-diagnostic")!, source.diagnostic
          || (source.clip === "collecting" ? "Collecting test clip…" : ""));
        diagnostics.push(formatDiagnostics(source));
      }
      const transcriptText = real && active ? formatTranscriptDiagnostics(view.capture?.transcript) : "";
      updateDiagnostics(diagnostics, transcriptText);
      ui.orb.style.setProperty("--signal-scale", String(0.23 + 0.88 * level));
      ui.orb.style.setProperty("--signal-opacity", String(0.35 + 0.5 * level));
    },
  };
}

function formatDiagnostics(source: SourceSnapshot): string {
  const time = (timestamp: number | null) => timestamp === null ? "—" : new Date(timestamp).toISOString();
  const interruption = source.lastInterruption
    ? ` · Last interruption ${time(source.lastInterruption.at)} (${source.lastInterruption.detail})`
    : "";
  return `Opened ${time(source.startedAt)} · First samples ${time(source.firstSampleAt)} · Last samples ${time(source.lastSampleAt)} · Interruptions ${source.interruptions}${interruption}${source.clip === "unavailable" ? " · Test clip unavailable" : ""}`;
}

function formatTranscriptDiagnostics(snapshot: TranscriptSnapshot | undefined): string {
  if (!snapshot) return "Transcript status unavailable.";
  const diagnostics = snapshot.diagnostics;
  return `${modelLabel(transcriptionModel(snapshot.model))} · State ${snapshot.state} · ${snapshot.progress}% · ${snapshot.message}`
    + (diagnostics
      ? ` · PCM samples ${diagnostics.pcmSamples} · Processed ${diagnostics.decodedChunks} · Queued ${diagnostics.queuedChunks} · Dropped ${diagnostics.droppedChunks} · Missing windows ${diagnostics.missingWindows ?? 0} · Flush timeouts ${diagnostics.flushTimeouts ?? 0} · Errors ${diagnostics.processingErrors ?? 0} · Last audio-to-text ${diagnostics.lastLatencyMs ?? "—"} ms · Inference ${diagnostics.lastInferenceMs ?? "—"} ms`
      : "");
}

function updateDiagnostics(details: string[], transcriptDetail: string): void {
  const visibleSources = sourceViews.filter(({ row }) => !row.hidden);
  const entryCount = details.length + (transcriptDetail ? 1 : 0);
  if (ui.diagnostics.childElementCount !== entryCount * 2
    || visibleSources.some(({ type }, index) => ui.diagnostics.children[index * 2]?.textContent !== sourceNames[type])) {
    ui.diagnostics.replaceChildren(...[
      ...visibleSources.flatMap(({ type }) => {
      const term = document.createElement("dt");
      term.textContent = sourceNames[type];
      return [term, document.createElement("dd")];
      }),
      ...(transcriptDetail ? (() => {
        const term = document.createElement("dt");
        term.textContent = "Transcription";
        return [term, document.createElement("dd")];
      })() : []),
    ]);
  }
  details.forEach((detail, index) => write(ui.diagnostics.children[index * 2 + 1] as HTMLElement, detail));
  if (transcriptDetail) {
    const index = details.length * 2 + 1;
    write(ui.diagnostics.children[index] as HTMLElement, transcriptDetail);
  }
}
