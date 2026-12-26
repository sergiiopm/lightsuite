import { BLOCK_ROWS, type AxisOverride, type RowFit, type RowFont, type WorkbookEngine } from "@/engine/contract";
import type { DocumentId, SheetId } from "@/engine/types";
import { StyleResolver } from "../render/StyleResolver";
import type { TextMeasurer } from "../render/TextMeasurer";
import type { GridTheme } from "../render/theme";

/**
 * How tall a line is for Excel, in px: the letters in whole px, and some more room that grows with
 * them. Its heights for 6 fonts from 8 to 72 points are these, or 1 or 2 px away.
 */
export function lineHeight(points: number, ascent: number, descent: number): number {
  const px = Math.round((points * 4) / 3);
  return Math.max(Math.round(ascent * px) + Math.round(descent * px) + Math.max(2, Math.ceil(px / 16)), Math.round(px * 1.26));
}

/** The height that Excel would give to a row, in px. */
export function heightOf(fit: RowFit, measurer: TextMeasurer, theme: GridTheme): number {
  const line = (font: RowFont) => {
    const { ascent, descent } = measurer.fontMetrics(new StyleResolver(theme, () => ({ fontFamily: font.family, fontSize: 75 })).get(0).font);
    return lineHeight(font.size, ascent / 100, descent / 100);
  };
  let height = 0;
  for (const font of fit.fonts) height = Math.max(height, line(font));
  for (const { text, width, font } of fit.texts) {
    const { font: css } = new StyleResolver(theme, () => ({ fontFamily: font.family, fontSize: font.size, bold: font.bold, italic: font.italic })).get(0);
    // One px less than there is: at another zoom the letters are a little wider.
    const lines = measurer.wrap(css, text, width - 2 * theme.cellPaddingX - 2).length;
    if (lines > 1) height = Math.max(height, lines * line(font));
  }
  return height;
}

/** The sizes said by the document, and the worked out ones for the rows without any. */
export function withHeights(said: ReadonlyArray<AxisOverride>, heights: ReadonlyMap<number, number>): ReadonlyArray<AxisOverride> {
  if (heights.size === 0) return said;
  const left = new Map(heights);
  const out = said.map((o) => {
    const size = left.get(o.index);
    left.delete(o.index);
    return o.size === undefined && size !== undefined ? { ...o, size } : o;
  });
  for (const [index, size] of left) out.push({ index, size });
  return out;
}

/** The rows from `r0` to `r1` that are taller than usual without anybody having said so. */
export async function heightsOf(engine: WorkbookEngine, doc: DocumentId, sheet: SheetId, r0: number, r1: number, usual: number, measurer: TextMeasurer, theme: GridTheme): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (const fit of await engine.getRowFits(doc, sheet, r0, r1)) {
    const height = heightOf(fit, measurer, theme);
    if (height > usual) out.set(fit.row, height);
  }
  return out;
}

export interface RowHeightsHost {
  /** Rows on the screen, from the first to the last of each part. */
  read(r0: number, r1: number): Promise<Map<number, number>>;
  /** The first row from this one that is seen, or -1. */
  nextVisible(row: number): number;
  changed(): void;
}

/**
 * Heights of the rows of a sheet that have none of their own. Only those that are looked at are
 * worked out, by blocks, and they are kept until something of the block changes.
 */
export class RowHeights {
  private readonly heights = new Map<number, number>();
  /** Blocks that are known, or on their way, with the request that has them. */
  private readonly blocks = new Map<number, symbol>();

  constructor(private readonly host: RowHeightsHost) {}

  get all(): ReadonlyMap<number, number> {
    return this.heights;
  }

  clear(): void {
    this.heights.clear();
    this.blocks.clear();
  }

  /** Something changed in these rows, or anywhere. The heights stay until the new ones come. */
  stale(ranges?: ReadonlyArray<{ readonly r0: number; readonly r1: number }>): void {
    if (!ranges) this.blocks.clear();
    else for (const block of [...this.blocks.keys()]) if (ranges.some((r) => r.r0 < (block + 1) * BLOCK_ROWS && r.r1 >= block * BLOCK_ROWS)) this.blocks.delete(block);
  }

  shift(index: number, count: number, insert: boolean): void {
    const old = [...this.heights];
    this.clear();
    for (const [row, height] of old) {
      if (row < index) this.heights.set(row, height);
      else if (insert) this.heights.set(row + count, height);
      else if (row >= index + count) this.heights.set(row - count, height);
    }
  }

  /** These rows are on the screen. */
  look(r0: number, r1: number): void {
    for (let row = this.host.nextVisible(r0); row >= 0 && row <= r1; ) {
      const block = Math.floor(row / BLOCK_ROWS);
      if (!this.blocks.has(block)) void this.read(block);
      row = this.host.nextVisible((block + 1) * BLOCK_ROWS);
    }
  }

  private async read(block: number): Promise<void> {
    const mine = Symbol();
    this.blocks.set(block, mine);
    const first = block * BLOCK_ROWS;
    const last = first + BLOCK_ROWS - 1;
    const now = await this.host.read(first, last).catch(() => null);
    if (!now || this.blocks.get(block) !== mine) return;
    let isNew = false;
    for (let row = first; row <= last; row++) {
      const height = now.get(row);
      if (height === this.heights.get(row)) continue;
      isNew = true;
      if (height === undefined) this.heights.delete(row);
      else this.heights.set(row, height);
    }
    if (isNew) this.host.changed();
  }
}
