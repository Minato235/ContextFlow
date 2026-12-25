import {
  beginArmedCapture, captureCommand, captureView, getSession, serializeCapture, sessionCommand, tabClosed,
} from "./capture";
import type { TranscriptionModel } from "../services/transcription/models";
import type { CaptureResponse, DesktopRequest } from "../services/audio/types";
import type { RuntimeMessage, RuntimeResponse } from "../shared/session";
import {
  chatGptStatus,
  connectChatGptTab,
  confirmChatGptSubmission,
  listChatGptTabs,
  transferChatGptTest,
  transferWhatToSay,
  continuousDraftEnabled,
  setContinuousDraftEnabled,
  updateContinuousChatGptDraft,
} from "./chatgpt";
import { isSupportedRuntimeMessageType, runtimeMessageType } from "./runtime-router";

// Only a toolbar invocation mounts the widget or completes an armed tab request.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(console.warn);
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined && /^https?:\/\//.test(tab.url ?? "") && !tab.url?.startsWith("https://chromewebstore.google.com/")) {
    void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["scripts/widget.js"] }).catch((error: unknown) => {
      console.warn("Could not mount the CueFlick widget", error);
      void chrome.storage.local.set({
        "cueflick.widget.error": error instanceof Error ? error.message : "The widget could not be mounted on this page.",
      });
      if (tab.windowId !== undefined) {
        void chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.warn);
      }
    });
  } else {
    void chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.warn);
  }
  void serializeCapture(() => beginArmedCapture(tab.id)).catch(console.warn);
});

chrome.tabs.onRemoved.addListener((id) => {
  void serializeCapture(() => tabClosed(id)).catch(console.warn);
});

// Keep a fast manual Send or overlapping requests ordered with pending-cursor writes.
let chatGptOperation: Promise<void> = Promise.resolve();
function serializeChatGpt<T>(task: () => Promise<T>): Promise<T> {
  const result = chatGptOperation.then(task);
  chatGptOperation = result.then(() => {}, () => {});
  return result;
}

chrome.runtime.onMessage.addListener((
  message: RuntimeMessage | DesktopRequest
    | { type: "PING" }
    | { type: "OPEN_WORKSPACE" }
    | { type: "START_WIDGET_CAPTURE"; includeTab: boolean; model: TranscriptionModel }
    | { type: "CHATGPT_SUBMITTED"; sessionId: string; pendingCursor: number }
    | { type: "CHATGPT_LIST_TABS" }
    | { type: "CHATGPT_CONNECT"; tabId: number }
    | { type: "CHATGPT_STATUS" }
    | { type: "CHATGPT_TEST" }
    | { type: "CHATGPT_DRAFT_STATUS" }
    | { type: "CHATGPT_DRAFT_SET"; enabled: boolean }
    | { type: "WHAT_TO_SAY" },
  sender,
  respond: (response: RuntimeResponse | CaptureResponse | { ok: true } | { ok: false; error: string } | unknown) => void,
) => {
  if (!message || typeof message !== "object" || "target" in message) return false;
  if (message.type === "CHATGPT_SUBMITTED") {
    if (sender.id !== chrome.runtime.id) return false;
    const { sessionId, pendingCursor } = message;
    void serializeChatGpt(() => confirmChatGptSubmission(sessionId, pendingCursor, sender.tab?.id))
      .then(() => respond({ ok: true }), () => respond({ ok: false, error: "Could not confirm ChatGPT submission." }));
    return true;
  }
  if (sender.id !== chrome.runtime.id) return false;
  const widget = sender.tab?.id !== undefined && sender.frameId === 0 && /^https?:\/\//.test(sender.url ?? "");
  if (!widget && sender.url?.split("#")[0] !== chrome.runtime.getURL("sidepanel.html")) return false;
  if (!isSupportedRuntimeMessageType(message)) {
    const type = runtimeMessageType(message) ?? "missing";
    respond({ ok: false, error: `Unsupported message type: ${type}` });
    return true;
  }
  if (widget && message.type === "START_CAPTURE") return false;
  if (widget && message.type === "START_WIDGET_CAPTURE") {
    message = { type: "START_CAPTURE", model: message.model, preview: false, tabId: message.includeTab ? sender.tab!.id : undefined };
  }
  if (message.type === "OPEN_WORKSPACE" && widget) {
    void chrome.sidePanel.open({ windowId: sender.tab!.windowId }).then(() => respond({ ok: true }),
      () => respond({ ok: false, error: "Open CueFlick from Chrome’s side panel menu." }));
    return true;
  }
  const handle = async (): Promise<RuntimeResponse | CaptureResponse | { ok: true } | { ok: false; error: string } | unknown> => {
    switch (message?.type) {
      case "PING":
        return { ok: true, type: "PONG", build: "cueflick-chatgpt-transfer-v2" };
      case "GET_SESSION_STATE":
        return { ok: true, state: await serializeCapture(getSession) };
      case "SESSION_COMMAND": {
        const { command } = message;
        const state = command.type === "UPDATE_PROMPT"
          ? await sessionCommand(command)
          : await serializeCapture(() => sessionCommand(command));
        return { ok: true, state };
      }
      case "GET_CAPTURE":
        return { ok: true, view: await captureView() };
      case "START_CAPTURE":
      case "CANCEL_CAPTURE":
      case "PLAY_CLIP":
        return { ok: true, view: await serializeCapture(() => captureCommand(message)) };
      case "CHATGPT_LIST_TABS":
        return { ok: true, tabs: await listChatGptTabs() };
      case "CHATGPT_CONNECT": {
        const session = await getSession();
        const { tabId } = message;
        return serializeChatGpt(async () => ({ ok: true, state: await connectChatGptTab(session, tabId) }));
      }
      case "CHATGPT_STATUS": {
        const session = await getSession();
        return serializeChatGpt(async () => ({ ok: true, ...await chatGptStatus(session) }));
      }
      case "CHATGPT_TEST":
        return serializeChatGpt(() => transferChatGptTest(sender.tab?.id));
      case "CHATGPT_DRAFT_STATUS":
        return { ok: true, enabled: await continuousDraftEnabled() };
      case "CHATGPT_DRAFT_SET":
        await serializeChatGpt(() => setContinuousDraftEnabled(message.enabled));
        return { ok: true, enabled: message.enabled };
      case "WHAT_TO_SAY":
        return serializeChatGpt(async () => {
          const session = await getSession();
          const capture = await captureView();
          return transferWhatToSay(session, capture.capture, sender.tab?.id);
        });
      default:
        return { ok: false, error: "Unsupported message." };
    }
  };
  let responded = false;
  const respondOnce = (response: unknown): void => {
    if (responded) return;
    responded = true;
    respond(response);
  };
  void handle().then(respondOnce, (error: unknown) => {
    respondOnce({ ok: false, error: error instanceof Error ? error.message : "CueFlick could not update the session." });
  });
  return true;
});

async function runContinuousDraftUpdate(): Promise<void> {
  if (!(await continuousDraftEnabled())) return;
  const session = await getSession();
  if (session.status !== "running" && session.status !== "paused") return;
  const capture = await captureView();
  await serializeChatGpt(() => updateContinuousChatGptDraft(session, capture.capture));
}

setInterval(() => {
  void runContinuousDraftUpdate().catch((error: unknown) => {
    console.warn("Continuous ChatGPT draft update failed", error);
  });
}, 2500);
