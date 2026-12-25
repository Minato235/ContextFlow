import type { TranscriptSegment } from "../transcription/types";

export const CHATGPT_STATE_KEY = "cueflick.chatgpt.state.v1";
export const CHATGPT_CONNECTION_KEY = "cueflick.chatgpt.connection.v1";
export const CHATGPT_DRAFT_KEY = "cueflick.chatgpt.continuous-draft.v1";

export interface ChatGptConnection {
  tabId: number;
  tabTitle: string;
  tabUrl: string;
  tabWindowId: number;
}

export interface ChatGptState {
  sessionId: string;
  tabId: number | null;
  cursor: number;
  pendingCursor: number | null;
  tabTitle: string;
  tabUrl: string;
  tabWindowId: number;
  draftCursor: number;
  draftText: string;
}

export interface ChatGptTab {
  id: number;
  title: string;
  url: string;
  windowId: number;
}

export function createChatGptState(sessionId: string): ChatGptState {
  return { sessionId, tabId: null, cursor: 0, pendingCursor: null, tabTitle: "", tabUrl: "", tabWindowId: 0, draftCursor: 0, draftText: "" };
}

export function buildDraftAppendix(segments: TranscriptSegment[], cursor: number, endCursor = segments.length): {
  text: string;
  nextCursor: number;
  segmentCount: number;
} {
  const boundedEnd = Math.max(0, Math.min(endCursor, segments.length));
  const start = Math.max(0, Math.min(cursor, boundedEnd));
  const lines = segments.slice(start, boundedEnd).filter((segment) => segment.text.trim()).map((segment) => {
    const speaker = segment.source === "microphone" ? "Microphone" : segment.source === "tab" ? "Meeting tab" : "Speaker";
    return `${speaker}: ${segment.text.trim()}`;
  });
  return { text: lines.join("\n"), nextCursor: boundedEnd, segmentCount: lines.length };
}

export function buildWhatToSayPrompt(context: string, segments: TranscriptSegment[], cursor: number, endCursor = segments.length): {
  prompt: string;
  nextCursor: number;
  newSegmentCount: number;
} {
  const boundedEnd = Math.max(0, Math.min(endCursor, segments.length));
  const start = Math.max(0, Math.min(cursor, boundedEnd));
  const latest = segments.slice(start, boundedEnd).filter((segment) => segment.text.trim());
  const conversation = latest.map((segment) => {
    const speaker = segment.source === "microphone" ? "Microphone" : segment.source === "tab" ? "Meeting tab" : "Speaker";
    return `${speaker}: ${segment.text.trim()}`;
  }).join("\n");
  const contextLine = context.trim();
  const prompt = [
    "You are helping in a live meeting. Based only on the new conversation below, suggest concise, useful things the user could say next.",
    contextLine ? `Meeting context:\n${contextLine}` : "",
    conversation ? `New conversation:\n${conversation}` : "New conversation:\n(No new transcript text)",
    "Respond with: (1) a short best reply, (2) one alternative reply, and (3) a one-line caveat or question if needed.",
  ].filter(Boolean).join("\n\n");
  return { prompt, nextCursor: boundedEnd, newSegmentCount: latest.length };
}
