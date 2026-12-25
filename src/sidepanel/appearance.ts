export const APPEARANCE_STORAGE_KEY = "cueflick.appearance.v1";
export const THEMES = ["midnight-purple", "porcelain", "deep-plum", "sunset"] as const;
export type Theme = typeof THEMES[number];

export function normalizeTheme(value: unknown): Theme {
  return THEMES.find((theme) => theme === value) ?? "midnight-purple";
}

export function setupAppearance(): void {
  const choices = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="theme"]'));
  const status = document.getElementById("appearance-status")!;
  let revision = 0;
  let saving = 0;
  let writes = Promise.resolve();

  const apply = (value: unknown) => {
    const theme = normalizeTheme(value);
    document.documentElement.dataset.theme = theme;
    for (const choice of choices) choice.checked = choice.value === theme;
  };

  for (const choice of choices) choice.addEventListener("change", () => {
    if (!choice.checked) return;
    const theme = normalizeTheme(choice.value);
    revision++;
    saving++;
    apply(theme);
    status.textContent = "";
    writes = writes.catch(() => {}).then(async () => {
      try {
        await chrome.storage.local.set({ [APPEARANCE_STORAGE_KEY]: theme });
      } catch {
        status.textContent = "Could not save appearance. Your selection is active for this panel.";
      } finally {
        saving--;
      }
    });
  });

  const initialRevision = revision;
  void chrome.storage.local.get(APPEARANCE_STORAGE_KEY).then((stored) => {
    if (revision === initialRevision) apply(stored[APPEARANCE_STORAGE_KEY]);
  }).catch(() => {
    status.textContent = "Could not load the saved appearance.";
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && APPEARANCE_STORAGE_KEY in changes && saving === 0) {
      apply(changes[APPEARANCE_STORAGE_KEY].newValue);
    }
  });
}
