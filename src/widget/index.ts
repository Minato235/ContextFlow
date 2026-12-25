import css from "./widget.css?inline";
import logo from "../../public/icons/cueflick-32.png?inline";
import { formatElapsedTime, getElapsedMs, type SessionState } from "../shared/session";
import { endedTranscriptEmptyState, formatTranscript, SIMULATION_SEGMENTS, shouldConfirmNewSession } from "../sidepanel/transcript";
import { APPEARANCE_STORAGE_KEY, normalizeTheme, THEMES } from "../sidepanel/appearance";
import { TRANSCRIPTION_MODEL_KEY, transcriptionModel } from "../services/transcription/models";
import type { CaptureUiState } from "../services/audio/types";
import { clampWidgetPosition, normalizeWidgetMode, type WidgetMode } from "./model";

const world = globalThis as typeof globalThis & { cueFlickHost?: HTMLElement };
const positionKey = "cueflick.widget.position";
const modeKey = "cueflick.widget.mode";
const sizeKey = "cueflick.widget.size";
if (!world.cueFlickHost?.isConnected) mount();

function mount() {
  const host = document.createElement("div");
  host.id = "cueflick-widget-host";
  host.dataset.cueflickWidget = "true";
  world.cueFlickHost = host;
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  root.innerHTML = `<article aria-label="CueFlick" data-mode="Compact">
    <header tabindex="0" aria-label="Move CueFlick with arrow keys"><img alt=""><strong>CueFlick</strong>
    <select id="mode" aria-label="Widget size"><option>Mini</option><option selected>Compact</option><option>Expanded</option></select>
    <button id="settings" aria-expanded="false">Settings</button><button id="close" aria-label="Dismiss widget">×</button></header>
    <div class="status"><span role="status">Connecting…</span><time></time></div>
    <p id="issue" role="status"></p><p id="feedback" role="status"></p>
    <nav><button id="action" disabled>Start</button><button id="end" hidden>End</button><button id="copy" disabled title="Copy is available after speech is transcribed" aria-label="Copy All unavailable: no transcript text" aria-describedby="copyHint">Copy All</button></nav>
    <section><div id="empty" class="empty-state" hidden><strong>No speech detected</strong><span>Check microphone permission and tab audio.</span><button id="micCheck" type="button">Check microphone</button></div><pre tabindex="0" aria-label="Transcript"></pre><footer><button id="what" disabled title="AI assistance is not implemented yet" aria-label="What to Say unavailable: AI assistance is not implemented yet">What to Say</button><span id="whatHint" class="disabled-hint">Coming soon</span><button id="workspace">Full workspace</button></footer><span id="copyHint" class="disabled-hint">Copy All needs transcript text</span></section>
    <div id="preferences" hidden><label><input id="tabAudio" type="checkbox" checked> Include tab audio</label><label><input id="chatGptDraft" type="checkbox"> Continuously update ChatGPT draft</label><label>Theme <select id="theme"></select></label><button id="chatGptConnect" type="button">Connect ChatGPT tab</button><button id="chatGptTest" type="button">Test ChatGPT Connection</button><button id="more">Open full workspace</button></div><p id="chatGptDiagnostic" role="status"></p></article>`;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const article = el("article"), header = el("header"), mode = el<HTMLSelectElement>("#mode");
  const tabAudio = el<HTMLInputElement>("#tabAudio");
  tabAudio.onchange = () => render();
  const theme = el<HTMLSelectElement>("#theme");
  el<HTMLImageElement>("img").src = logo;
  for (const value of THEMES) theme.add(new Option(value.replace("-", " "), value));
  // Fixed positioning avoids dependence on the Popover API and stays relative
  // to the webpage viewport even if the page has a transformed stacking context.
  host.style.position = "fixed";
  host.style.zIndex = "2147483647";
  host.style.pointerEvents = "auto";
  (document.body ?? document.documentElement).append(host);
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  let x = innerWidth - 350, y = 24;
  let widgetMode: WidgetMode = "Compact";
  let sizeSaveTimer = 0;
  function place() {
    const position = clampWidgetPosition(x, y, article.offsetWidth, article.offsetHeight, innerWidth, innerHeight);
    x = position.x;
    y = position.y;
    host.style.setProperty("--cue-x", x + "px", "important");
    host.style.setProperty("--cue-y", y + "px", "important");
  }
  async function save() { await chrome.storage.local.set({ [positionKey]: { x, y } }); }
  async function saveMode() { await chrome.storage.local.set({ [modeKey]: widgetMode }); }
  async function saveSize() {
    if (widgetMode !== "Expanded") return;
    await chrome.storage.local.set({ [sizeKey]: { width: article.offsetWidth, height: article.offsetHeight } });
  }
  let moved = false;
  function applyTheme(value: unknown) { article.dataset.theme = theme.value = normalizeTheme(value); }
  void chrome.storage.local.get([positionKey, modeKey, sizeKey, APPEARANCE_STORAGE_KEY]).then(stored => {
    const pos = stored[positionKey];
    if (!moved && Number.isFinite(pos?.x) && Number.isFinite(pos?.y)) { x = pos.x; y = pos.y; }
    widgetMode = normalizeWidgetMode(stored[modeKey]);
    mode.value = widgetMode;
    article.dataset.mode = widgetMode;
    const size = stored[sizeKey];
    if (widgetMode === "Expanded" && Number.isFinite(size?.width) && Number.isFinite(size?.height)) {
      article.style.width = `${Math.max(260, Math.min(size.width, innerWidth))}px`;
      article.style.height = `${Math.max(200, Math.min(size.height, innerHeight))}px`;
    }
    applyTheme(stored[APPEARANCE_STORAGE_KEY]);
    place();
  });
  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[APPEARANCE_STORAGE_KEY]) applyTheme(changes[APPEARANCE_STORAGE_KEY].newValue);
  };
  chrome.storage.onChanged.addListener(changed);
  theme.onchange = () => void chrome.storage.local.set({ [APPEARANCE_STORAGE_KEY]: theme.value });
  mode.onchange = () => {
    widgetMode = normalizeWidgetMode(mode.value);
    mode.value = widgetMode;
    article.dataset.mode = widgetMode;
    article.style.width = article.style.height = "";
    render(); place();
    void saveMode();
  };
  let drag: { dx: number; dy: number; id: number } | undefined;
  header.onpointerdown = e => {
    if (e.button || (e.target as Element).closest("button,select")) return;
    moved = true;
    drag = { dx: e.clientX - x, dy: e.clientY - y, id: e.pointerId };
    header.setPointerCapture(e.pointerId);
  };
  header.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    x = e.clientX - drag.dx; y = e.clientY - drag.dy; place();
  };
  header.onlostpointercapture = () => { if (drag) void save(); drag = undefined; };
  header.onkeydown = e => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.target !== header || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault(); moved = true;
    x += 10 * (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"));
    y += 10 * (Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp"));
    place(); void save();
  };
  const resizeObserver = new ResizeObserver(() => {
    place();
    window.clearTimeout(sizeSaveTimer);
    sizeSaveTimer = window.setTimeout(() => void saveSize(), 180);
  });
  resizeObserver.observe(article);
  window.addEventListener("resize", place, options);
  window.visualViewport?.addEventListener("resize", place, options);
  place();

  let state: SessionState | undefined, view: CaptureUiState | undefined;
  let pending = false, timer = 0, feedbackTimer = 0;
  const action = el<HTMLButtonElement>("#action"), end = el<HTMLButtonElement>("#end");
  const segments = () => state?.capture ? view?.capture?.transcript.segments ?? [] : state && state.status !== "idle" ? SIMULATION_SEGMENTS : [];
  function render() {
    if (!state || !view) return;
    const active = state.status === "running" || state.status === "paused";
    tabAudio.disabled = active || pending || view.starting || view.waitingForTab;
    const sourceLabel = tabAudio.checked ? "mic + tab" : "microphone";
    const live = active && state.capture;
    article.dataset.live = String(live && state.status === "running");
    el(".status span").textContent = view.waitingForTab ? "Click toolbar icon to grant tab access" : ({
      running: live ? "Recording" : "Simulation", paused: "Paused", idle: `Ready · ${sourceLabel}`, ended: "Session ended",
    })[state.status];
    el("time").textContent = formatElapsedTime(getElapsedMs(state));
    const issues = live ? view.capture?.sources.filter(s => ["ended","interrupted"].includes(s.state)).map(s => s.source + " · " + s.diagnostic) : [];
    el("#issue").textContent = view.error || issues?.join(" · ") || "";
    action.textContent = view.waitingForTab ? "Cancel"
      : active ? state.status === "paused" ? "Resume" : "Pause"
      : state.status === "ended" ? "New session" : "Start";
    action.title = active ? action.textContent : state.status === "ended" ? "Start a new local recording session" : `Record ${sourceLabel} locally`;
    action.classList.toggle("is-primary", !active && state.status === "ended");
    action.disabled = end.disabled = pending || view.starting;
    end.hidden = !active;
    const all = segments();
    const text = mode.value === "Expanded" ? formatTranscript(all,!state.capture) : all.at(-1)?.text;
    const pre = el("pre");
    const empty = el("#empty");
    const noTranscriptAfterEnd = state.status === "ended" && !all.some(s => s.text.trim());
    empty.hidden = !noTranscriptAfterEnd;
    pre.hidden = noTranscriptAfterEnd;
    if (noTranscriptAfterEnd) {
      const endedEmpty = endedTranscriptEmptyState(view.capture?.transcript);
      empty.querySelector("strong")!.textContent = endedEmpty.title;
      empty.querySelector("span")!.textContent = endedEmpty.description;
      el("#micCheck").hidden = !endedEmpty.checkMicrophone;
    }
    const content = text || (active ? view.capture?.transcript.message ?? "" : "");
    if (pre.textContent !== content) {
      const following = pre.scrollHeight - pre.clientHeight - pre.scrollTop < 20;
      pre.textContent = content;
      if (following) pre.scrollTop = pre.scrollHeight;
    }
    const copy = el<HTMLButtonElement>("#copy");
    copy.disabled = !all.some(s => s.text.trim());
    copy.title = copy.disabled ? "Copy is available after speech is transcribed" : "Copy transcript";
    copy.setAttribute("aria-label", copy.disabled ? "Copy All unavailable: no transcript text" : "Copy All transcript");
    el("#copyHint").hidden = !copy.disabled;
    const what = el<HTMLButtonElement>("#what");
    what.disabled = !all.some(s => s.text.trim());
    what.title = what.disabled ? "What to Say is available after speech is transcribed" : "Prepare What to Say for a connected ChatGPT tab";
    what.setAttribute("aria-label", what.disabled ? "What to Say unavailable: no transcript text" : "What to Say");
    el("#whatHint").textContent = what.disabled ? "Needs transcript" : "ChatGPT";
  }
  async function request(message: object): Promise<any> {
    let result: unknown;
    try {
      result = await chrome.runtime.sendMessage(message);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (/Extension context invalidated|Receiving end does not exist|Could not establish connection/i.test(detail)) {
        throw new Error("CueFlick was reloaded. Close this widget and click the toolbar icon again.");
      }
      throw error instanceof Error ? error : new Error(detail);
    }
    const response = result as { ok?: boolean; error?: string } | undefined;
    if (!response?.ok) throw new Error(response?.error || "CueFlick is unavailable.");
    return result;
  }
  function formatChatGptDiagnostics(response: unknown): string {
    const value = response as { error?: string; diagnostics?: Array<{step:string;ok:boolean;error?:string}> };
    const failed = value.diagnostics?.find((entry) => !entry.ok);
    if (failed) return `Failed: ${failed.step}${failed.error ? ` — ${failed.error}` : ""}${value.error ? ` | ${value.error}` : ""}`;
    if (value.error) return `Failed: ${value.error}`;
    const verified = value.diagnostics?.some((entry) => entry.step === "Prompt insertion verified" && entry.ok);
    return verified ? "All transfer steps passed. Prompt insertion verified." : "ChatGPT script completed successfully.";
  }
  function showChatGptDiagnostic(response: unknown) {
    el("#chatGptDiagnostic").textContent = formatChatGptDiagnostics(response);
  }
  const feedback = (error: unknown) => {
    window.clearTimeout(feedbackTimer);
    el("#feedback").textContent = error instanceof Error ? error.message : String(error);
    if (error) feedbackTimer = window.setTimeout(() => { el("#feedback").textContent = ""; }, 2200);
  };
  async function refresh() {
    await request({type:"PING"});
    const [session, capture] = await Promise.all([request({type:"GET_SESSION_STATE"}), request({type:"GET_CAPTURE"})]);
    state = session.state; view = capture.view; render();
  }
  function close() {
    clearTimeout(timer); window.clearTimeout(sizeSaveTimer); lifetime.abort();
    resizeObserver.disconnect(); window.visualViewport?.removeEventListener("resize", place);
    chrome.storage.onChanged.removeListener(changed); host.remove();
  }
  async function poll() {
    if (!host.isConnected) { close(); return; }
    try { await refresh(); } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (/reloaded|context invalidated/i.test(detail)) {
        close();
        return;
      }
      feedback(error);
    }
    if (host.isConnected) timer = window.setTimeout(poll, 500);
  }
  async function command(stop = false) {
    if (!state || pending) return;
    pending = true; render(); feedback("");
    try {
      if (stop) await request({type:"SESSION_COMMAND", command:{type:"END"}});
      else if (view?.waitingForTab) await request({type:"CANCEL_CAPTURE"});
      else if (state.status === "paused" || state.status === "running")
        await request({type:"SESSION_COMMAND", command:{type:state.status === "paused" ? "RESUME" : "PAUSE"}});
      else {
        if (shouldConfirmNewSession(state.status, segments()) && !confirm("Replace the previous transcript with a new session?")) return;
        const stored = await chrome.storage.local.get(TRANSCRIPTION_MODEL_KEY);
        await request({type:"START_WIDGET_CAPTURE", includeTab:tabAudio.checked, model:transcriptionModel(stored[TRANSCRIPTION_MODEL_KEY])});
      }
      await refresh();
    } catch (error) { feedback(error); } finally { pending = false; render(); }
  }
  action.onclick = () => void command();
  end.onclick = () => void command(true);
  el("#copy").onclick = async () => {
    const text = formatTranscript(segments(), !state?.capture);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const selection = document.createElement("textarea");
        selection.value = text;
        root.append(selection);
        try {
          selection.select();
          if (!document.execCommand("copy")) throw new Error("Clipboard copy is unavailable.");
        } finally {
          selection.remove();
          el("#copy").focus();
        }
      }
      feedback("Transcript copied.");
    } catch (error) { feedback(error); }
  };
  el("#close").onclick = close;
  el("#settings").onclick = () => {
    const preferences = el("#preferences");
    preferences.hidden = !preferences.hidden;
    el("#settings").setAttribute("aria-expanded", String(!preferences.hidden));
  };
  root.addEventListener("keydown", (event: Event) => {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.key !== "Escape") return;
    const preferences = el("#preferences");
    if (!preferences.hidden) {
      preferences.hidden = true;
      el("#settings").setAttribute("aria-expanded", "false");
      el("#settings").focus();
    }
  });
  el("#workspace").onclick = el("#more").onclick = () => void request({type:"OPEN_WORKSPACE"}).catch(feedback);
  el("#micCheck").onclick = () => void chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") }).catch(feedback);
  el("#what").onclick = () => void (async () => {
    showChatGptDiagnostic({ diagnostics: [{ step: "Button click received", ok: true }] });
    try {
      const response = await request({ type: "WHAT_TO_SAY" });
      showChatGptDiagnostic(response);
      const value = response as { ok?: boolean };
      if (value.ok) feedback("Prompt transferred. Send manually in ChatGPT.");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      showChatGptDiagnostic({ diagnostics: [{ step: "Background message received", ok: false, error: detail }] });
      feedback(detail);
    }
  })();
  el("#chatGptConnect").onclick = () => void (async () => {
    const listed = await request({type:"CHATGPT_LIST_TABS"});
    const tabs = (listed as unknown as {tabs?: Array<{id:number;title:string}>}).tabs ?? [];
    if (!tabs.length) throw new Error("Open a ChatGPT conversation in another tab, then try again.");
    let selected = tabs[0];
    if (tabs.length > 1) {
      const choices = tabs.map((tab, index) => `${index + 1}. ${tab.title}`).join("\n");
      const answer = window.prompt(`Choose a ChatGPT tab:\n${choices}`, "1");
      const index = answer ? Number(answer) - 1 : -1;
      if (!Number.isInteger(index) || !tabs[index]) return;
      selected = tabs[index];
    }
    await request({type:"CHATGPT_CONNECT",tabId:selected.id});
    feedback("ChatGPT tab connected.");
  })().catch(feedback);
  el("#chatGptTest").onclick = () => void (async () => {
    try {
      const response = await request({ type: "CHATGPT_TEST" });
      showChatGptDiagnostic(response);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      showChatGptDiagnostic({ diagnostics: [{ step: "Background message received", ok: false, error: detail }] });
      feedback(detail);
    }
  })();
  el<HTMLInputElement>("#chatGptDraft").onchange = () => void request({
    type: "CHATGPT_DRAFT_SET",
    enabled: el<HTMLInputElement>("#chatGptDraft").checked,
  }).catch(feedback);
  void request({ type: "CHATGPT_DRAFT_STATUS" }).then((response) => {
    el<HTMLInputElement>("#chatGptDraft").checked = response.enabled === true;
  }).catch(feedback);
  void poll();
}
