import { describe, expect, it } from "vitest";
import { StyleResolver } from "@/grid/render/StyleResolver";
import { DARK_THEME, LIGHT_THEME } from "@/grid/render/theme";
import { contrast } from "@/lib/contrast";

const hex = (...parts: number[]) => `#${parts.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

describe("text over a fill", () => {
  it.each([LIGHT_THEME, DARK_THEME])("is read over any colour in the $name theme", (theme) => {
    const levels = [0, 51, 102, 119, 153, 204, 255];
    const fills = levels.flatMap((r) => levels.flatMap((g) => levels.map((b) => hex(r, g, b))));
    const styles = new StyleResolver(theme, (id) => (id < fills.length ? { fill: fills[id] } : id === fills.length ? {} : { fill: "#000000", color: "#111111" }));
    for (const [id, fill] of fills.entries()) expect(contrast(styles.get(id).color, fill), fill).toBeGreaterThanOrEqual(4.5);
    expect(styles.get(fills.length).color).toBe(theme.defaultTextColor);
    expect(contrast(theme.defaultTextColor, theme.background)).toBeGreaterThan(10);
    // A colour that somebody chose is theirs.
    expect(styles.get(fills.length + 1).color).toBe("#111111");
  });
});
