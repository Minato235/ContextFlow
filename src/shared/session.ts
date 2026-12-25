export const SESSION_STORAGE_KEY = "contextflow.session.v1";
export const SESSION_SCHEMA_VERSION = 1 as const;

export type SessionStatus = "idle" | "running" | "paused" | "ended";

export interface SessionState {
  schemaVersion: typeof SESSION_SCHEMA_VERSION;
  id: string | null;
  status: SessionStatus;
  capture?: true;
  prompt: string;
  startedAt: number | null;
  resumedAt: number | null;
  accumulatedMs: number;
  endedAt: number | null;
  updatedAt: number;
}

export type SessionCommand =
  | { type: "START"; capture?: true }
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | { type: "END" }
  | { type: "UPDATE_PROMPT"; prompt: string };

export type RuntimeMessage =
  | { type: "GET_SESSION_STATE" }
  | { type: "SESSION_COMMAND"; command: SessionCommand };

export type RuntimeResponse =
  | { ok: true; state: SessionState }
  | { ok: false; error: string };

export function createInitialSessionState(now = Date.now()): SessionState {
  return {
    schemaVersion: SESSION_SCHEMA_VERSION,
    id: null,
    status: "idle",
    prompt: "",
    startedAt: null,
    resumedAt: null,
    accumulatedMs: 0,
    endedAt: null,
    updatedAt: now,
  };
}

export function isSessionState(value: unknown): value is SessionState {
  if (!value || typeof value !== "object") return false;

  const state = value as Partial<SessionState>;
  return (
    state.schemaVersion === SESSION_SCHEMA_VERSION &&
    (state.id === null || typeof state.id === "string") &&
    ["idle", "running", "paused", "ended"].includes(state.status ?? "") &&
    typeof state.prompt === "string" &&
    (state.startedAt === null || typeof state.startedAt === "number") &&
    (state.resumedAt === null || typeof state.resumedAt === "number") &&
    typeof state.accumulatedMs === "number" &&
    (state.endedAt === null || typeof state.endedAt === "number") &&
    typeof state.updatedAt === "number"
  );
}

export function getElapsedMs(state: SessionState, now = Date.now()): number {
  if (state.status === "running" && state.resumedAt !== null) {
    return Math.max(0, state.accumulatedMs + now - state.resumedAt);
  }

  return Math.max(0, state.accumulatedMs);
}

export function applySessionCommand(
  state: SessionState,
  command: SessionCommand,
  now = Date.now(),
  createId: () => string = () => crypto.randomUUID(),
): SessionState {
  switch (command.type) {
    case "START":
      if (state.status === "running" || state.status === "paused") return state;
      return {
        ...createInitialSessionState(now),
        id: createId(),
        status: "running",
        ...(command.capture ? { capture: true as const } : {}),
        prompt: state.prompt,
        startedAt: now,
        resumedAt: now,
      };

    case "PAUSE":
      if (state.status !== "running") return state;
      return {
        ...state,
        status: "paused",
        accumulatedMs: getElapsedMs(state, now),
        resumedAt: null,
        updatedAt: now,
      };

    case "RESUME":
      if (state.status !== "paused") return state;
      return {
        ...state,
        status: "running",
        resumedAt: now,
        updatedAt: now,
      };

    case "END":
      if (state.status !== "running" && state.status !== "paused") return state;
      return {
        ...state,
        status: "ended",
        accumulatedMs: getElapsedMs(state, now),
        resumedAt: null,
        endedAt: now,
        updatedAt: now,
      };

    case "UPDATE_PROMPT":
      return {
        ...state,
        prompt: command.prompt.slice(0, 1000),
        updatedAt: now,
      };
  }
}

export function formatElapsedTime(milliseconds: number): string {
  const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}
