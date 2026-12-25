/** Tables. Structure comes from prosemirror-tables; this adds Word's formatting and grid upkeep. */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Command, EditorState, Transaction } from "@tiptap/pm/state";
import {
  CellSelection, TableMap, deleteColumn as pmDeleteColumn, deleteRow as pmDeleteRow, isInTable, mergeCells as pmMerge,
  selectedRect, splitCell as pmSplit, type TableRect,
} from "@tiptap/pm/tables";
import type { Border, CellMargins, TableBorders, TableRegion } from "@/model/document";
import { partsAfter } from "../parts";
import type { TableAttrs, TableCellAttrs, TableRowAttrs } from "../schema/shapes";
import { DELETED_ROWS, type DeletedRows, MOVES_ONLY } from "../track/rewrite";
import { settleProperties } from "../track/properties";
import { BREAKS_LOCK, lockOfCell, sharedControls, unlessLocked } from "./locks";
import { cursorNear, currentParagraph, ensureStyle, setAttrs } from "./util";
import { twipsToPx } from "../units";

/** Width of the text column at the end of the document, in twips. */
function textWidth(state: EditorState): number {
  const parts = partsAfter(state, state.tr);
  const section = parts.sections[parts.finalSectionId];
  if (!section) return 9000;
  const { page, margins, columns } = section;
  const width = page.width - margins.left - margins.right - margins.gutter;
  return columns.count > 1 ? Math.floor((width - columns.space * (columns.count - 1)) / columns.count) : width;
}

export interface InsertTableOptions {
  rows: number;
  cols: number;
  styleId?: string;
  headerRow?: boolean;
}

export function insertTable({ rows, cols, styleId = "TableGrid", headerRow = false }: InsertTableOptions): Command {
  return (state, dispatch) => {
    const paragraph = currentParagraph(state);
    if (!paragraph || rows < 1 || cols < 1) return false;
    if (!dispatch) return true;
    const { tr, schema } = state;
    const $from = state.doc.resolve(paragraph.pos);
    const cell = $from.depth ? $from.node($from.depth) : null;
    const available = cell?.type.name === "tableCell" && cell.attrs.width ? cell.attrs.width - 216 : textWidth(state);
    const width = Math.floor(available / cols);
    const makeCell = () => schema.nodes.tableCell.create({ width }, schema.nodes.paragraph.create());
    const table = schema.nodes.table.create(
      {
        styleId: ensureStyle(state, tr, styleId), grid: new Array(cols).fill(width), layout: "fixed",
        look: ["firstRow", "firstCol", "band1Horz"],
      },
      Array.from({ length: rows }, (_, row) =>
        schema.nodes.tableRow.create({ header: headerRow && row === 0 ? true : null }, Array.from({ length: cols }, makeCell))),
    );
    const empty = paragraph.node.content.size === 0;
    const after = paragraph.pos + paragraph.node.nodeSize;
    const parent = $from.parent;
    const isLast = $from.index() === parent.childCount - 1;
    // Word needs a paragraph after a table at the end of the document or of a cell.
    const content = [table, ...(isLast && !empty ? [schema.nodes.paragraph.create()] : [])];
    const at = empty ? paragraph.pos : after;
    tr.insert(at, content);
    dispatch(cursorNear(tr, at + 3).scrollIntoView());
    return true;
  };
}

const inTable = (command: (state: EditorState, tr: Transaction, rect: TableRect) => boolean): Command => unlessLocked((state, dispatch) => {
  if (!isInTable(state)) return false;
  const { tr } = state;
  if (!command(state, tr, selectedRect(state))) return false;
  dispatch?.(tr);
  return true;
});

/** A new cell looks like the one it is copied from, without its pending changes. */
function emptyCopy(cell: PmNode, attrs: Partial<TableCellAttrs> = {}): PmNode {
  const first = cell.firstChild;
  const source = first?.type.name === "paragraph" ? first.attrs : {};
  const paragraph = cell.type.schema.nodes.paragraph.create({ ...source, sectionId: null, change: null });
  return cell.type.create({ ...settleProperties(cell, true), lock: null, controls: null, ...attrs }, paragraph);
}

const setGrid = (tr: Transaction, rect: TableRect, grid: number[]) =>
  setAttrs(tr, tr.mapping.map(rect.tableStart - 1, -1), {
    grid,
    ...((rect.table.attrs as TableAttrs).width?.type === "dxa" && {
      width: { type: "dxa", value: grid.reduce((sum, width) => sum + width, 0) },
    }),
  });

/** Column widths in twips, from the grid or, where a column was dragged, from its cells. */
export function columnWidths(table: PmNode): number[] {
  const map = TableMap.get(table);
  const { grid } = table.attrs as TableAttrs;
  return Array.from({ length: map.width }, (_, col) => {
    for (let row = 0; row < map.height; row += 1) {
      const pos = map.map[row * map.width + col];
      const cell = table.nodeAt(pos);
      const px = cell?.attrs.colwidth?.[col - map.colCount(pos)] as number | undefined;
      // `colwidth` follows `width` until the user drags the column.
      if (cell && px && !(grid?.[col] && twipsToPx(grid[col]) === px)) return px * 15;
    }
    return grid?.[col] ?? 1440;
  });
}

/** The cursor goes to the first new cell, where Word writes what comes next. Word also marks the rest of the row or column. */
export function addRow(side: "before" | "after"): Command {
  return inTable((_state, tr, rect) => {
    const { map, table, tableStart } = rect;
    const row = side === "before" ? rect.top : rect.bottom;
    const model = side === "before" ? rect.top : rect.bottom - 1;
    let rowPos = tableStart;
    for (let index = 0; index < row; index += 1) rowPos += table.child(index).nodeSize;
    const cells: PmNode[] = [];
    const grown = new Set<number>();
    for (let col = 0; col < map.width;) {
      const pos = map.map[model * map.width + col];
      const cell = table.nodeAt(pos)!;
      const spansBoundary = row > 0 && row < map.height && map.map[(row - 1) * map.width + col] === map.map[row * map.width + col];
      if (spansBoundary) {
        if (!grown.has(pos)) setAttrs(tr, tableStart + pos, { rowspan: cell.attrs.rowspan + 1 });
        grown.add(pos);
      } else {
        cells.push(emptyCopy(cell, { rowspan: 1 }));
      }
      col += cell.attrs.colspan;
    }
    if (!cells.length) return false;
    const source = table.child(model);
    const attrs = settleProperties(source, true) as TableRowAttrs;
    const { breaks, ...around } = sharedControls(table.maybeChild(row - 1), table.maybeChild(row));
    if (breaks) tr.setMeta(BREAKS_LOCK, true);
    const at = tr.mapping.map(rowPos);
    tr.insert(at, source.type.create({ ...attrs, ...around, header: row === 0 ? attrs.header : null, change: null }, cells));
    cursorNear(tr, at + 3).scrollIntoView();
    return true;
  });
}

export function addColumn(side: "before" | "after"): Command {
  return inTable((_state, tr, rect) => {
    const { map, table, tableStart } = rect;
    const col = side === "before" ? rect.left : rect.right;
    const model = side === "before" ? rect.left : rect.right - 1;
    const widths = columnWidths(table);
    const total = widths.reduce((sum, width) => sum + width, 0);
    const width = widths[model];
    let first = -1;
    for (let row = 0; row < map.height; row += 1) {
      const index = row * map.width + col;
      const spansBoundary = col > 0 && col < map.width && map.map[index - 1] === map.map[index];
      if (spansBoundary) {
        const pos = map.map[index];
        const cell = table.nodeAt(pos)!;
        setAttrs(tr, tr.mapping.map(tableStart + pos), { colspan: cell.attrs.colspan + 1, colwidth: null });
        row += cell.attrs.rowspan - 1;
      } else {
        const pos = map.map[row * map.width + model];
        const cell = table.nodeAt(pos)!;
        const at = map.positionAt(row, col, table);
        const $at = tr.doc.resolve(tr.mapping.map(tableStart + at));
        const { breaks, ...around } = sharedControls($at.nodeBefore, $at.nodeAfter);
        if (breaks) tr.setMeta(BREAKS_LOCK, true);
        if (first < 0) first = $at.pos;
        tr.insert($at.pos, emptyCopy(cell, { ...around, colspan: 1, colwidth: null, width }));
        row += cell.attrs.rowspan - 1;
      }
    }
    // The table keeps its width; every column gives up its share.
    const next = [...widths.slice(0, col), width, ...widths.slice(col)];
    const scale = total / (total + width);
    applyWidths(tr, tr.mapping.map(tableStart - 1, -1), next.map((value) => Math.round(value * scale)));
    if (first >= 0) cursorNear(tr, first + 2).scrollIntoView();
    tr.setMeta(MOVES_ONLY, true);
    return true;
  });
}

export function applyWidths(tr: Transaction, tablePos: number, widths: number[]) {
  const table = tr.doc.nodeAt(tablePos)!;
  const map = TableMap.get(table);
  const seen = new Set<number>();
  for (const pos of map.map) {
    if (seen.has(pos)) continue;
    seen.add(pos);
    const cell = table.nodeAt(pos)!;
    const left = map.colCount(pos);
    const own = widths.slice(left, left + cell.attrs.colspan);
    setAttrs(tr, tablePos + 1 + pos, { width: own.reduce((sum, width) => sum + width, 0), colwidth: null });
  }
  const { width } = table.attrs as TableAttrs;
  setAttrs(tr, tablePos, {
    grid: widths,
    ...(width?.type === "dxa" && { width: { type: "dxa", value: widths.reduce((sum, value) => sum + value, 0) } }),
  });
}

export const deleteRow: Command = unlessLocked((state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  return rect.top === 0 && rect.bottom === rect.map.height ? deleteTable(state, dispatch) : pmDeleteRow(state, dispatch && ((tr) => {
    const { tableStart, top, bottom } = rect;
    dispatch(tr.setMeta(DELETED_ROWS, { tableStart, top, bottom } satisfies DeletedRows));
  }));
});

export const deleteColumn: Command = unlessLocked((state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  if (rect.left === 0 && rect.right === rect.map.width) return deleteTable(state, dispatch && ((tr) => dispatch(tr.setMeta(MOVES_ONLY, true))));
  const widths = columnWidths(rect.table);
  return pmDeleteColumn(state, dispatch && ((tr) => {
    setGrid(tr, rect, [...widths.slice(0, rect.left), ...widths.slice(rect.right)]);
    dispatch(tr.setMeta(MOVES_ONLY, true));
  }));
});

/** Unlike the library's, this keeps a paragraph where the table was the only content. */
export const deleteTable: Command = unlessLocked((state, dispatch) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const { table, tableStart } = selectedRect(state);
    const { tr } = state;
    const from = tableStart - 1;
    const $from = state.doc.resolve(from);
    if ($from.parent.childCount === 1) tr.replaceWith(from, from + table.nodeSize, state.schema.nodes.paragraph.create());
    else tr.delete(from, from + table.nodeSize);
    dispatch(cursorNear(tr, from).scrollIntoView());
  }
  return true;
});

/** Cells that cannot be merged or split: the content of one would move, or the one with the lock would go. */
const hasLocks = ({ map, table, ...rect }: TableRect) =>
  map.cellsInRect(rect).some((pos) => lockOfCell(table.nodeAt(pos)!)) ||
  Array.from({ length: rect.bottom - rect.top }, (_, index) => table.child(rect.top + index)).some((row) => lockOfCell(row)?.content);

export const mergeCells: Command = unlessLocked((state, dispatch) => {
  if (!(state.selection instanceof CellSelection)) return false;
  const rect = selectedRect(state);
  const width = columnWidths(rect.table).slice(rect.left, rect.right).reduce((sum, value) => sum + value, 0);
  return pmMerge(state, dispatch && ((tr) => {
    const cell = tr.selection.ranges[0].$from.before();
    setAttrs(tr, cell, { width, colwidth: null });
    // Whole rows become one.
    if (rect.left === 0 && rect.right === rect.map.width && rect.bottom - rect.top > 1) {
      const table = tr.doc.nodeAt(rect.tableStart - 1)!;
      const from = tr.doc.resolve(cell).after();
      let to = from;
      for (let row = rect.top + 1; row < rect.bottom; row += 1) to += table.child(row).nodeSize;
      tr.delete(from, to);
      setAttrs(tr, cell, { rowspan: 1 });
    }
    tr.setMeta(MOVES_ONLY, true);
    dispatch(hasLocks(rect) ? tr.setMeta(BREAKS_LOCK, true) : tr);
  }));
});

export const splitCell: Command = unlessLocked((state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  return pmSplit(state, dispatch && ((tr) => {
    applyWidths(tr, rect.tableStart - 1, columnWidths(rect.table));
    // As in Word, the paragraphs go along the first row, and a cell left without one is written like the last of
    // them. Those of the rows below are written like the first.
    const table = tr.doc.nodeAt(rect.tableStart - 1)!;
    const cells = TableMap.get(table).cellsInRect(rect);
    const blocks = table.nodeAt(cells[0])!.children;
    const columns = rect.right - rect.left;
    // With a table among them, all of them stay where they are.
    const isWhole = blocks.some((block) => block.type.name === "table");
    const start = (column: number) => column * Math.floor(blocks.length / columns) + Math.min(column, blocks.length % columns);
    const empty = (like: PmNode) => state.schema.nodes.paragraph.create(like.type.name === "paragraph" ? { ...like.attrs, sectionId: null, change: null } : null);
    cells.map((pos, index) => ({ pos, index })).reverse().forEach(({ pos, index }) => {
      const cell = table.nodeAt(pos)!;
      const at = rect.tableStart + pos;
      if (!index && isWhole) return;
      const own = index < columns && !isWhole ? blocks.slice(start(index), start(index + 1)) : [];
      if (!own.length) own.push(empty(index < columns ? blocks[blocks.length - 1] : blocks[0]));
      if (index) tr.replaceWith(at + 1, at + cell.nodeSize - 1, own);
      else if (columns > 1 && blocks.length > 1) tr.replaceWith(at + 1 + own.reduce((size, node) => size + node.nodeSize, 0), at + cell.nodeSize - 1, []);
      if (index) setAttrs(tr, at, settleProperties(cell, true));
    });
    tr.setMeta(MOVES_ONLY, true);
    dispatch(hasLocks(rect) ? tr.setMeta(BREAKS_LOCK, true) : tr);
  }));
});

export function setTable(patch: Partial<TableAttrs>): Command {
  return inTable((state, tr, rect) => {
    const attrs = patch.styleId ? { ...patch, styleId: ensureStyle(state, tr, patch.styleId) } : patch;
    setAttrs(tr, rect.tableStart - 1, attrs);
    return true;
  });
}
/** Applies a table style and drops the direct borders and shading that would hide it. */
export function setTableStyle(styleId: string): Command {
  return inTable((state, tr, { table, tableStart }) => {
    setAttrs(tr, tableStart - 1, { styleId: ensureStyle(state, tr, styleId), borders: null });
    for (const pos of new Set(TableMap.get(table).map)) setAttrs(tr, tableStart + pos, { borders: null, shading: null });
    return true;
  });
}

export function toggleTableRegion(region: TableRegion): Command {
  return inTable((_state, tr, { table, tableStart }) => {
    const look = (table.attrs as TableAttrs).look ?? ["firstRow", "firstCol", "band1Horz"];
    setAttrs(tr, tableStart - 1, { look: look.includes(region) ? look.filter((name) => name !== region) : [...look, region] });
    return true;
  });
}

export function setCells(patch: Partial<Pick<TableCellAttrs, "shading" | "margins" | "vAlign" | "borders">>): Command {
  return inTable((_state, tr, { map, tableStart, ...rect }) => {
    for (const pos of map.cellsInRect(rect)) setAttrs(tr, tableStart + pos, patch);
    return true;
  });
}

export function setRows(patch: Partial<Pick<TableRowAttrs, "height" | "header" | "cantSplit">>): Command {
  return inTable((_state, tr, { table, tableStart, top, bottom }) => {
    let pos = tableStart;
    for (let row = 0; row < bottom; row += 1) {
      if (row >= top) setAttrs(tr, pos, patch);
      pos += table.child(row).nodeSize;
    }
    return true;
  });
}

/** Repeats the first rows down to the current one on every page. */
export const toggleHeaderRow: Command = unlessLocked((state, dispatch, view) => {
  if (!isInTable(state)) return false;
  const { table, tableStart, bottom } = selectedRect(state);
  const on = !table.child(bottom - 1).attrs.header;
  if (!dispatch) return true;
  void view;
  const { tr } = state;
  let pos = tableStart;
  table.forEach((row, _offset, index) => {
    const header = index < bottom ? on : false;
    setAttrs(tr, pos, { header: header ? true : null });
    pos += row.nodeSize;
  });
  dispatch(tr);
  return true;
});

export type BorderTarget = "all" | "none" | "outside" | "inside" | "top" | "bottom" | "left" | "right" | "insideH" | "insideV";
const NONE: Border = { style: "nil", size: 0, color: "auto" };

/** Draws borders on the selected cells, on both sides of shared edges so neighbours agree. */
export function setCellBorders(target: BorderTarget, border: Border | null): Command {
  return inTable((_state, tr, { map, table, tableStart, ...rect }) => {
    const value = target === "none" || !border ? NONE : border;
    const has = (...names: BorderTarget[]) => target === "all" || target === "none" || names.includes(target);
    const patches = new Map<number, TableBorders>();
    const put = (row: number, col: number, side: "top" | "bottom" | "left" | "right") => {
      if (row < 0 || col < 0 || row >= map.height || col >= map.width) return;
      const pos = map.map[row * map.width + col];
      patches.set(pos, { ...patches.get(pos), [side]: value });
    };
    for (let row = rect.top; row < rect.bottom; row += 1) {
      for (let col = rect.left; col < rect.right; col += 1) {
        const pos = map.map[row * map.width + col];
        const same = (r: number, c: number) => r >= 0 && c >= 0 && r < map.height && c < map.width && map.map[r * map.width + c] === pos;
        if (!same(row - 1, col) && (row === rect.top ? has("outside", "top") : has("inside", "insideH"))) {
          put(row, col, "top");
          put(row - 1, col, "bottom");
        }
        if (!same(row + 1, col) && (row === rect.bottom - 1 ? has("outside", "bottom") : has("inside", "insideH"))) {
          put(row, col, "bottom");
          put(row + 1, col, "top");
        }
        if (!same(row, col - 1) && (col === rect.left ? has("outside", "left") : has("inside", "insideV"))) {
          put(row, col, "left");
          put(row, col - 1, "right");
        }
        if (!same(row, col + 1) && (col === rect.right - 1 ? has("outside", "right") : has("inside", "insideV"))) {
          put(row, col, "right");
          put(row, col + 1, "left");
        }
      }
    }
    for (const [pos, borders] of patches) {
      setAttrs(tr, tableStart + pos, { borders: { ...table.nodeAt(pos)!.attrs.borders, ...borders } });
    }
    return true;
  });
}

/** Sets the width of the selected columns, in twips. */
export function setColumnWidth(width: number): Command {
  return inTable((_state, tr, { table, tableStart, left, right }) => {
    const widths = columnWidths(table).map((value, col) => (col >= left && col < right ? Math.max(100, Math.round(width)) : value));
    applyWidths(tr, tableStart - 1, widths);
    return true;
  });
}

export const distributeColumns: Command = inTable((_state, tr, { table, tableStart, left, right }) => {
  const widths = columnWidths(table);
  const even = Math.round(widths.slice(left, right).reduce((sum, value) => sum + value, 0) / (right - left));
  applyWidths(tr, tableStart - 1, widths.map((value, col) => (col >= left && col < right ? even : value)));
  return true;
});

export const setTableMargins = (cellMargins: CellMargins | null): Command => setTable({ cellMargins });
