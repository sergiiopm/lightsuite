import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CellKind, type CellBar, type CellStyle } from "@/engine/contract";
import { ICON_SETS } from "@/grid/render/marks";
import { DARK_THEME, LIGHT_THEME } from "@/grid/render/theme";
import { contrast } from "@/lib/contrast";
import { chromiumPath, openHarness, startBrowserEnv, type BrowserEnv } from "./browser-env";
import type { Scene } from "./synthetic-engine";

/** What is read over fills, data bars and icons, measured in the pixels of the canvas. */
const FILLS = ["#ffffff", "#ffff00", "#92d050", "#00b0f0", "#4472c4", "#808080", "#ff0000", "#1f3864", "#000000", "#f8696b", "#ffeb84", "#63be7b", "#d9e1f2", "#767676", "#777777"];
const BAR: CellBar = { from: 0, to: 0.7, color: "#638ec6", gradient: true, border: "#638ec6", leftwards: false, axis: null, axisColor: "#000000", hideValue: false };
const BARS: ReadonlyArray<Partial<CellBar>> = [
  {}, { gradient: false }, { gradient: false, color: "#1f3864" }, { color: "#1f3864" }, { color: "#ffb628", border: null },
  { from: 0.4, to: 1, leftwards: true, color: "#d6007b" }, { from: 0, to: 1, color: "#008aef" }, { from: 0.3, to: 0.5, leftwards: true, axis: 0.5, color: "#ff0000" },
];

const scene: Scene = {
  styles: [{}, ...FILLS.map((fill): CellStyle => ({ fill })), { color: "#ff0000", fill: "#00ff00" }, { hAlign: "left" }, { fontSize: 20 }],
  cells: [
    ...FILLS.map((_, i) => [i, 0, "HHHH", CellKind.Text, i + 1] as const),
    // It runs over a dark cell and a light one.
    [0, 2, "HHHHHHHHHHHHHHHHHHHHHHH", CellKind.Text, 0], [0, 3, "", CellKind.Empty, 8], [0, 4, "", CellKind.Empty, 2],
    [1, 2, "HHHH", CellKind.Text, FILLS.length + 1],
    ...BARS.map((bar, i) => [i, 6, "88888888", CellKind.Number, i % 2 ? 0 : FILLS.length + 2, { bar: { ...BAR, ...bar } }] as const),
    [8, 6, "8888", CellKind.Number, 0, { bar: { ...BAR, hideValue: true } }],
    ...ICON_SETS.flatMap((set, col) => Array.from({ length: Number(set[0]) }, (_, index) =>
      [20 + index, col, index % 2 ? "8" : "", CellKind.Number, 0, { icon: { set, index, hideValue: false } }] as const)),
    [20, 21, "8", CellKind.Number, FILLS.length + 3, { icon: { set: "3Arrows", index: 2, hideValue: false } }],
    [21, 21, "888888888888", CellKind.Number, 0, { icon: { set: "3Arrows", index: 2, hideValue: true } }],
    [22, 21, "", CellKind.Number, 0, { bar: { ...BAR, gradient: false, border: null }, icon: { set: "3Flags", index: 0, hideValue: false } }],
    [23, 21, "", CellKind.Number, 2, { bar: { ...BAR, border: null } }],
  ],
};

describe.skipIf(!chromiumPath)("what is read over fills, bars and icons (headless Chromium)", () => {
  let env: BrowserEnv;
  let page: Page;
  beforeAll(async () => {
    env = await startBrowserEnv(chromiumPath as string);
    page = await openHarness(env, 1, { width: 1500, height: 700 });
  }, 60_000);
  afterAll(async () => { await env?.close(); });

  const colorsOf = (row: number, col: number) => page.evaluate(([r, c]) => window.SL.colorsOf(r, c), [row, col] as const);
  /** The best contrast of a pixel with what is behind the text, in the places of `columns` where there is a letter. */
  const read = (columns: string[][], behind: (at: number) => string): number =>
    Math.max(...columns.map((column, at) => Math.max(...column.map((color) => contrast(color, behind(at))))));

  for (const dark of [false, true]) {
    const theme = dark ? DARK_THEME : LIGHT_THEME;
    describe(theme.name, () => {
      beforeAll(async () => {
        await page.evaluate((o) => window.SL.mount(o), { width: 1480, height: 640, dark, scene, latencyMs: 0 });
        if (process.env.SHEETLIGHT_SHOTS) await page.screenshot({ path: `${process.env.SHEETLIGHT_SHOTS}/marks-${theme.name}.png` });
      });

      it("text without a colour of its own is read over any fill", async () => {
        for (const [row, fill] of FILLS.entries()) expect(read(await colorsOf(row, 0), () => fill), fill).toBeGreaterThan(4.5);
      });

      it("text that runs over other cells is read over each of them", async () => {
        expect(read(await colorsOf(0, 2), () => theme.background)).toBeGreaterThan(4.5);
        expect(read(await colorsOf(0, 3), () => FILLS[7])).toBeGreaterThan(4.5);
        expect(read(await colorsOf(0, 4), () => FILLS[1])).toBeGreaterThan(4.5);
      });

      it("a text with a colour keeps it", async () => {
        expect((await colorsOf(1, 2)).flat()).toContain("#ff0000");
      });

      it("numbers are read over the whole of a data bar", async () => {
        for (const row of BARS.keys()) {
          const columns = await colorsOf(row, 6);
          // Above the digits there is only the bar, or the cell.
          const behind = (at: number) => columns[at][3];
          const digits = columns.map((column) => column.slice(5, -4));
          // Each window of a digit has something that is read.
          const from = digits.findIndex((column, at) => column.some((color) => contrast(color, behind(at)) > 3));
          const to = digits.findLastIndex((column, at) => column.some((color) => contrast(color, behind(at)) > 3));
          expect(to - from, `bar ${row}`).toBeGreaterThan(40);
          for (let at = from; at + 9 <= to; at += 1) {
            expect(Math.max(...digits.slice(at, at + 9).map((column, i) => Math.max(...column.map((color) => contrast(color, behind(at + i)))))), `bar ${row}, from ${at}`).toBeGreaterThan(4.5);
          }
        }
      });

      it("hides the number that a bar or an icon asks to hide", async () => {
        const bar = await colorsOf(8, 6);
        expect(Math.max(...bar[20].slice(5, -5).map((color) => contrast(color, bar[20][5])))).toBeLessThan(1.1);
        const icon = await colorsOf(21, 21);
        expect(new Set(icon.slice(20).flat())).toEqual(new Set([theme.background]));
      });

      it("a bar does not go under an icon, and keeps its place", async () => {
        const middle = (await colorsOf(22, 21)).map((column) => column[4]);
        // 59 px of cell at 70 %, after 2 of room. The first column is the second pixel.
        expect([middle.indexOf(BAR.color), middle.lastIndexOf(BAR.color)]).toEqual([17, 41]);
      });

      it("a gradient over a fill ends in white, as in Excel", async () => {
        const last = (await colorsOf(23, 21))[41][4];
        const ends = (at: number) => last.slice(at, at + 2);
        const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(ends(at), 16));
        expect(Math.min(red, green, blue)).toBeGreaterThan(0xd8);
      });

      it("draws the icons at the left, as tall as Excel does with that letter", async () => {
        const drawn = (columns: string[][]) => columns.map((column, at) => (column.some((color) => color !== theme.background) ? at : -1)).filter((at) => at >= 0);
        for (const col of ICON_SETS.keys()) {
          const at = drawn((await colorsOf(20, col)).slice(0, 22));
          expect([at[0] <= 4, at.length <= 17, at.length >= (ICON_SETS[col] === "3Flags" ? 11 : 12)], ICON_SETS[col]).toEqual([true, true, true]);
        }
        expect(drawn((await colorsOf(20, 21)).slice(0, 36)).length).toBeGreaterThan(20);
      });
    });
  }
});
