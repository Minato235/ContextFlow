import { describe, expect, it } from "vitest";
import { isSupportedRuntimeMessageType, runtimeMessageType } from "./runtime-router";

describe("background runtime message routing", () => {
  it("recognizes the ChatGPT test message", () => {
    expect(runtimeMessageType({ type: "CHATGPT_TEST" })).toBe("CHATGPT_TEST");
    expect(isSupportedRuntimeMessageType({ type: "CHATGPT_TEST" })).toBe(true);
  });

  it("recognizes all current widget and side-panel message types", () => {
    for (const type of [
      "PING",
      "WHAT_TO_SAY",
      "CHATGPT_LIST_TABS",
      "CHATGPT_CONNECT",
      "CHATGPT_STATUS",
      "CHATGPT_TEST",
      "CHATGPT_DRAFT_STATUS",
      "CHATGPT_DRAFT_SET",
      "CHATGPT_SUBMITTED",
      "GET_CAPTURE",
      "GET_SESSION_STATE",
    ]) {
      expect(isSupportedRuntimeMessageType({ type })).toBe(true);
    }
  });

  it("rejects unknown or malformed messages instead of routing them to capture", () => {
    expect(isSupportedRuntimeMessageType({ type: "UNKNOWN_ACTION" })).toBe(false);
    expect(isSupportedRuntimeMessageType(null)).toBe(false);
    expect(isSupportedRuntimeMessageType({})).toBe(false);
  });
});
