/** Where every page is, for a window and a size. */
import type { Sheet } from "~/app/model";

export interface Layout {
  W: number; H: number;
  /** `wide`: with room for the headings and the comments. `narrow`: the line is alone, in a small window or beside a page seen big. */
  kind: "wide" | "mid" | "narrow";
  /** Of the column, and of each page inside it. */
  x: number; col: number; lefts: number[]; tops: number[]; widths: number[]; heights: number[]; end: number;
  /** What the column measures at zoom 1. */
  fit: number;
  /** Pixels for each point of a page as wide as the column. */
  scale: number;
  /** The width that the line takes. */
  line: number;
  /** Where the line starts, and what each page takes on it. */
  top: number; step: number;
  width: number; height: number;
}
const GAP = 28;
const MOST = 860;
/** The least that is left at each side of the column: the line alone with the page numbers, and the edge. */
const LEFT = 82;
const RIGHT = 46;
/** What the line needs to have the headings beside it. */
const NAMED = 224;
const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

/** The width that most pages have. Smaller ones stay smaller, and the bigger ones take the column. */
export function usualWidth(sheets: readonly Sheet[]): number {
  const count = new Map<number, number>();
  for (const { w } of sheets) count.set(Math.round(w), (count.get(Math.round(w)) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 1;
}
export function measure(sheets: readonly Sheet[], W: number, H: number, zoom: number): Layout {
  const size = W >= 1240 ? "wide" : W >= 900 ? "mid" : "narrow";
  const left = size === "wide" ? Math.max(264, (W - MOST) / 2) : size === "mid" ? 262 : LEFT;
  const right = size === "wide" ? left : RIGHT;
  const fit = Math.max(120, Math.min(MOST, W - left - right));
  const col = Math.round(fit * zoom);
  // Seen big, it grows from its middle over the margins, and only slides under the line when the whole window is taken.
  const x = Math.round(Math.max(LEFT, Math.min(left + (fit - col) / 2, W - RIGHT - col)));
  const line = Math.min(left, x) - 38;
  const kind = line < NAMED ? "narrow" : size;
  const usual = usualWidth(sheets);
  const scale = col / usual;
  const [lefts, tops, widths, heights]: number[][] = [[], [], [], []];
  let y = GAP;
  for (const { w, h } of sheets) {
    const width = Math.round(Math.min(col, w * scale));
    const height = (h * width) / w;
    lefts.push(x + Math.round((col - width) / 2));
    tops.push(y);
    widths.push(width);
    heights.push(height);
    y += height + GAP;
  }
  return {
    W, H, kind, x, col, lefts, tops, widths, heights, fit, scale, end: y - GAP, line: kind === "narrow" ? LEFT - 38 : line, top: 28, step: Math.min(120, (H - 56) / sheets.length),
    width: Math.max(W, x + col + RIGHT), height: y - GAP + 64,
  };
}
/** The page that is at a height, or the one before the gap. */
export function pageAt({ tops }: Layout, y: number): number {
  let [low, high] = [0, tops.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (tops[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}
/** Between a height and a place counted in pages, where 3.5 is the middle of the fourth one. */
export function placeAt(layout: Layout, y: number): number {
  const index = pageAt(layout, y);
  return index + clamp(0, (y - layout.tops[index]) / layout.heights[index], 1);
}
export function heightOf({ tops, heights }: Layout, at: number): number {
  const index = clamp(0, Math.floor(at), tops.length - 1);
  return tops[index] + clamp(0, at - index, 1) * heights[index];
}
export const onLine = ({ top, step }: Layout, at: number): number => top + at * step;
