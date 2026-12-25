/** The cells of a table as the engine drew it. */
import type { Cell } from "~/app/model";

/** A cell, how many rows and columns it covers, and how many the table has. */
export interface CellPlace { at: Cell; span: Cell; size: Cell }
/** Where the caret goes in a cell: `x` is where it was in the one above or below, in the window. */
export type Entry = "all" | "start" | "end" | { x: number; from: "above" | "below" };
export type Way = "left" | "right" | "up" | "down";

const cellsOf = (table: Element): HTMLTableCellElement[] => [...table.querySelectorAll<HTMLTableCellElement>("td[data-cell]")];
export const cellAt = (cell: HTMLTableCellElement): Cell => cell.dataset.cell!.split(",").map(Number) as unknown as Cell;
const covers = (cell: HTMLTableCellElement, [row, column]: Cell): boolean => {
  const [r, c] = cellAt(cell);
  return row >= r && row < r + cell.rowSpan && column >= c && column < c + cell.colSpan;
};
/** The one that is seen in a place, which can cover others. Outside of the table, the nearest one. */
export function seenAt(table: HTMLTableElement, [row, column]: Cell): HTMLTableCellElement | undefined {
  const place: Cell = [Math.min(row, table.rows.length - 1), Math.min(column, table.querySelectorAll("col").length - 1)];
  return cellsOf(table).find((cell) => covers(cell, place));
}
export function placeOf(table: HTMLTableElement, cell: HTMLTableCellElement): CellPlace {
  return { at: cellAt(cell), span: [cell.rowSpan, cell.colSpan], size: [table.rows.length, table.querySelectorAll("col").length] };
}
/** The box with the paragraphs. A cell with less air than its margins has one more. */
export function textOf(cell: HTMLTableCellElement | undefined): HTMLElement | null {
  const first = cell?.firstElementChild;
  return first instanceof HTMLElement && !first.matches(".p") ? first : (cell ?? null);
}
/** The one after or before, row after row. */
export function beside(table: HTMLTableElement, cell: HTMLTableCellElement, by: 1 | -1): HTMLTableCellElement | undefined {
  const all = cellsOf(table);
  return all[all.indexOf(cell) + by];
}
export function next(table: HTMLTableElement, cell: HTMLTableCellElement, way: Way): HTMLTableCellElement | undefined {
  if (way === "left" || way === "right") return beside(table, cell, way === "right" ? 1 : -1);
  const [row, column] = cellAt(cell);
  const to = way === "up" ? row - 1 : row + cell.rowSpan;
  return to < 0 || to >= table.rows.length ? undefined : seenAt(table, [to, column]);
}

/** Where its columns and its rows end, in pixels of the slide. */
export function edgesOf(table: HTMLTableElement): { columns: number[]; rows: number[] } {
  const add = (sizes: number[]) => sizes.map(((sum) => (size: number) => (sum += size))(0));
  return { columns: add([...table.querySelectorAll("col")].map((col) => parseFloat(col.style.width))), rows: add([...table.rows].map((row) => row.offsetHeight)) };
}
