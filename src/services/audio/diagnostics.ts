export const SAMPLE_TIMEOUT_MS = 3_000;

export function sourceHealth({
  paused, ended, muted, contextRunning, elapsedSinceSample,
}: {
  paused: boolean;
  ended: string;
  muted: boolean;
  contextRunning: boolean;
  elapsedSinceSample: number;
}): { state: "listening" | "paused" | "interrupted" | "ended"; diagnostic: string } {
  if (ended) return { state: "ended", diagnostic: ended };
  if (paused) return { state: "paused", diagnostic: "Paused" };
  if (muted) return { state: "interrupted", diagnostic: "Source temporarily muted or unavailable." };
  if (!contextRunning) return { state: "interrupted", diagnostic: "Audio engine interrupted." };
  if (elapsedSinceSample >= SAMPLE_TIMEOUT_MS) {
    return { state: "interrupted", diagnostic: "No audio samples received for 3 seconds." };
  }
  return { state: "listening", diagnostic: "" };
}

export function microphoneError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone access was denied. Allow it in CueFlick’s microphone setup and check macOS microphone permissions for Chrome.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No usable microphone was found. Check your input device and try again.";
    case "NotReadableError":
    case "AbortError":
      return "The microphone could not be opened. Check that it is connected and available.";
    default:
      return "Could not access the microphone.";
  }
}

export function meterLevel(rms: number): number {
  const decibels = 20 * Math.log10(Math.max(rms, 0.000_001));
  return Math.max(0, Math.min(1, (decibels + 60) / 60));
}
