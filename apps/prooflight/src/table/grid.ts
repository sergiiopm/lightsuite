/** Where each sheet lies on the table. */
import type { Sheet } from "~/app/model";

export interface Grid {
  W: number; H: number;
  /** The place for one sheet, and how many there are in a row. */
  cell: number; high: number; across: number; stepX: number; stepY: number; left: number; top: number;
  lefts: number[]; tops: number[]; widths: number[]; heights: number[]; height: number;
}
export const LEAST = 64;
export const MOST = 260;
/** Between two sheets, where another can be put. */
const GAP = 26;
/** For the heading over a sheet and its number below. */
const HEAD = 24;
const FOOT = 26;
const EDGE = 40;

export function lay(sheets: readonly Sheet[], W: number, H: number, cell: number): Grid {
  const high = Math.round(cell * 1.4145);
  const across = Math.max(1, Math.floor((W - 2 * EDGE + GAP) / (cell + GAP)));
  const used = Math.min(across, Math.max(sheets.length, 1));
  const left = sheets.length > across ? Math.round((W - used * (cell + GAP) + GAP) / 2) : EDGE;
  const [stepX, stepY] = [cell + GAP, high + HEAD + FOOT];
  const top = 20 + HEAD;
  const [lefts, tops, widths, heights]: number[][] = [[], [], [], []];
  sheets.forEach(({ w, h }, index) => {
    const scale = Math.min(cell / w, high / h);
    const [width, height] = [Math.max(8, Math.round(w * scale)), Math.max(8, Math.round(h * scale))];
    widths.push(width);
    heights.push(height);
    lefts.push(left + (index % across) * stepX + Math.round((cell - width) / 2));
    // They stand on the same line.
    tops.push(top + Math.floor(index / across) * stepY + high - height);
  });
  return { W, H, cell, high, across, stepX, stepY, left, top, lefts, tops, widths, heights, height: top + Math.ceil(sheets.length / across) * stepY + 60 };
}
/** The biggest size at which all of them are seen, inside reason. */
export function comfortable(count: number, W: number, H: number): number {
  for (let cell = 200; cell > 104; cell -= 8) {
    const { height } = lay(Array.from({ length: count }, (_, id) => ({ id, source: 0, page: 0, copy: 0, turn: 0, w: 1, h: 1.4145 })), W, H, cell);
    if (height - 60 <= H) return cell;
  }
  return 128;
}
/** The gap nearest to a point: 3 is between the third and the fourth. */
export function gapAt({ across, stepX, stepY, left, top, cell }: Grid, count: number, x: number, y: number): number {
  const row = Math.max(0, Math.min(Math.ceil(count / across) - 1, Math.floor((y - top + HEAD) / stepY)));
  const column = Math.max(0, Math.min(across, Math.round((x - left - cell / 2) / stepX + 0.5)));
  return Math.min(count, row * across + column);
}
/** Where a gap is drawn. At the end of a row it stays there, and does not go to the next one. */
export function gapPlace({ across, stepX, stepY, left, top, high }: Grid, to: number, x: number): { x: number; y: number; h: number } {
  let [row, column] = [Math.floor(to / across), to % across];
  if (column === 0 && row > 0 && x > left + (across - 0.75) * stepX) [row, column] = [row - 1, across];
  return { x: left + column * stepX - GAP / 2, y: top + row * stepY, h: high };
}
