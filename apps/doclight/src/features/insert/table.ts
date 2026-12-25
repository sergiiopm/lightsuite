/** What the properties of a table show, and the changes they make as one undo step. */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { CellSelection, isInTable, selectedRect } from "@tiptap/pm/tables";
import {
  applyWidths, columnWidths, getParts, setCellBorders, type BorderTarget, type Command, type TableAttrs, type TableCellAttrs,
} from "@/editor/core";
import type { Border, StyleSheet, TableBorders, TableStyleProps } from "@/model/document";

export type Edge = "top" | "bottom" | "left" | "right" | "insideH" | "insideV";
export const EDGES: Edge[] = ["top", "insideH", "bottom", "left", "insideV", "right"];

export function tableStyleValue<K extends keyof TableStyleProps>(sheet: StyleSheet, id: string | null, key: K): TableStyleProps[K] {
  for (let style = id ? sheet.styles[id] : undefined, left = 12; style && left; style = style.basedOn ? sheet.styles[style.basedOn] : undefined, left -= 1) {
    if (style.table?.[key]) return style.table[key];
  }
  return undefined;
}

export interface TableInfo { table: PmNode; pos: number; cell: PmNode; rows: number; cols: number; rowNode: PmNode; columnWidth: number; single: boolean }
export function tableInfo(state: EditorState): TableInfo | null {
  if (!isInTable(state)) return null;
  const { table, tableStart, map, top, left, right, bottom } = selectedRect(state);
  return {
    table, pos: tableStart - 1, cell: table.nodeAt(map.map[top * map.width + left])!, rows: bottom - top, cols: right - left, rowNode: table.child(bottom - 1),
    columnWidth: columnWidths(table)[left], single: map.width === 1 && map.height === 1,
  };
}

/** Borders the chosen cells show, from the most specific place that sets them. */
export function shownBorders(state: EditorState, whole: boolean): TableBorders {
  const { table, map, ...rect } = selectedRect(state);
  const { styles } = getParts(state);
  const attrs = table.attrs as TableAttrs;
  const general = { ...tableStyleValue(styles, attrs.styleId, "borders"), ...attrs.borders };
  const { top, left, right, bottom } = whole ? { top: 0, left: 0, right: map.width, bottom: map.height } : rect;
  const own = (row: number, col: number) => (table.nodeAt(map.map[row * map.width + col])!.attrs as TableCellAttrs).borders ?? {};
  const first = own(top, left);
  const last = own(bottom - 1, right - 1);
  return {
    top: first.top ?? (top === 0 ? general.top : general.insideH), left: first.left ?? (left === 0 ? general.left : general.insideV),
    bottom: last.bottom ?? (bottom === map.height ? general.bottom : general.insideH), right: last.right ?? (right === map.width ? general.right : general.insideV),
    insideH: first.bottom && bottom - top > 1 ? first.bottom : general.insideH, insideV: first.right && right - left > 1 ? first.right : general.insideV,
  };
}

/** Runs the commands over every cell of the table and leaves the selection as it was. */
export function onWholeTable(...commands: Command[]): Command[] {
  let back: ReturnType<EditorState["selection"]["getBookmark"]> | null = null;
  return [
    (state, dispatch) => {
      const { map, tableStart } = selectedRect(state);
      back = state.selection.getBookmark();
      dispatch?.(state.tr.setSelection(CellSelection.create(state.doc, tableStart + map.map[0], tableStart + map.map[map.map.length - 1])));
      return true;
    },
    ...commands,
    (state, dispatch) => {
      dispatch?.(state.tr.setSelection(back!.resolve(state.doc)));
      return true;
    },
  ];
}

export const borderCommands = (borders: Partial<Record<Edge, Border | null>>): Command[] =>
  EDGES.filter((edge) => edge in borders).map((edge) => setCellBorders(edge as BorderTarget, borders[edge] ?? null));

/** Total width in twips; the columns keep their proportions. */
export const setTableWidth = (width: number): Command => (state, dispatch) => {
  const { table, tableStart } = selectedRect(state);
  const widths = columnWidths(table);
  const scale = width / widths.reduce((sum, value) => sum + value, 0);
  const { tr } = state;
  tr.setNodeAttribute(tableStart - 1, "width", { type: "dxa", value: width });
  applyWidths(tr, tableStart - 1, widths.map((value) => Math.round(value * scale)));
  dispatch?.(tr);
  return true;
};
