import {
  buildWhatToSayPrompt,
  buildDraftAppendix,
  CHATGPT_CONNECTION_KEY,
  CHATGPT_DRAFT_KEY,
  CHATGPT_STATE_KEY,
  createChatGptState,
  type ChatGptConnection,
  type ChatGptState,
  type ChatGptTab,
} from "../services/ai/chatgpt";
import type { CaptureSnapshot } from "../services/audio/types";
import type { SessionState } from "../shared/session";

export interface ChatGptDiagnostic {
  step: string;
  ok: boolean;
  error?: string;
}

function diagnostic(step: string, ok: boolean, error?: string): ChatGptDiagnostic {
  return error ? { step, ok, error } : { step, ok };
}

export function isChatGptUrl(url: string | undefined): boolean {
  return Boolean(url && (url.startsWith("https://chatgpt.com/") || url.startsWith("https://chat.openai.com/")));
}

async function loadState(sessionId: string): Promise<ChatGptState> {
  const stored = await chrome.storage.local.get(CHATGPT_STATE_KEY);
  const state = stored[CHATGPT_STATE_KEY] as ChatGptState | undefined;
  if (state?.sessionId === sessionId) return state;
  return createChatGptState(sessionId);
}

async function saveState(state: ChatGptState): Promise<void> {
  await chrome.storage.local.set({ [CHATGPT_STATE_KEY]: state });
}

async function loadConnection(): Promise<ChatGptConnection | null> {
  const stored = await chrome.storage.local.get(CHATGPT_CONNECTION_KEY);
  const connection = stored[CHATGPT_CONNECTION_KEY] as ChatGptConnection | undefined;
  return connection && connection.tabId > 0 && isChatGptUrl(connection.tabUrl) ? connection : null;
}

async function saveConnection(connection: ChatGptConnection): Promise<void> {
  await chrome.storage.local.set({ [CHATGPT_CONNECTION_KEY]: connection });
}

async function clearConnection(): Promise<void> {
  await chrome.storage.local.remove(CHATGPT_CONNECTION_KEY);
}

export async function continuousDraftEnabled(): Promise<boolean> {
  const stored = await chrome.storage.local.get(CHATGPT_DRAFT_KEY);
  return stored[CHATGPT_DRAFT_KEY] === true;
}

export async function setContinuousDraftEnabled(enabled: boolean): Promise<void> {
  await chrome.storage.local.set({ [CHATGPT_DRAFT_KEY]: enabled });
}

export async function chatGptStatus(session: SessionState): Promise<{ state: ChatGptState; tabs: ChatGptTab[]; connection: ChatGptConnection | null }> {
  const sessionId = session.id ?? "idle";
  const state = await loadState(sessionId);
  const tabs = await listChatGptTabs();
  let connection = await loadConnection();
  if (!connection && state.tabId !== null) {
    const legacy = tabs.find((tab) => tab.id === state.tabId);
    if (legacy) {
      connection = {
        tabId: legacy.id,
        tabTitle: legacy.title,
        tabUrl: legacy.url,
        tabWindowId: legacy.windowId,
      };
      await saveConnection(connection);
    }
  }
  if (connection) {
    const stillOpen = tabs.some((tab) => tab.id === connection.tabId);
    if (!stillOpen) {
      await clearConnection();
      return { state, tabs, connection: null };
    }
  }
  return { state, tabs, connection };
}

export async function listChatGptTabs(): Promise<ChatGptTab[]> {
  const tabs = await chrome.tabs.query({});
  return tabs.flatMap((tab) => tab.id !== undefined && isChatGptUrl(tab.url)
    ? [{ id: tab.id, title: tab.title || "ChatGPT", url: tab.url!, windowId: tab.windowId }]
    : []);
}

export async function connectChatGptTab(session: SessionState, tabId: number): Promise<ChatGptState> {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || tab.id === undefined || !isChatGptUrl(tab.url)) {
    throw new Error("The selected ChatGPT tab is missing or is no longer open.");
  }
  const sessionId = session.id ?? "idle";
  const current = await loadState(sessionId);
  const next: ChatGptState = {
    ...current,
    tabId: tab.id,
    tabTitle: tab.title || "ChatGPT",
    tabUrl: tab.url!,
    tabWindowId: tab.windowId,
  };
  await Promise.all([
    saveState(next),
    saveConnection({
      tabId: tab.id,
      tabTitle: tab.title || "ChatGPT",
      tabUrl: tab.url!,
      tabWindowId: tab.windowId,
    }),
  ]);
  return next;
}

export async function confirmChatGptSubmission(sessionId: string, pendingCursor: number, tabId?: number): Promise<ChatGptState> {
  const state = await loadState(sessionId);
  if (state.tabId !== tabId || state.pendingCursor !== pendingCursor) return state;
  const next = { ...state, cursor: pendingCursor, pendingCursor: null, draftCursor: pendingCursor };
  await saveState(next);
  return next;
}

type PendingDraft = { sessionId: string; pendingCursor: number };

export function insertPromptInjected(prompt: string, pending: PendingDraft | null, submit = false):
  { ok: true; diagnostics: ChatGptDiagnostic[] } | { ok: false; error: string; diagnostics: ChatGptDiagnostic[] } {
  const diagnostics: Array<{step:string;ok:boolean;error?:string}> = [];
  try {
    const editor = document.querySelector<HTMLTextAreaElement>("#prompt-textarea")
      ?? document.querySelector<HTMLElement>('div[contenteditable="true"][role="textbox"]')
      ?? document.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]')
      ?? document.querySelector<HTMLElement>("textarea[placeholder]");
    if (!editor) {
      const error = "The ChatGPT conversation input was not found. Keep the conversation open and retry.";
      diagnostics.push({ step: "ChatGPT input element located", ok: false, error });
      return { ok: false, error, diagnostics };
    }
    diagnostics.push({ step: "ChatGPT input element located", ok: true });
    const readDraft = () => editor instanceof HTMLTextAreaElement
      ? editor.value
      : editor.innerText;
    const existing = readDraft();
    if (existing.trim() && existing !== prompt && !window.confirm("Replace the existing ChatGPT draft with the CueFlick prompt?")) {
      diagnostics.push({ step: "Prompt insertion verified", ok: false, error: "User cancelled draft replacement." });
      return { ok: false, error: "Existing ChatGPT draft was preserved; insertion was cancelled.", diagnostics };
    }

    if (editor instanceof HTMLTextAreaElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (setter) setter.call(editor, prompt);
      else editor.value = prompt;
      editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }));
    } else {
      editor.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.deleteContents();
      selection?.removeAllRanges();
      selection?.addRange(range);
      const inserted = document.execCommand("insertText", false, prompt);
      if (!inserted) {
        editor.textContent = prompt;
        editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }));
      }
    }
    editor.dispatchEvent(new InputEvent("change", { bubbles: true }));
    editor.focus();

    const receivedText = readDraft();
    // Rich editors represent line breaks as paragraphs or adjacent divs.
    const normalize = (value: string) => value.trim().replace(/\s+/g, " ");
    if (normalize(receivedText) !== normalize(prompt)) {
      const error = `ChatGPT did not accept the prompt text. Composer contained: ${receivedText.slice(0, 120) || "(empty)"}`;
      diagnostics.push({ step: "Prompt insertion verified", ok: false, error });
      return { ok: false, error, diagnostics };
    }
    diagnostics.push({ step: "Prompt insertion verified", ok: true });

    const global = window as typeof window & {
      __cueFlickDraftListener?: AbortController;
    };
    global.__cueFlickDraftListener?.abort();
    if (pending) {
      const controller = new AbortController();
      global.__cueFlickDraftListener = controller;
      const options = { capture: true, signal: controller.signal };
      const confirmIfConsumed = () => {
        if (normalize(readDraft()) !== normalize(prompt)) return;
        setTimeout(() => {
          if (controller.signal.aborted || readDraft().trim()) return;
          controller.abort();
          void chrome.runtime.sendMessage({ type: "CHATGPT_SUBMITTED", ...pending });
        }, 0);
      };
      document.addEventListener("click", (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('button[data-testid="send-button"], button[aria-label*="Send"]')) confirmIfConsumed();
      }, options);
      editor.addEventListener("keydown", (event) => {
        const keyboard = event as KeyboardEvent;
        if (keyboard.key === "Enter" && !keyboard.shiftKey && !keyboard.isComposing) confirmIfConsumed();
      }, options);
    }
    if (submit) {
      const sendButton = document.querySelector<HTMLButtonElement>('button[data-testid="send-button"]:not([disabled]), button[aria-label*="Send"]:not([disabled])');
      if (sendButton && !sendButton.getAttribute("aria-disabled")) {
        sendButton.click();
        diagnostics.push({ step: "Automatic Send attempted", ok: true });
      } else {
        diagnostics.push({ step: "Automatic Send attempted", ok: false, error: "Send was unavailable; manual Send fallback remains." });
      }
    }
    return { ok: true, diagnostics };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown ChatGPT injection exception.";
    diagnostics.push({ step: "Prompt insertion verified", ok: false, error: message });
    return { ok: false, error: `ChatGPT injection exception: ${message}`, diagnostics };
  }
}

async function transferPrompt(prompt: string, pending: PendingDraft | null, senderTabId?: number,
  diagnostics = [diagnostic("Background message received", true)], submit = false) {
  const [tabs, connection] = await Promise.all([listChatGptTabs(), loadConnection()]);
  const tab = tabs.find(candidate => candidate.id === senderTabId)
    ?? tabs.find(candidate => candidate.id === connection?.tabId)
    ?? (tabs.length === 1 ? tabs[0] : undefined);
  if (!tab) {
    const error = tabs.length ? "Choose a ChatGPT tab using Connect existing ChatGPT tab." : "No open ChatGPT tab was found.";
    diagnostics.push(diagnostic("Target ChatGPT tab identified", false, error));
    return { ok: false, error, diagnostics } as const;
  }
  diagnostics.push(diagnostic("Target ChatGPT tab identified", true));
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] }, func: insertPromptInjected, args: [prompt, pending, submit],
    });
    const result = injection?.result;
    diagnostics.push(diagnostic("Script injection succeeded", true));
    if (result) diagnostics.push(...result.diagnostics);
    if (!result?.ok) return { ok: false, error: result?.error ?? "No result returned by script injection.", diagnostics } as const;
  } catch (cause) {
    const error = `ChatGPT injection failed: ${cause instanceof Error ? cause.message : cause}`;
    diagnostics.push(diagnostic("Script injection succeeded", false, error));
    return { ok: false, error, diagnostics } as const;
  }
  await saveConnection({ tabId: tab.id, tabTitle: tab.title, tabUrl: tab.url, tabWindowId: tab.windowId });
  return { ok: true, tab, diagnostics } as const;
}

export function transferChatGptTest(senderTabId?: number) {
  return transferPrompt("CueFlick ChatGPT connection test", null, senderTabId);
}

export async function updateContinuousChatGptDraft(
  session: SessionState,
  capture: CaptureSnapshot | null,
): Promise<{ ok: true; updated: boolean; draftCursor: number } | { ok: false; error: string }> {
  if (session.status !== "running" && session.status !== "paused") return { ok: true, updated: false, draftCursor: 0 };
  if (!session.id) return { ok: true, updated: false, draftCursor: 0 };
  if (!(await continuousDraftEnabled())) return { ok: true, updated: false, draftCursor: 0 };
  const state = await loadState(session.id);
  const segments = capture?.transcript.segments ?? [];
  const draftCursor = state.draftCursor ?? 0;
  const appendix = buildDraftAppendix(segments, draftCursor, segments.length);
  if (!appendix.segmentCount) return { ok: true, updated: false, draftCursor };

  const [tabs, connection] = await Promise.all([listChatGptTabs(), loadConnection()]);
  const tab = tabs.find((candidate) => candidate.id === connection?.tabId) ?? (tabs.length === 1 ? tabs[0] : undefined);
  if (!tab) return { ok: false, error: "No connected ChatGPT tab is available for the continuous draft." };

  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: appendDraftInjected,
      args: [state.draftText ?? "", appendix.text],
    });
    const result = injection?.result;
    if (!result?.ok) return { ok: false, error: result?.error ?? "No result returned while updating the ChatGPT draft." };
    await Promise.all([
      saveConnection({ tabId: tab.id, tabTitle: tab.title, tabUrl: tab.url, tabWindowId: tab.windowId }),
      saveState({ ...state, tabId: tab.id, tabTitle: tab.title, tabUrl: tab.url, tabWindowId: tab.windowId,
        draftCursor: appendix.nextCursor, draftText: result.draftText }),
    ]);
    return { ok: true, updated: true, draftCursor: appendix.nextCursor };
  } catch (error) {
    return { ok: false, error: `ChatGPT draft update failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function appendDraftInjected(previousDraft: string, addition: string):
  { ok: true; draftText: string; diagnostics: ChatGptDiagnostic[] } | { ok: false; error: string; diagnostics: ChatGptDiagnostic[] } {
  const diagnostics: Array<{step:string;ok:boolean;error?:string}> = [];
  try {
    const editor = document.querySelector<HTMLTextAreaElement>("#prompt-textarea")
      ?? document.querySelector<HTMLElement>('div[contenteditable="true"][role="textbox"]')
      ?? document.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]')
      ?? document.querySelector<HTMLElement>("textarea[placeholder]");
    if (!editor) {
      const error = "The ChatGPT conversation input was not found.";
      diagnostics.push({ step: "ChatGPT input element located", ok: false, error });
      return { ok: false, error, diagnostics };
    }
    diagnostics.push({ step: "ChatGPT input element located", ok: true });
    const readDraft = () => editor instanceof HTMLTextAreaElement
      ? editor.value
      : editor.innerText;
    const existing = readDraft().trim();
    const base = !previousDraft || existing === previousDraft ? existing : existing;
    const draftText = base ? `${base}\n${addition}` : addition;
    if (editor instanceof HTMLTextAreaElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (setter) setter.call(editor, draftText);
      else editor.value = draftText;
      editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: draftText }));
    } else {
      editor.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.deleteContents();
      selection?.removeAllRanges();
      selection?.addRange(range);
      const inserted = document.execCommand("insertText", false, draftText);
      if (!inserted) {
        editor.textContent = draftText;
        editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: draftText }));
      }
    }
    editor.dispatchEvent(new InputEvent("change", { bubbles: true }));
    editor.focus();
    const received = readDraft().trim();
    if (!received.includes(addition)) {
      const error = "ChatGPT did not retain the appended transcript text.";
      diagnostics.push({ step: "Prompt insertion verified", ok: false, error });
      return { ok: false, error, diagnostics };
    }
    diagnostics.push({ step: "Prompt insertion verified", ok: true });
    return { ok: true, draftText: received, diagnostics };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown draft update exception.";
    return { ok: false, error: `ChatGPT draft update failed: ${message}`, diagnostics: [
      { step: "Prompt insertion verified", ok: false, error: message },
    ] };
  }
}

export async function transferWhatToSay(
  session: SessionState,
  capture: CaptureSnapshot | null,
  senderTabId?: number,
): Promise<{ ok: true; prompt: string; pendingCursor: number; cursor: number; tab: ChatGptTab; diagnostics: ChatGptDiagnostic[] } | { ok: false; error: string; diagnostics: ChatGptDiagnostic[] }> {
  const diagnostics: ChatGptDiagnostic[] = [diagnostic("Background message received", true)];
  const sessionId = session.id;
  if (!sessionId) {
    const error = "Start or restore a session before using What to Say.";
    diagnostics.push(diagnostic("Transcript snapshot retrieved", false, error));
    return { ok: false, error, diagnostics };
  }
  const state = await loadState(sessionId);
  const segments = (capture?.transcript.segments ?? []).map((segment) => ({ ...segment }));
  diagnostics.push(diagnostic("Transcript snapshot retrieved", true));
  const retryEndCursor = state.pendingCursor == null ? segments.length : state.pendingCursor;
  const prepared = buildWhatToSayPrompt(session.prompt, segments, state.cursor, retryEndCursor);
  diagnostics.push(diagnostic("Prompt generated", true));
  if (prepared.newSegmentCount === 0) {
    const error = "No new transcript text is available yet.";
    return { ok: false, error, diagnostics };
  }

  const pendingCursor = prepared.nextCursor;
  const result = await transferPrompt(prepared.prompt, { sessionId, pendingCursor }, senderTabId, diagnostics, true);
  if (!result.ok) return result;
  const { tab } = result;
  await saveState({ ...state, tabId: tab.id, tabTitle: tab.title, tabUrl: tab.url, tabWindowId: tab.windowId, pendingCursor });
  return { ...result, prompt: prepared.prompt, pendingCursor, cursor: state.cursor };
}
