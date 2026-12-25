import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  loadSessionState: vi.fn(async () => ({ status: "idle" })),
  dispatchSessionCommand: vi.fn(async () => ({ status: "running" })),
}));
vi.mock("./session-store", () => session);

let chromeMock: ReturnType<typeof makeChrome>;
let capture: typeof import("./capture");

function makeChrome() {
  let hasDocument = false;
  const store: Record<string, unknown> = {};
  const sessionStorage = {
    get: vi.fn(async () => ({ ...store })),
    set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, values); }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of [keys].flat()) delete store[key];
    }),
  };
  const runtime = {
    ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
    lastError: undefined as { message: string } | undefined,
    getContexts: vi.fn(async () => hasDocument ? [{}] : []),
    getURL: (path: string) => `chrome-extension://test/${path}`,
    sendMessage: vi.fn(async (_message: unknown) => ({ ok: true, capture: null } as { ok: boolean; capture?: null; error?: string })),
  };
  return {
    runtime,
    storage: { session: sessionStorage, local: { ...sessionStorage } },
    offscreen: {
      Reason: { USER_MEDIA: "USER_MEDIA" },
      createDocument: vi.fn(async () => { hasDocument = true; }),
      closeDocument: vi.fn(async () => { hasDocument = false; }),
    },
    action: { setBadgeText: vi.fn(async () => {}) },
    tabs: { get: vi.fn(async () => ({ active: true })) },
    tabCapture: {
      getMediaStreamId: vi.fn((_options: { targetTabId: number }, respond: (id: string) => void) => respond("tab-stream")),
    },
  };
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  chromeMock = makeChrome();
  vi.stubGlobal("chrome", chromeMock);
  capture = await import("./capture");
});

afterEach(() => vi.unstubAllGlobals());

describe("Start Session", () => {
  it("starts just the microphone when the user has not included a tab", async () => {
    await capture.captureCommand({ type: "START_CAPTURE", preview: false });
    expect(chromeMock.tabCapture.getMediaStreamId).not.toHaveBeenCalled();
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      target: "audio-offscreen",
      command: { type: "START", microphone: true, preview: false, model: "tiny", tab: undefined },
    });
  });

  it("starts both sources immediately when Chrome has already granted the tab", async () => {
    const view = await capture.captureCommand({ type: "START_CAPTURE", preview: true, tabId: 42 });
    expect(view.waitingForTab).toBe(false);
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      target: "audio-offscreen",
      command: { type: "START", microphone: true, preview: true, model: "tiny", tab: { id: 42, streamId: "tab-stream" } },
    });
  });

  it("waits for a toolbar click on the selected tab when Chrome denies the initial request", async () => {
    chromeMock.tabCapture.getMediaStreamId.mockImplementationOnce((_options, respond) => {
      chromeMock.runtime.lastError = { message: "Extension has not been invoked" };
      respond("");
      chromeMock.runtime.lastError = undefined;
    });
    const view = await capture.captureCommand({ type: "START_CAPTURE", preview: true, tabId: 42 });
    expect(view.waitingForTab).toBe(true);
    expect(chromeMock.offscreen.closeDocument).toHaveBeenCalledOnce();
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled();

    await capture.beginArmedCapture(99);
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled();
    await capture.beginArmedCapture(42);
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      target: "audio-offscreen",
      command: { type: "START", microphone: true, preview: true, model: "tiny", tab: { id: 42, streamId: "tab-stream" } },
    });
    expect((await capture.captureView()).waitingForTab).toBe(false);
  });

  it("carries the selected model through delayed tab consent", async () => {
    chromeMock.tabCapture.getMediaStreamId.mockImplementationOnce((_options, respond) => {
      chromeMock.runtime.lastError = { message: "Extension has not been invoked" };
      respond("");
      chromeMock.runtime.lastError = undefined;
    });
    await capture.captureCommand({ type: "START_CAPTURE", preview: false, tabId: 42, model: "base" });
    await capture.beginArmedCapture(42);
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      target: "audio-offscreen",
      command: { type: "START", microphone: true, preview: false, model: "base", tab: { id: 42, streamId: "tab-stream" } },
    });
  });

  it("preserves the previous transcript and reports microphone denial when startup fails", async () => {
    chromeMock.runtime.sendMessage.mockResolvedValueOnce({ ok: false, error: "Microphone access was denied." });
    await expect(capture.captureCommand({ type: "START_CAPTURE", preview: false })).rejects.toThrow("Microphone access was denied.");
    expect(chromeMock.offscreen.closeDocument).toHaveBeenCalled();
    expect(chromeMock.storage.local.remove).not.toHaveBeenCalledWith("contextflow.transcript.v1");
    expect(session.dispatchSessionCommand).not.toHaveBeenCalled();
  });
});
