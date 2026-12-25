export const SUPPORTED_RUNTIME_MESSAGE_TYPES = [
  "PING",
  "GET_SESSION_STATE",
  "SESSION_COMMAND",
  "GET_CAPTURE",
  "START_CAPTURE",
  "CANCEL_CAPTURE",
  "PLAY_CLIP",
  "OPEN_WORKSPACE",
  "START_WIDGET_CAPTURE",
  "CHATGPT_SUBMITTED",
  "CHATGPT_LIST_TABS",
  "CHATGPT_CONNECT",
  "CHATGPT_STATUS",
  "CHATGPT_TEST",
  "CHATGPT_DRAFT_STATUS",
  "CHATGPT_DRAFT_SET",
  "WHAT_TO_SAY",
] as const;

export type SupportedRuntimeMessageType = (typeof SUPPORTED_RUNTIME_MESSAGE_TYPES)[number];

export function runtimeMessageType(value: unknown): string | null {
  return value && typeof value === "object" && typeof (value as {type?: unknown}).type === "string"
    ? (value as {type: string}).type
    : null;
}

export function isSupportedRuntimeMessageType(value: unknown): boolean {
  const type = runtimeMessageType(value);
  return type !== null && (SUPPORTED_RUNTIME_MESSAGE_TYPES as readonly string[]).includes(type);
}
