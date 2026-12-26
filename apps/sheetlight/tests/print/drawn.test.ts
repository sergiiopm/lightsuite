import path from "node:path";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RowFit } from "@/engine/contract";
import { ICON_SETS } from "@/grid/render/marks";
import { chromiumPath, openHarness, startBrowserEnv, type BrowserEnv } from "../grid/browser/browser-env";

/** Where the server of the tests has the code. */
const SRC = `/@fs/${path.resolve("src").replaceAll("\\", "/")}`;

/** What needs the letters or the drawings of a browser: the paper, and the rows that grow with their text. */
describe.skipIf(!chromiumPath)("what is measured and drawn (headless Chromium)", () => {
  let env: BrowserEnv;
  let page: Page;
  beforeAll(async () => {
    env = await startBrowserEnv(chromiumPath as string);
    page = await openHarness(env, 1, { width: 900, height: 600 });
  }, 60_000);
  afterAll(async () => { await env?.close(); });

  it("every icon is drawn in the paper", async () => {
    const drawings = await page.evaluate(async ([src, sets]) => {
      const load = new Function("path", "return import(path)") as (path: string) => Promise<any>;
      const [{ drawIcon }, { SvgContext, SvgFonts, asCanvas }] = await Promise.all([load(`${src}/grid/render/marks.ts`), load(`${src}/print/svg-context.ts`)]);
      return sets.flatMap((set) => Array.from({ length: Number(set[0]) }, (_, index) => {
        const context = new SvgContext(40, 40, new SvgFonts());
        drawIcon(asCanvas(context), { set, index, hideValue: false }, 5, 5, 16, false);
        return [`${set} ${index}`, context.svg(40, 40) as string];
      }));
    }, [SRC, ICON_SETS] as const);
    expect(drawings.length).toBeGreaterThan(60);
    for (const [name, svg] of drawings) expect(svg, name).toMatch(/<(path|rect|circle)/);
    expect(new Set(drawings.map(([, svg]) => svg)).size).toBeGreaterThan(drawings.length / 2);
  });

  it("a text that goes out of the last column is part of what is printed", async () => {
    const right = await page.evaluate(async (src) => {
      const load = new Function("path", "return import(path)") as (path: string) => Promise<any>;
      const [{ contentOf }, { SheetGeometry }, { BLOCK_COLS, BLOCK_ROWS, CellKind }, { measureFont }] = await Promise.all(["/print/content.ts", "/grid/geometry/SheetGeometry.ts", "/engine/contract.ts", "/print/paper.ts"].map((file) => load(src + file)));
      await window.SL.mount({ scene: { styles: [{}], cells: [] }, latencyMs: 0 });
      const { doc, sheet } = window.SL.selected();
      const info = await window.SL.engine!.getSheetInfo(doc, sheet);
      const last = async (hAlign: string) => {
        const geometry = new SheetGeometry();
        geometry.apply(info);
        const size = BLOCK_ROWS * BLOCK_COLS;
        const at = 5;
        const block = { texts: Array(size).fill(null), kinds: new Uint8Array(size), styleIds: new Uint32Array(size), marks: null };
        // About five columns long.
        block.texts[at] = "H".repeat(30);
        block.kinds[at] = CellKind.Text;
        const cells = { load: async () => {}, get: (r: number, c: number) => (r === 0 && c === 0 ? block : undefined), style: () => ({ hAlign }) };
        const found = await contentOf({ info: { ...info, usedRange: { r0: 0, c0: 0, r1: 0, c1: at } }, cells, geometry, charts: [], pictures: [], font: ["Calibri", 11], measure: measureFont("Calibri") });
        return found.c1 - at;
      };
      return { left: await last("left"), center: await last("center"), right: await last("right") };
    }, SRC);
    expect(right.right).toBe(0);
    expect(right.center).toBeGreaterThan(0);
    expect(right.center).toBeLessThan(right.left);
    expect(right.left - 2 * right.center).toBeLessThanOrEqual(1);
  });

  it("rows without a height of their own grow with their text, and with what is written in them", async () => {
    const font = { family: "Calibri", size: 11, bold: false, italic: false };
    const sizes = await page.evaluate(async (font) => {
      await window.SL.mount({ scene: { styles: [{}], cells: [] }, latencyMs: 0, width: 800, height: 500 });
      const engine = window.SL.engine!;
      const grid = window.SL.grid!;
      let fits: RowFit[] = [];
      const asked: number[] = [];
      engine.getRowFits = async (...[, , r0, r1]: number[]) => { asked.push(r0); return fits.filter((f) => f.row >= r0 && f.row <= r1); };
      const size = (row: number) => grid.geom.rows.sizeOf(row);
      const change = async (now: RowFit[]) => {
        fits = now;
        (engine as unknown as { emit(event: object): void }).emit({ type: "sheetData", ...window.SL.selected() });
        await window.SL.settle();
        await new Promise((r) => setTimeout(r, 50));
        await window.SL.settle();
      };
      const usual = size(2);
      const text = (row: number, text: string): RowFit => ({ row, fonts: [], texts: [{ text, width: 64, font }] });
      await change([text(2, "uno\ndos\ntres")]);
      const three = size(2);
      const under = size(3);
      await change([{ row: 2, fonts: [{ ...font, size: 28 }], texts: [] }]);
      const big = size(2);
      await change([]);
      const again = size(2);
      // The active cell is the last one that is seen: it stays there when the rows above grow.
      const last = grid.viewport.layout().main.r1 - 2;
      window.SL.selection!.set({ ...window.SL.selection!.get(), active: { row: last, col: 0 }, ranges: [{ r0: last, r1: last, c0: 0, c1: 0 }] });
      await window.SL.settle();
      await change([text(1, "uno\ndos\ntres\ncuatro\ncinco")]);
      const cell = grid.getCellRect({ row: last, col: 0 });
      const host = grid.root.getBoundingClientRect();
      return { usual, three, under, big, again, asked, isSeen: cell !== null && cell.top >= host.top && cell.bottom <= host.bottom };
    }, font);
    expect(sizes.three).toBeGreaterThanOrEqual(3 * 19);
    expect(sizes.three).toBeLessThanOrEqual(3 * 21);
    expect(sizes.under).toBe(sizes.usual);
    expect(Math.abs(sizes.big - 48)).toBeLessThanOrEqual(3);
    expect(sizes.again).toBe(sizes.usual);
    expect(sizes.isSeen).toBe(true);
    // Only what is near the screen is asked for.
    expect(Math.max(...sizes.asked)).toBeLessThan(200);
  });
});
