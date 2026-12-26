import { t } from "@/app/i18n";
import type { ApplyResult, EngineOp, ListInfo, RuleEntry, SheetInfo, SortKey } from "@/engine/contract";
import { MAX_COLS, MAX_ROWS, rangeContains, rangeName, type CellRange, type SheetId } from "@/engine/types";
import { filterAt, filtersOf, tableAt } from "@/lib/filters";
import type { AppController, MenuAnchor } from "@/hooks/app-controller";
import { errorMessage } from "@/hooks/session-manager";
import {
  activeRangeOf,
  axisIndices,
  deleteColsOps,
  deleteRowsOps,
  insertColsOps,
  insertRowsOps,
  isSingleCell,
  rangeSelection,
  shiftCellsOps,
  smartStructureOps,
  type CellShift,
} from "@/hooks/selection-ops";

/** Structure (insert/delete), sort, filter, row/column size and visibility actions. */

// ----- insert / delete ---------------------------------------------------------

export function insertRows(c: AppController): Promise<ApplyResult | null> {
  const s = c.selection;
  return s ? c.apply(insertRowsOps(s.sheet, s.ranges)) : Promise.resolve(null);
}

export function insertCols(c: AppController): Promise<ApplyResult | null> {
  const s = c.selection;
  return s ? c.apply(insertColsOps(s.sheet, s.ranges)) : Promise.resolve(null);
}

export function deleteRows(c: AppController): Promise<ApplyResult | null> {
  const s = c.selection;
  return s ? c.apply(deleteRowsOps(s.sheet, s.ranges)) : Promise.resolve(null);
}

export function deleteCols(c: AppController): Promise<ApplyResult | null> {
  const s = c.selection;
  return s ? c.apply(deleteColsOps(s.sheet, s.ranges)) : Promise.resolve(null);
}

/** Ctrl++ / Ctrl+-: whole rows/cols directly, otherwise Excel's shift dialog. */
export async function insertOrDeleteSmart(c: AppController, insert: boolean): Promise<void> {
  const s = c.selection;
  if (!s) return;
  const ops = smartStructureOps(s, insert);
  if (ops === null) {
    c.openDialog({ kind: insert ? "insertCells" : "deleteCells" });
    return;
  }
  if (ops.length === 0) {
    c.notify(insert ? t("msg.insertWhole") : t("msg.deleteWhole"), "info");
    return;
  }
  await c.apply(ops);
}

export function shiftCells(c: AppController, insert: boolean, shift: CellShift): Promise<ApplyResult | null> {
  const s = c.selection;
  return s ? c.apply(shiftCellsOps(s, insert, shift)) : Promise.resolve(null);
}

// ----- sort ------------------------------------------------------------------------

async function sheetInfo(c: AppController): Promise<SheetInfo | null> {
  const session = c.session;
  if (!session) return null;
  try {
    return await session.after(() => c.engine.getSheetInfo(session.doc, session.activeSheet));
  } catch {
    return null;
  }
}

/** The list that some cells are about: the one around a cell, or those cells. */
async function listAt(c: AppController, sheet: SheetId, range: CellRange): Promise<ListInfo | null> {
  const session = c.session;
  return session ? session.after(() => c.engine.listAt(session.doc, sheet, range)) : null;
}

/** Sorting only a part of the columns takes each cell away from the rest of its row. */
async function widened(c: AppController, sheet: SheetId, list: ListInfo): Promise<ListInfo | null> {
  if (!list.wider) return list;
  const choice = await c.manager.ask({
    title: t("dlg.widenTitle"),
    text: t("dlg.widenText", { range: rangeName(list.range), whole: rangeName(list.wider) }),
    choices: [{ id: "only", label: t("dlg.widenOnly") }, { id: "widen", label: t("dlg.widen") }],
  });
  return choice === "widen" ? listAt(c, sheet, list.wider) : choice === "only" ? list : null;
}

export interface SortSetup {
  readonly range: CellRange;
  readonly hasHeader: boolean;
  /** Whether it is clear that the first row is a header, or that it is not. */
  readonly sure: boolean;
  readonly headerLabels: ReadonlyArray<string>;
  readonly activeCol: number;
}

/** What to sort from the current selection, its header and the texts of it. */
export async function prepareSort(c: AppController): Promise<SortSetup | null> {
  const session = c.session;
  const s = c.selection;
  if (!session || !s) return null;
  try {
    const found = await listAt(c, s.sheet, activeRangeOf(s));
    if (!found) {
      c.notify(t("msg.sortNeedsData"), "info");
      return null;
    }
    const list = await widened(c, s.sheet, found);
    if (!list) return null;
    // Of two rows of headers, only the second one is for its columns.
    const range = { ...list.range, r0: list.range.r0 + Math.max(list.headerRows, 1) - 1 };
    const top = await session.after(() => c.engine.getRangeValues(session.doc, s.sheet, { ...range, r1: range.r0 }));
    // From an empty cell beside the list, Excel goes by the first column.
    const activeCol = s.active.col >= range.c0 && s.active.col <= range.c1 ? s.active.col : range.c0;
    return { range, hasHeader: list.headerRows > 0, sure: list.sure, headerLabels: top.display[0] ?? [], activeCol };
  } catch (error) {
    c.notify(errorMessage(error), "error");
    return null;
  }
}

export async function sortRange(c: AppController, range: CellRange, keys: ReadonlyArray<SortKey>, hasHeader: boolean, session = c.session, sheet = session?.activeSheet): Promise<ApplyResult | null> {
  if (!session || sheet === undefined || keys.length === 0) return null;
  const result = await c.apply([{ type: "sort", sheet, range, keys, hasHeader }], session);
  const s = session.selection.get();
  if (result && !result.selection && s.sheet === sheet) {
    const active = rangeContains(range, s.active.row, s.active.col) ? s.active : { row: range.r0, col: range.c0 };
    session.selection.set(rangeSelection(sheet, range, active));
  }
  return result;
}

/** "Ordenar de A a Z" / "de Z a A" on the active column. */
export async function sortQuick(c: AppController, ascending: boolean): Promise<void> {
  const session = c.session;
  const sheet = session?.activeSheet;
  const setup = await prepareSort(c);
  if (!setup || !session) return;
  const { range, hasHeader, sure, activeCol } = setup;
  const keys = [{ col: activeCol, ascending }];
  const result = await sortRange(c, range, keys, hasHeader, session, sheet);
  if (!result || sure || range.r0 === range.r1) return;
  c.notify(t(hasHeader ? "msg.sortedUnder" : "msg.sortedAll", { row: range.r0 + 1 }), "info", undefined, {
    label: t(hasHeader ? "msg.sortItToo" : "msg.itIsHeader"),
    // The notice is gone as soon as anything else changes, so the last step is still that one.
    run: async () => {
      if (result.affected > 0 && !(await c.manager.undo(session))) return;
      await sortRange(c, range, keys, !hasHeader, session, sheet);
    },
  });
}

// ----- fill --------------------------------------------------------------------------

/**
 * Ctrl+D and Ctrl+R: the first row or column of the selection goes over the rest of it, or the one
 * before when the selection has only one. It copies, and formulas move with it: there are no series.
 */
export async function fillFrom(c: AppController, way: "down" | "right"): Promise<void> {
  const { session, selection: s } = c;
  if (!s) return;
  const used = (await sheetInfo(c))?.usedRange;
  const ops = s.ranges.flatMap((range): EngineOp[] => {
    const down = way === "down";
    const [from, to] = down ? [range.r0, range.r1] : [range.c0, range.c1];
    const first = from === to ? from - 1 : from;
    // Whole columns and rows, as far as there is something.
    const target = { ...range, r1: Math.min(range.r1, Math.max(range.r0, used?.r1 ?? 0)), c1: Math.min(range.c1, Math.max(range.c0, used?.c1 ?? 0)) };
    const cut = { ...(range.r1 === MAX_ROWS - 1 || range.c1 === MAX_COLS - 1 ? target : range) };
    if (first < 0) return [];
    const source = down ? { ...cut, r0: first, r1: first } : { ...cut, c0: first, c1: first };
    return [{ type: "fill", sheet: s.sheet, source, target: cut, copy: true }];
  });
  if (ops.length > 0) await c.apply(ops, session);
}

/** Alt+=: in one cell it is a proposal, with its cells chosen so that others can take their place. */
export async function autoSum(c: AppController): Promise<void> {
  const session = c.session;
  const s = c.selection;
  if (!session || !s) return;
  const ask = (range: CellRange) => session.after(() => c.engine.sumsAt(session.doc, s.sheet, range));
  const one = { r0: s.active.row, c0: s.active.col, r1: s.active.row, c1: s.active.col };
  const found = await Promise.all(s.ranges.map(ask));
  const cells = found.flatMap((part) => part.cells);
  if (cells.length > 0 && (found.length > 1 || !found[0].edit)) {
    if ((await c.apply([{ type: "setCells", sheet: s.sheet, cells }], session)) && found.length === 1 && session.activeSheet === s.sheet) session.selection.set(rangeSelection(s.sheet, found[0].selected, s.active));
    return;
  }
  const proposal = (cells.length > 0 ? found[0] : await ask(one)).cells[0]?.input ?? "=SUM()";
  if (c.session === session && c.selection === s) session.editor?.propose(s.active, proposal);
}

// ----- autofilter --------------------------------------------------------------------

export async function toggleAutoFilter(c: AppController): Promise<void> {
  const { session, selection: s } = c;
  if (!s) return;
  const info = await sheetInfo(c);
  const { row, col } = s.active;
  const table = tableAt(info, row, col);
  if (table) {
    await c.apply([{ type: "setTableFilter", sheet: s.sheet, row, col, on: !table.filter }], session);
    return;
  }
  if (info?.autoFilter) {
    await c.apply([{ type: "setAutoFilter", sheet: s.sheet, range: null }], session);
    return;
  }
  const range = activeRangeOf(s);
  const list = await listAt(c, s.sheet, range).catch(() => null);
  if (!list) {
    c.notify(t("msg.filterNeedsData"), "info");
    return;
  }
  // From one cell, the engine knows where the header of its list is.
  await c.apply([{ type: "setAutoFilter", sheet: s.sheet, range: isSingleCell(range) ? range : list.range }], session);
}

export async function clearAllFilters(c: AppController): Promise<void> {
  const { session, selection: s } = c;
  const info = await sheetInfo(c);
  if (!s || !info) return;
  const ops = filtersOf(info).flatMap((f) => f.filteredCols.map((col) => filterOp(info, s.sheet, f.range.r0, col, null)));
  if (ops.length > 0) await c.apply(ops, session);
}

/** `row` is that of the header, which says whether the filter is the one of the sheet or of a table. */
function filterOp(info: SheetInfo, sheet: SheetId, row: number, col: number, values: ReadonlyArray<string> | null): EngineOp {
  const criteria = values ? { values } : null;
  return filterAt(info, row, col) === info.autoFilter ? { type: "filterColumn", sheet, col, criteria } : { type: "filterTable", sheet, row, col, criteria };
}

export async function filterColumn(c: AppController, row: number, col: number, values: ReadonlyArray<string> | null): Promise<ApplyResult | null> {
  const { session, selection: s } = c;
  const info = await sheetInfo(c);
  return s && info ? c.apply([filterOp(info, s.sheet, row, col, values)], session) : null;
}

/** `GridProps.onFilterButton`. */
export function openFilterMenu(c: AppController, row: number, col: number, anchor: MenuAnchor): void {
  const session = c.session;
  if (!session) return;
  c.filterMenu.set({ sessionId: session.id, sheet: session.activeSheet, row, col, anchor });
}

/** Puts an entry of the list of the active cell in it. */
export async function enterRuleEntry(c: AppController, entry: RuleEntry): Promise<void> {
  const found = c.cellRule.get();
  if (!found) return;
  const { row, col } = found.cell;
  await c.apply([{ type: "setCells", sheet: found.sheet, cells: [{ row, col, input: entry.input, ...(entry.numFmt && { numFmt: entry.numFmt }) }] }]);
}

/** Sorts the range of the filter by one column (buttons in the filter menu). */
export async function sortFilterColumn(c: AppController, row: number, col: number, ascending: boolean): Promise<void> {
  const session = c.session;
  const sheet = session?.activeSheet;
  const info = await sheetInfo(c);
  const range = filterAt(info, row, col)?.range;
  if (!range) return;
  await sortRange(c, range, [{ col, ascending }], true, session, sheet);
}

// ----- row heights / column widths ----------------------------------------------------

/** Excel shows row heights in points and column widths in characters (Calibri 11). */
export const pxToPoints = (px: number) => Math.round(px * 0.75 * 100) / 100;
export const pointsToPx = (points: number) => Math.round(points / 0.75);
export const pxToChars = (px: number) => Math.max(0, Math.round((px < 12 ? px / 12 : (px - 5) / 7) * 100) / 100);
export const charsToPx = (chars: number) => Math.round(chars < 1 ? chars * 12 : chars * 7 + 5);

function axisLimit(info: SheetInfo | null, axis: "row" | "col"): number {
  const used = info?.usedRange;
  const end = used ? (axis === "row" ? used.r1 : used.c1) + 1 : 0;
  return Math.max(end, axis === "row" ? 1000 : 100);
}

/** Size (CSS px) of the active row/column, for the dialogs. */
export async function currentSize(c: AppController, axis: "row" | "col"): Promise<number> {
  const s = c.selection;
  const info = await sheetInfo(c);
  if (!s || !info) return axis === "row" ? 20 : 64;
  const index = axis === "row" ? s.active.row : s.active.col;
  const overrides = axis === "row" ? info.rowOverrides : info.colOverrides;
  const size = overrides.find((o) => o.index === index)?.size;
  return size ?? (axis === "row" ? info.defaultRowHeight : info.defaultColWidth);
}

export async function setSize(c: AppController, axis: "row" | "col", size: number | null): Promise<ApplyResult | null> {
  const { session, selection: s } = c;
  if (!s) return null;
  const info = await sheetInfo(c);
  const indices = axisIndices(s.ranges, axis, axisLimit(info, axis));
  return c.apply([
    axis === "row"
      ? { type: "setRowHeights", sheet: s.sheet, rows: indices, size }
      : { type: "setColWidths", sheet: s.sheet, cols: indices, size },
  ], session);
}

export async function setHidden(c: AppController, axis: "row" | "col", hidden: boolean): Promise<ApplyResult | null> {
  const { session, selection: s } = c;
  if (!s) return null;
  const info = await sheetInfo(c);
  const indices = axisIndices(s.ranges, axis, axisLimit(info, axis));
  return c.apply([{ type: "setHidden", sheet: s.sheet, axis, indices, hidden }], session);
}

/** "Autoajustar ancho de columna": the grid measures, the engine stores. */
export async function autofitColumns(c: AppController): Promise<void> {
  const { session, selection: s } = c;
  const grid = session?.grid;
  if (!s || !grid) return;
  const info = await sheetInfo(c);
  const cols = axisIndices(s.ranges, "col", axisLimit(info, "col"));
  const widths = await grid.measureAutofit(cols);
  const bySize = new Map<number, number[]>();
  cols.forEach((col, i) => {
    const width = Math.round(widths[i] ?? 0);
    if (width > 0) bySize.set(width, [...(bySize.get(width) ?? []), col]);
  });
  const ops: EngineOp[] = [...bySize].map(([size, list]) => ({ type: "setColWidths", sheet: s.sheet, cols: list, size }));
  if (ops.length > 0) await c.apply(ops, session);
}
