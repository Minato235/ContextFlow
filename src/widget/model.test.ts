import { describe, expect, it } from "vitest";
import { clampWidgetPosition, normalizeWidgetMode } from "./model";

describe("floating widget geometry", () => {
  it("defaults to Compact and accepts the three supported modes", () => {
    expect(normalizeWidgetMode(undefined)).toBe("Compact");
    expect(normalizeWidgetMode("Mini")).toBe("Mini");
    expect(normalizeWidgetMode("Compact")).toBe("Compact");
    expect(normalizeWidgetMode("Expanded")).toBe("Expanded");
  });

  it("clamps saved and dragged positions to all viewport edges", () => {
    expect(clampWidgetPosition(-50, -20, 300, 200, 280, 600)).toEqual({ x: 0, y: 0 });
    expect(clampWidgetPosition(1000, 1000, 300, 200, 280, 600)).toEqual({ x: 0, y: 400 });
  });

  it("keeps an oversized widget within the viewport", () => {
    expect(clampWidgetPosition(40, 40, 500, 900, 320, 480)).toEqual({ x: 0, y: 0 });
  });
});
