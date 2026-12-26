/** Fills one frame (a page or a column) with boxes and decides where it ends. */
import type { Box, Cell, TableBox, TextBox } from "./boxes";
import { besideOf, clearTop, objectKey, type Around } from "./around";
import type { NoteRoom, RoomSnapshot } from "./notes";

/** Tolerance of the "does it fit" test, in pixels. */
export const EPS = 0.1;

export interface TextCursor {
  line: number;
  forced: number;
  /** Where the line starts, when the lines are worked out here. */
  at?: number;
}
export interface RowCursor {
  row: number;
  /** Cells already begun on an earlier page. `null`: nothing left. */
  cells: Map<Cell, Cursor | null>;
}
export interface Cursor {
  index: number;
  text?: TextCursor;
  row?: RowCursor;
}

export interface CellBreak {
  cell: Cell;
  /** Absent when the whole cell moves. */
  brk: RawBreak | null;
  /** Where the content of the cell ends in the old frame. */
  bottom: number;
}
export interface RawBreak {
  box: Box;
  at: "block" | "line" | "row";
  /** Where the content ends in the old frame, from its top. */
  bottom: number;
  line?: number;
  /** Index of the explicit break that caused it. */
  forced?: number;
  row?: number;
  cells?: CellBreak[];
}

export interface Placed {
  box: Box;
  /** From the top of the frame. */
  y: number;
  bottom: number;
  /** Lines of a paragraph that are here. */
  from: number;
  to: number;
  /** Lowered to go under an object. */
  lowered: boolean;
}

export type Reason = "full" | "page" | "column" | "section" | "end";

export interface FillResult {
  next: Cursor | null;
  reason: Reason;
  /** Bottom of the last thing placed. */
  y: number;
  fit: number;
  brk: RawBreak | null;
  placed: Placed[];
  /** Height of the repeated table header at the top, when there is one. */
  headerHeight: number;
}

/** How to treat the space above the first box. `rest`: what is left of it after the space of the block above. */
export type TopSpace = "none" | "full" | "section" | "lead" | "rest";

export interface FillOptions {
  limit: number;
  top: TopSpace;
  room: NoteRoom | null;
  /** Place something even if it does not fit. False when another frame may be emptier. */
  force: boolean;
  /** Rows are never cut: in columns a row can only move as a whole. */
  wholeRows?: boolean;
  /** Content of a table cell. */
  nested?: boolean;
  /** Of this column, when they are not all the same. */
  width?: number;
  /** Objects of the page, where text cannot go around them by itself. */
  around?: Around;
}

interface Step extends Placed {
  index: number;
  fitBefore: number;
  yBefore: number;
  room: RoomSnapshot | null;
}

/** Space after the block above `index`, seen through the mark that ends a section. */
export const afterOf = (boxes: readonly Box[], index: number): number =>
  (boxes[index - 1]?.mark ? boxes[index - 2] : boxes[index - 1])?.after ?? 0;

export function topSpace(boxes: readonly Box[], index: number, mode: TopSpace): number {
  const box = boxes[index];
  if (mode === "none") return 0;
  if (mode === "lead") return box.lead;
  if (mode === "rest") return Math.max(0, box.lead - afterOf(boxes, index));
  if (mode === "section") {
    return Math.max(0, box.before - afterOf(boxes, index));
  }
  return box.before;
}

export function headerHeightOf(box: TableBox, cursor: RowCursor, limit: number): number {
  if (!box.headerRows || cursor.row < box.headerRows) return 0;
  const height = box.rows[box.headerRows - 1].bottom - box.rows[0].top;
  return height > limit / 2 ? 0 : height;
}

export function fill(boxes: readonly Box[], start: Cursor, options: FillOptions): FillResult {
  const { limit, room, nested, around } = options;
  const beside = around && besideOf(around);
  const steps: Step[] = [];
  let y = 0;
  let fit = 0;
  let headerHeight = 0;

  const available = () => limit - (room?.height ?? 0);
  const done = (next: Cursor | null, reason: Reason, brk: RawBreak | null): FillResult => ({
    next, reason, y, fit, brk, headerHeight,
    placed: steps.map(({ box, y: top, bottom, from, to, lowered }) => ({ box, y: top, bottom, from, to, lowered })),
  });
  const blockBreak = (index: number, reason: Reason): FillResult =>
    done({ index }, reason, { box: boxes[index], at: "block", bottom: y });

  /** Ends the frame before `index`, taking along what must stay with it. */
  const breakBefore = (index: number): FillResult => {
    let first = steps.length;
    if (!nested) {
      while (first > 0 && steps[first - 1].box.keepNext) first -= 1;
      const cut = steps[first];
      // A chain that fills the frame cannot be kept together.
      const partial = first === 0 && Boolean(start.text || start.row);
      if (first === 0 && (options.force || partial)) first = steps.length;
      else if (cut && first < steps.length) {
        y = cut.yBefore;
        fit = cut.fitBefore;
        if (cut.room) room?.restore(cut.room);
        steps.length = first;
        return blockBreak(cut.index, "full");
      }
    }
    return blockBreak(index, "full");
  };

  for (let index = start.index; index < boxes.length; index += 1) {
    const box = boxes[index];
    const isFirst = steps.length === 0;
    const resumed = index === start.index ? start : undefined;
    if (!isFirst && box.breakBefore && !nested) return blockBreak(index, "page");

    const continuing = Boolean(resumed?.text || resumed?.row);
    const gap = isFirst ? (continuing ? 0 : topSpace(boxes, index, options.top)) : box.lead;
    const fitGap = isFirst ? (options.top === "lead" && !continuing ? box.fitLead : gap) : box.fitLead;
    let top = y + gap;
    let fitTop = fit + fitGap;
    const line = resumed?.text?.line ?? 0;
    let lowered = 0;
    if (box.frame) { /* Takes no room. */ }
    else if (around && (around.objects.length || (box.kind === "text" && (box.plan || box.anchors.length)))) {
      if (box.kind === "text") box.reflow(around.width, line, { beside: beside!, top: around.top + top });
      if (!continuing && !(box.kind === "text" && (box.plan?.flow || box.mark))) lowered = clearTop(beside!, around.width, box, around.top + top, box.h) - around.top - top;
    } else if (options.width !== undefined && box.kind === "text") box.reflow(options.width, line);
    top += lowered;
    fitTop += lowered;
    const step: Step = {
      box, index, y: top, bottom: top, yBefore: y, fitBefore: fit, room: room?.save() ?? null, from: line, to: Infinity, lowered: lowered > 0,
    };
    const accept = (bottom: number, fitBottom: number) => {
      y = bottom;
      fit = fitBottom;
      step.bottom = bottom;
      steps.push(step);
    };

    if (box.kind === "text") {
      const forced = box.forced.length > (resumed?.text?.forced ?? 0);
      if (box.mark && !isFirst) accept(top + box.h, fit);
      else if (!continuing && !forced && !(around && box.anchors.length) && box.notes.length === 0 && fitTop + box.fit + tail(box, room) <= available() + EPS) {
        accept(top + box.h, fitTop + box.fit);
      } else {
        const result = placeText(box, resumed?.text, top, fitTop, limit, room, options.force && isFirst, isFirst, around, top - lowered);
        if (result.line === null) {
          accept(result.bottom, result.fitBottom);
        } else if (result.placed) {
          accept(result.bottom, result.fitBottom);
          const forcedIndex = result.forced;
          step.to = result.line;
          const at = box.plan?.flow ? { at: box.plan.lines[result.line]?.start } : {};
          return done(
            { index, text: { line: result.line, forced: (resumed?.text?.forced ?? 0) + (forcedIndex === null ? 0 : 1), ...at } },
            forcedIndex === null ? "full" : box.forced[forcedIndex].kind,
            {
              box, at: "line", bottom: result.bottom, line: result.line,
              forced: forcedIndex === null ? undefined : forcedIndex,
            },
          );
        } else if (continuing) {
          return { ...done(resumed!, "full", null) };
        } else return breakBefore(index);
      }
      const last = box.forced.at(-1);
      if (last?.atEnd && index + 1 < boxes.length) return blockBreak(index + 1, last.kind);
    } else if (box.kind === "atom") {
      if (fitTop + box.fit > available() + EPS && !(isFirst && options.force)) return breakBefore(index);
      if (room && !room.add(fitTop + box.fit, limit, box.notes, isFirst && options.force)) return breakBefore(index);
      accept(top + box.h, fitTop + box.fit);
    } else {
      const result = placeTable(box, resumed?.row, top, fitTop, options, isFirst);
      if (isFirst) headerHeight = result.header;
      if (result.next === null) accept(result.bottom, result.fitBottom);
      else if (result.placed) {
        accept(result.bottom, result.fitBottom);
        return done({ index, row: result.next }, "full", result.brk);
      } else if (continuing) return done(resumed!, "full", null);
      else return breakBefore(index);
    }
    if (box.sectionEnd && !nested) {
      return index + 1 < boxes.length ? blockBreak(index + 1, "section") : done(null, "end", null);
    }
  }
  return done(null, "end", null);
}

/** Over footnotes, Word also wants room for the space after the paragraph. */
const tail = (box: TextBox, room: NoteRoom | null, notes: readonly string[] = []): number =>
  room && (room.height > 0 || notes.length) ? box.after : 0;

interface TextResult {
  /** First line of the next frame; `null` when the paragraph is complete. */
  line: number | null;
  forced: number | null;
  placed: boolean;
  bottom: number;
  fitBottom: number;
}

function placeText(
  box: TextBox, cursor: TextCursor | undefined, top: number, fitTop: number, limit: number,
  room: NoteRoom | null, force: boolean, atTop: boolean, around?: Around, objectsTop = top,
): TextResult {
  const lines = box.lines();
  const from = cursor?.line ?? 0;
  const forcedIndex = cursor?.forced ?? 0;
  const pending = box.forced[forcedIndex];
  const forcedLine = pending && !pending.atEnd ? box.forcedLine(forcedIndex) : Infinity;
  const base = from > 0 || cursor ? (lines[from]?.top ?? 0) : 0;
  const fitBase = from > 0 || cursor ? (lines[from]?.fitTop ?? 0) : 0;
  const end = Math.min(lines.length, forcedLine);
  const saves: (RoomSnapshot | null)[] = [];
  const bottomAt = (line: number) => (line === lines.length ? box.h : (lines[line - 1]?.bottom ?? 0)) - base;
  const fitAt = (line: number) => (line === lines.length ? box.fit : (lines[line - 1]?.fitBottom ?? 0)) - fitBase;

  /** Lines whose object would not go in this frame: they wait for the next one, as in Word. The objects stay when the text goes under them. */
  const waiting = new Set<number>();
  const banned = new Set<number>();
  for (const rel of around ? box.anchors : []) {
    const reach = around!.reach(box, rel, atTop);
    if (around!.banned.has(objectKey({ box, rel }))) banned.add(box.lineOf(rel - 1));
    else if (reach !== null && objectsTop + reach > limit + EPS) waiting.add(box.lineOf(rel - 1));
  }

  let line = from;
  while (line < end) {
    if ((waiting.has(line) && !(atTop && line === from)) || (banned.has(line) && !(force && line === from))) break;
    saves[line] = room?.save() ?? null;
    const { notes } = lines[line];
    const bottom = fitTop + lines[line].fitBottom - fitBase + (line === lines.length - 1 ? tail(box, room, notes) : 0);
    const must = force && line === from;
    const fits = room ? room.add(bottom, limit, notes, must) : must || bottom <= limit + EPS;
    if (!fits) break;
    line += 1;
  }
  const stop = (at: number, forced: number | null): TextResult => ({
    line: at, forced, placed: true,
    bottom: at === from ? top : top + bottomAt(at),
    fitBottom: at === from ? fitTop : fitTop + fitAt(at),
  });
  if (line === end) {
    if (forcedLine !== Infinity) return stop(forcedLine, forcedIndex);
    return { line: null, forced: null, placed: true, bottom: top + bottomAt(line), fitBottom: fitTop + fitAt(line) };
  }

  let cut = line;
  if (box.keepLines && from === 0 && !cursor) cut = 0;
  else if (box.widow) {
    if (end === lines.length && end - cut === 1) cut -= 1;
    if (from === 0 && cut === 1) cut = 0;
  }
  if (from === 0 && cut < Math.min(box.head, end)) cut = 0;
  if (cut <= from) {
    if (!force) {
      if (saves[from]) room?.restore(saves[from]!);
      return { line: from, forced: null, placed: false, bottom: top, fitBottom: fitTop };
    }
    cut = line;
  }
  if (cut < line && saves[cut]) room?.restore(saves[cut]!);
  return stop(cut, null);
}

interface TableResult {
  next: RowCursor | null;
  placed: boolean;
  bottom: number;
  fitBottom: number;
  brk: RawBreak | null;
  header: number;
}

const startOf: Cursor = { index: 0 };
const UNLIMITED = 1e9;

function contentRest(cell: Cell, cursor: Cursor): FillResult {
  return fill(cell.boxes, cursor, { limit: UNLIMITED, top: "none", room: null, force: true, nested: true });
}

function placeTable(
  box: TableBox, cursor: RowCursor | undefined, top: number, fitTop: number, options: FillOptions, isFirst: boolean,
): TableResult {
  const { rows } = box;
  const { limit, room } = options;
  const first = cursor?.row ?? 0;
  const header = cursor ? headerHeightOf(box, cursor, limit) : 0;
  const begun = cursor?.cells ?? new Map<Cell, Cursor | null>();
  /** The row at the top is the rest of one that began before. */
  const partial = rows[first].cells().some((cell) => begun.has(cell));
  // Half of a collapsed outer border sticks out above the first row and below the last.
  const edge = cursor ? 0 : rows[0].top;
  const bodyTop = top + header + edge;
  const fitBody = fitTop + header;
  let offset = bodyTop - rows[first].top;
  let bottom = bodyTop;
  let fitBottom = fitBody;
  let row = first;
  const saves: (RoomSnapshot | null)[] = [];
  const bottoms: [number, number][] = [];

  const contentTop = (cell: Cell) => (begun.has(cell) ? bodyTop : offset + rows[cell.row].top) + cell.padTop;
  const cellsCrossing = (at: number, whole: boolean): { cells: CellBreak[]; next: Map<Cell, Cursor | null> } => {
    // A break between rows: the row moves complete, cells that reach into it are cut.
    const cells: CellBreak[] = whole
      ? rows[at].cells().map((cell) => ({ cell, brk: null, bottom: bottoms[at]?.[0] ?? bottom }))
      : [];
    const next = new Map<Cell, Cursor | null>();
    for (const cell of options.wholeRows ? [] : rows[at].spanning()) {
      const from = begun.has(cell) ? begun.get(cell)! : startOf;
      if (from === null) {
        next.set(cell, null);
        continue;
      }
      const start = contentTop(cell);
      const part = fill(cell.boxes, from, {
        limit: bottom - start, top: begun.has(cell) ? "none" : "lead", room: null, force: false, nested: true,
      });
      next.set(cell, part.next);
      if (part.next) cells.push({ cell, brk: part.brk ?? firstBreak(cell, part.next, part.y), bottom: start + part.y });
    }
    return { cells, next };
  };
  const breakAt = (at: number): TableResult => {
    [bottom, fitBottom] = bottoms[at] ?? [bottom, fitBottom];
    if (saves[at]) room?.restore(saves[at]!);
    const { cells, next } = cellsCrossing(at, true);
    return {
      next: { row: at, cells: next }, placed: true, bottom, fitBottom, header,
      brk: { box, at: "row", bottom, row: at, cells },
    };
  };
  const refuse = (): TableResult => {
    if (saves[first]) room?.restore(saves[first]!);
    return { next: { row: first, cells: begun }, placed: false, bottom: top, fitBottom: fitTop, brk: null, header };
  };

  for (; row < rows.length; row += 1) {
    const current = rows[row];
    saves[row] = room?.save() ?? null;
    bottoms[row] = [bottom, fitBottom];
    const resumedRow = row === first && partial;
    let height = current.bottom - current.top;
    let fitHeight = current.fitBottom - current.fitTop;
    if (resumedRow) {
      height = 0;
      for (const [cell, at] of begun) {
        if (at) height = Math.max(height, cell.padTop + contentRest(cell, at).y + cell.padBottom);
      }
      fitHeight = height;
    }
    const next = fitBottom + fitHeight;
    const only = row === first && isFirst && options.force;
    const fits = room ? room.add(next, limit, resumedRow ? [] : current.notes) : next <= limit + EPS;
    if (fits) {
      bottom += height;
      fitBottom = next;
      offset = bottom - current.bottom;
      continue;
    }

    // Split the row when every cell can leave at least one line on this side.
    if (!options.wholeRows && (!current.cantSplit || only)) {
      const space = limit - (room?.height ?? 0);
      const start = bottom;
      const cells: CellBreak[] = [];
      const cuts = new Map<Cell, Cursor | null>();
      let used = 0;
      let possible = true;
      let split = false;
      for (const cell of [...current.cells(), ...current.spanning()]) {
        const from = begun.has(cell) ? begun.get(cell)! : startOf;
        if (from === null) {
          cuts.set(cell, null);
          continue;
        }
        const spanned = cell.row < row;
        const cellTop = spanned ? contentTop(cell) : start + cell.padTop;
        const part = fill(cell.boxes, from, {
          limit: space - cellTop - (spanned ? 0 : 0), top: begun.has(cell) ? "none" : "lead", room: null,
          force: only, nested: true,
        });
        if (part.next && part.placed.length === 0) {
          possible = false;
          break;
        }
        used = Math.max(used, cellTop + part.y - start);
        cuts.set(cell, part.next);
        if (part.next) {
          split = true;
          cells.push({ cell, brk: part.brk ?? firstBreak(cell, part.next, part.y), bottom: cellTop + part.y });
        }
      }
      if (possible && split) {
        for (const cut of cells) if (cut.brk) shiftBreak(cut.brk, cut.bottom - cut.brk.bottom);
        const notesFit = room ? room.add(start + used, limit, resumedRow ? [] : current.notes, true) : true;
        if (notesFit) {
          bottom = start + used;
          fitBottom += used;
          return {
            next: { row, cells: cuts }, placed: true, bottom, fitBottom, header,
            brk: { box, at: "row", bottom, row, cells },
          };
        }
      }
    }
    if (row === first) {
      if (!only) return refuse();
      // Nothing to cut: let it overflow rather than loop.
      room?.add(next, limit, current.notes, true);
      bottom += height;
      fitBottom = next;
      offset = bottom - current.bottom;
      continue;
    }
    let at = row;
    while (at > first && rows[at - 1].keepNext) at -= 1;
    if (at === first) {
      if (!isFirst) return refuse();
      at = row;
    }
    const result = breakAt(at);
    fixSpans(result);
    return result;
  }
  bottom += Math.max(0, box.h - rows[rows.length - 1].bottom);
  return { next: null, placed: true, bottom, fitBottom, brk: null, header };
}

/** Break positions inside cells are found from the top of the cell; the frame needs them from its own top. */
function shiftBreak(brk: RawBreak, by: number): void {
  brk.bottom += by;
  for (const cell of brk.cells ?? []) {
    cell.bottom += by;
    if (cell.brk) shiftBreak(cell.brk, by);
  }
}
function fixSpans(result: TableResult): void {
  for (const cell of result.brk?.cells ?? []) if (cell.brk) shiftBreak(cell.brk, cell.bottom - cell.brk.bottom);
}

function firstBreak(cell: Cell, next: Cursor, bottom: number): RawBreak {
  return { box: cell.boxes[next.index], at: "block", bottom };
}
