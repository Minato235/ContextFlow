import { describe, expect, it } from "vitest";
import { normalizeTheme, THEMES } from "./appearance";

describe("appearance preference", () => {
  it("accepts each theme and defaults invalid or missing preferences", () => {
    for (const theme of THEMES) expect(normalizeTheme(theme)).toBe(theme);
    expect(normalizeTheme(undefined)).toBe("midnight-purple");
    expect(normalizeTheme("invalid")).toBe("midnight-purple");
  });
});
