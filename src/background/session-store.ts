import {
  SESSION_STORAGE_KEY,
  applySessionCommand,
  createInitialSessionState,
  isSessionState,
  type SessionCommand,
  type SessionState,
} from "../shared/session";

let pendingUpdate = Promise.resolve<SessionState>(createInitialSessionState());

export async function loadSessionState(): Promise<SessionState> {
  const result = await chrome.storage.local.get(SESSION_STORAGE_KEY);
  const stored = result[SESSION_STORAGE_KEY];

  if (isSessionState(stored)) return stored;

  const initialState = createInitialSessionState();
  await saveSessionState(initialState);
  return initialState;
}

export async function saveSessionState(state: SessionState): Promise<void> {
  await chrome.storage.local.set({ [SESSION_STORAGE_KEY]: state });
}

export function dispatchSessionCommand(command: SessionCommand): Promise<SessionState> {
  pendingUpdate = pendingUpdate
    .catch(() => loadSessionState())
    .then(async () => {
      const current = await loadSessionState();
      const next = applySessionCommand(current, command);
      if (next !== current) await saveSessionState(next);
      return next;
    });

  return pendingUpdate;
}
