import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendDraftInjected,
  confirmChatGptSubmission,
  insertPromptInjected,
  transferChatGptTest,
  transferWhatToSay,
} from "./chatgpt";

afterEach(() => vi.unstubAllGlobals());

describe("ChatGPT script injection", () => {
  it("defines the continuous draft append injector without external helpers", () => {
    expect(appendDraftInjected.toString()).not.toContain("buildDraftAppendix");
    expect(appendDraftInjected.toString()).not.toContain("transferPrompt");
  });
  it("passes the fixed message to the shared injector and saves the selected tab", async () => {
    const executeScript = vi.fn(async () => [{ result: { ok: true, diagnostics: [] } }]);
    const save = vi.fn();
    vi.stubGlobal("chrome", {
      storage: { local: { get: vi.fn(async () => ({})), set: save, remove: vi.fn(async () => {}) } },
      tabs: {
        query: vi.fn(async () => [{ id: 42, title: "ChatGPT", url: "https://chatgpt.com/", windowId: 1 }]),
      },
      scripting: { executeScript },
    });

    const result = await transferChatGptTest();
    expect(result.ok).toBe(true);
    expect(save).toHaveBeenCalledWith({ "cueflick.chatgpt.connection.v1": expect.objectContaining({ tabId: 42 }) });
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 42, frameIds: [0] }, func: insertPromptInjected,
      args: ["CueFlick ChatGPT connection test", null, false],
    });
  });

  it("keeps a newer session's cursor when an old page confirms a draft", async () => {
    const set = vi.fn();
    vi.stubGlobal("chrome", { storage: { local: {
      get: async () => ({ "cueflick.chatgpt.state.v1": { sessionId: "new", tabId: 42, pendingCursor: 1 } }), set,
    } } });
    await confirmChatGptSubmission("old", 1, 42);
    await confirmChatGptSubmission("new", 1, 97);
    expect(set).not.toHaveBeenCalled();
  });

  it("requires a choice when multiple tabs are open and none is selected", async () => {
    const tab = { url: "https://chatgpt.com/", windowId: 1 };
    vi.stubGlobal("chrome", {
      storage: { local: { get: async () => ({}) } },
      tabs: { query: async () => [{ ...tab, id: 1 }, { ...tab, id: 2 }] },
    });
    expect(await transferChatGptTest()).toMatchObject({ ok: false, error: expect.stringContaining("Choose") });
  });

  it("reports injection exceptions instead of returning no result", async () => {
    vi.stubGlobal("chrome", {
      storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}), remove: vi.fn(async () => {}) } },
      tabs: {
        query: vi.fn(async () => [{ id: 42, title: "ChatGPT", url: "https://chatgpt.com/", windowId: 1 }]),
      },
      scripting: {
        executeScript: vi.fn(async () => { throw new Error("Cannot access a chrome:// URL"); }),
      },
    });
    const result = await transferChatGptTest();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("ChatGPT injection failed");
      expect(result.error).toContain("Cannot access");
    }
  });

  it("uses a verified ChatGPT sender tab even without a session-bound connection", async () => {
    const executeScript = vi.fn(async () => [{
      frameId: 0,
      result: {
        ok: true,
        receivedText: "Meeting prompt",
        diagnostics: [{ step: "Prompt insertion verified", ok: true }],
      },
    }]);
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => {}),
          remove: vi.fn(async () => {}),
        },
      },
      tabs: {
        query: vi.fn(async () => [{ id: 99, url: "https://chatgpt.com/", windowId: 1 }, {
          id: 42,
          title: "ChatGPT",
          url: "https://chatgpt.com/c/verified",
          windowId: 1,
          active: true,
        }]),
      },
      scripting: { executeScript },
    });

    const session = {
      schemaVersion: 1,
      id: "session-1",
      status: "running",
      capture: true,
      prompt: "Review the decision",
      startedAt: 1,
      resumedAt: 1,
      accumulatedMs: 0,
      endedAt: null,
      updatedAt: 1,
    } as const;
    const capture = {
      sources: [],
      paused: false,
      transcript: {
        state: "ready",
        progress: 100,
        message: "Ready",
        segments: [{
          id: "1",
          text: "We decided to ship Friday.",
          startMs: 0,
          endMs: 1000,
          isFinal: true,
          source: "microphone",
        }],
      },
    } as unknown as import("../services/audio/types").CaptureSnapshot;

    const result = await transferWhatToSay(session, capture, 42);
    expect(result.ok).toBe(true);
    expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({
      target: { tabId: 42, frameIds: [0] },
      func: insertPromptInjected,
    }));
  });
});
