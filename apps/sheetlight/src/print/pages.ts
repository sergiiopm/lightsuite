import type { PageSetup } from "@/engine/contract";
import type { CellRange } from "@/engine/types";
import type { Scaled } from "./paper";

/** The rows or the columns of a sheet, in px of the screen. */
export interface Axis {
  /** The first one from `index` that is not hidden, or -1. */
  next(index: number): number;
  size(index: number): number;
}

/** The rows or columns of a page. */
export interface Part {
  readonly first: number;
  readonly last: number;
  /** Whether the titles go before them. */
  readonly titled: boolean;
}

export interface Page {
  readonly rows: Part;
  readonly cols: Part;
}

export interface Room { readonly width: number; readonly height: number }

/** Shares out from `first` to `last` in pages with `room` points. Something larger than a page has one of its own. */
export function share(
  axis: Axis, measure: (px: number) => number, first: number, last: number, room: number,
  breaks: ReadonlyArray<number>, titles: readonly [number, number] | null,
): Part[] {
  const parts: Part[] = [];
  let titleSize = titles ? sizeOf(axis, measure, titles[0], titles[1]) : 0;
  // Titles that leave no room are not repeated.
  if (titleSize > room * 0.75) titleSize = 0;
  let start = -1;
  let end = -1;
  let left = 0;
  let titled = false;
  let at = 0;
  for (let i = axis.next(first); i >= 0 && i <= last; i = axis.next(i + 1)) {
    let isBroken = false;
    // The break may be before some that are hidden.
    for (; at < breaks.length && breaks[at] <= i; at++) if (breaks[at] > end) isBroken = true;
    const size = measure(axis.size(i));
    if (start >= 0 && (isBroken || size > left + 0.01)) {
      parts.push({ first: start, last: end, titled });
      start = -1;
    }
    if (start < 0) {
      start = i;
      titled = titles !== null && titleSize > 0 && i > titles[1];
      left = room - (titled ? titleSize : 0);
    }
    left -= size;
    end = i;
  }
  if (start >= 0) parts.push({ first: start, last: end, titled });
  return parts;
}

export function sizeOf(axis: Axis, measure: (px: number) => number, first: number, last: number): number {
  let size = 0;
  for (let i = axis.next(first); i >= 0 && i <= last; i = axis.next(i + 1)) size += measure(axis.size(i));
  return size;
}

const NONE: ReadonlyArray<number> = [];

/** The pages of the areas of a sheet, in the order they are printed, and the scale they have. */
export function paginate(
  setup: Pick<PageSetup, "fit" | "scale" | "rowBreaks" | "colBreaks" | "titleRows" | "titleCols" | "overThenDown">,
  areas: ReadonlyArray<CellRange>, rows: Axis, cols: Axis, scale: (percent: number) => Scaled, room: (percent: number) => Room,
): { readonly percent: number; readonly pages: ReadonlyArray<Page> } {
  const { fit } = setup;
  // Where the number of pages is given, the breaks are not kept. As in Excel.
  const rowBreaks = fit && fit[1] > 0 ? NONE : setup.rowBreaks;
  const colBreaks = fit && fit[0] > 0 ? NONE : setup.colBreaks;
  const at = (percent: number) => {
    const { row, col } = scale(percent);
    const { width, height } = room(percent);
    return areas.map((area) => ({
      cols: share(cols, col, area.c0, area.c1, width, colBreaks, setup.titleCols),
      rows: share(rows, row, area.r0, area.r1, height, rowBreaks, setup.titleRows),
    }));
  };
  let percent = fit ? 100 : setup.scale;
  let cut = at(percent);
  if (fit) {
    const isRight = (parts: typeof cut) => parts.every((part) => (!fit[0] || part.cols.length <= fit[0]) && (!fit[1] || part.rows.length <= fit[1]));
    if (!isRight(cut)) {
      let low = 10;
      let high = 100;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (isRight(at(middle))) low = middle;
        else high = middle;
      }
      percent = low;
      cut = at(percent);
    }
  }
  const pages: Page[] = [];
  for (const part of cut) {
    if (setup.overThenDown) for (const r of part.rows) for (const c of part.cols) pages.push({ rows: r, cols: c });
    else for (const c of part.cols) for (const r of part.rows) pages.push({ rows: r, cols: c });
  }
  return { percent, pages };
}
