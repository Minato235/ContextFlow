export type WidgetMode = "Mini" | "Compact" | "Expanded";

export function normalizeWidgetMode(value: unknown): WidgetMode {
  return value === "Mini" || value === "Expanded" || value === "Compact"
    ? value
    : "Compact";
}

export function clampWidgetPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const boundedWidth = Math.max(1, Math.min(width, viewportWidth));
  const boundedHeight = Math.max(1, Math.min(height, viewportHeight));
  return {
    x: Math.max(0, Math.min(Number.isFinite(x) ? x : 0, viewportWidth - boundedWidth)),
    y: Math.max(0, Math.min(Number.isFinite(y) ? y : 0, viewportHeight - boundedHeight)),
  };
}
