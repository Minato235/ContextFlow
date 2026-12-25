export type AssistanceAction = "what-to-say" | "summarise" | "explain";

export interface AssistanceRequest {
  action: AssistanceAction;
  customPrompt: string;
  transcript: string;
}

/** Boundary for future, privacy-preserving assistance implementations. */
export interface AssistanceService {
  run(request: AssistanceRequest): Promise<string>;
}

export interface ChatGptTab {
  id: number;
  title: string;
  url: string;
  windowId: number;
}

export interface ChatGptStatus {
  tab: ChatGptTab | null;
  cursor: number;
  pendingCursor: number | null;
}

export type ChatGptTransferResult = {
  ok: true;
  tab: ChatGptTab;
  manualSend: true;
  pendingCursor: number;
  cursor: number;
} | {
  ok: false;
  error: string;
};
