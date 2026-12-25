import type { AutoFilterInfo, SheetInfo } from "@/engine/contract";
import type { CellRange } from "@/engine/types";

const holds = (r: CellRange, row: number, col: number) => row >= r.r0 && row <= r.r1 && col >= r.c0 && col <= r.c1;

/** The filter of the sheet and those of its tables. */
export function filtersOf(info: SheetInfo | null): ReadonlyArray<AutoFilterInfo> {
  return [...(info?.autoFilter ? [info.autoFilter] : []), ...(info?.tableFilters ?? [])];
}

export function hasButton(filter: AutoFilterInfo, col: number): boolean {
  return col >= filter.range.c0 && col <= filter.range.c1 && !filter.noButton?.includes(col);
}

/** The filter with its header in this row. */
export function filterAt(info: SheetInfo | null, row: number, col: number): AutoFilterInfo | null {
  return filtersOf(info).find((f) => row === f.range.r0 && col >= f.range.c0 && col <= f.range.c1) ?? null;
}

/** The table that a cell is in, with its filter when it has the buttons. */
export function tableAt(info: SheetInfo | null, row: number, col: number): { range: CellRange; filter: AutoFilterInfo | null } | null {
  const range = info?.tables?.find((r) => holds(r, row, col));
  if (!range) return null;
  return { range, filter: info?.tableFilters?.find((f) => f.range.r0 === range.r0 && f.range.c0 === range.c0) ?? null };
}

/** The filter that the commands are about from a cell: that of its table, or the one of the sheet. */
export function filterOf(info: SheetInfo | null, cell: { row: number; col: number } | null | undefined): AutoFilterInfo | null {
  const table = cell ? tableAt(info, cell.row, cell.col) : null;
  return table ? table.filter : (info?.autoFilter ?? null);
}
