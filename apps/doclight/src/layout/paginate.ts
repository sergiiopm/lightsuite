/**
 * Turns boxes into pages, one page at a time. Pure: no DOM, so the rules can be tested
 * alone, and a page depends only on its `PageStart`, so layout can stop as soon as a
 * start repeats an earlier one.
 */
import type { Section } from "@/model/document";
import { objectKey, type Around, type PageObject } from "./around";
import type { Box, Cell, TableBox } from "./boxes";
import { fillEndnotes, type NoteCursor, type PlacedEndnotes } from "./endnotes";
import { afterOf, fill, headerHeightOf, topSpace, type Cursor, type FillResult, type RawBreak, type TopSpace } from "./fill";
import { storyVariant, type PageGeometry, type Variant } from "./geometry";
import { NoteRoom, type NoteLookup, type NoteSlice } from "./notes";

export interface Shift { dx: number; dy: number }

export interface PageStart {
  box: Box | null;
  text?: Cursor["text"];
  row?: Cursor["row"];
  carry: NoteSlice[];
  section: number;
  /** 1 for the first page of the section. */
  sectionPage: number;
  /** Displayed number. */
  number: number;
  top: TopSpace;
  /** What the previous page left to be moved here. */
  pending: Pending | null;
  blank?: boolean;
  /** The section before has endnotes left, which go first. `section` is still that one. */
  sectionNotes?: NoteCursor;
}

/** A break waiting for the place where its content goes on. */
interface Pending {
  raw: RawBreak;
  /** From the bottom of the old content to the top of the page after it. */
  toNextPage: number;
  /** Bottom of the old content in its own page. */
  bottom: number;
  shift: Shift;
}

export interface CellGap {
  cell: Cell;
  gap: number;
  brk: Break | null;
}

/** Content that goes on in another page or column, and how far it has to move. */
export interface Break {
  box: Box;
  at: "block" | "line" | "row";
  line?: number;
  forced?: number;
  row?: number;
  /** Space added in the flow, pixels. Negative only for blocks. */
  gap: number;
  /** Space after the block above, which collapses with the gap. */
  above: number;
  /** Extra displacement that does not push what follows (columns). */
  shift: Shift;
  cells: CellGap[];
  /** Where the content ended, in its page, and how many pages back that is. */
  oldBottom: number;
  pagesBack: number;
  /** Where the content goes on, in this page. */
  y: number;
  headerY: number | null;
}

export interface PlacedBox {
  box: Box;
  x: number;
  y: number;
  bottom: number;
  /** Lines of a paragraph that are here. */
  from: number;
  to: number;
}

export interface Region {
  section: number;
  top: number;
  bottom: number;
  columns: PageGeometry["columns"];
}

export interface PageLayout {
  start: PageStart;
  section: number;
  number: number;
  variant: Variant;
  geometry: PageGeometry;
  /** Text area, with tall headers and footers taken into account. */
  bodyTop: number;
  bodyBottom: number;
  blank: boolean;
  regions: Region[];
  placed: PlacedBox[];
  breaks: Break[];
  notes: NoteSlice[];
  endnotes: PlacedEndnotes | null;
  /** Endnotes after a section that ends here. */
  sectionNotes: PlacedEndnotes[];
  /** Top of the footnotes when they go right under the text. */
  notesTop: number | null;
  /** Added after the text for the endnotes. */
  tail?: boolean;
  /** Offset from the left of the widest page to the text of this one. */
  x: number;
  /** What is out of the text. */
  objects?: readonly PageObject[];
}

export interface LayoutEnv {
  sections: Section[];
  geometries: PageGeometry[];
  evenAndOdd: boolean;
  /** Height of header or footer content for a section and variant. */
  storyHeight(section: number, kind: "header" | "footer", variant: Variant): number;
  note: NoteLookup;
  endnote: NoteLookup;
  /** Endnotes to place after a section that is not the last one. */
  sectionNotes(section: number): readonly string[];
  notesBeneath(section: number): boolean;
  noteSeparator: number;
  pageGap: number;
  /** The objects of a page just laid out. */
  objects(page: PageLayout): PageObject[];
  /** See `Around`. `last`: there are no more columns in the page. */
  reach(page: PageLayout, column: { left: number; width: number }, last: boolean, box: Box, rel: number, atTop: boolean): number | null;
  /** Rounds a place on the page to what the browser can represent. */
  snap(value: number): number;
}

export const pagePitch = (geometry: PageGeometry, pageGap: number) => Math.ceil(geometry.height) + Math.round(pageGap);

const NO_SHIFT: Shift = { dx: 0, dy: 0 };
const MIN_TEXT = 24;

export function firstStart(boxes: readonly Box[], env: LayoutEnv): PageStart {
  return {
    box: boxes[0] ?? null, carry: [], section: 0, sectionPage: 1,
    number: env.sections[0]?.pageNumbers?.start ?? 1, top: "full", pending: null,
  };
}

export function bodyArea(env: LayoutEnv, section: number, variant: Variant): { top: number; bottom: number } {
  const geometry = env.geometries[section];
  const header = env.storyHeight(section, "header", variant);
  const footer = env.storyHeight(section, "footer", variant);
  let { top, bottom } = geometry;
  if (header > 0 && !geometry.fixedTop) top = Math.max(top, geometry.headerTop + header);
  if (footer > 0 && !geometry.fixedBottom) bottom = Math.min(bottom, geometry.height - geometry.footerBottom - footer);
  // A header taller than the page must not leave it without text.
  if (bottom - top < MIN_TEXT * 2) {
    top = Math.min(top, geometry.height / 2);
    bottom = Math.max(bottom, top + MIN_TEXT * 2);
  }
  return { top: env.snap(top), bottom };
}

function cellBreaks(raw: RawBreak, distance: (bottom: number) => number, top: number): CellGap[] {
  return (raw.cells ?? []).map(({ cell, brk, bottom }) => {
    if (!brk) return { cell, gap: top + distance(bottom), brk: null };
    const y = top + cell.padTop;
    return { cell, gap: y + distance(bottom), brk: resolve(brk, distance, y, NO_SHIFT, 0, 0) };
  });
}

function resolve(
  raw: RawBreak, distance: (bottom: number) => number, y: number, previous: Shift, dx: number, pagesBack: number,
): Break {
  const need = y + distance(raw.bottom) + previous.dy;
  const block = raw.at === "block";
  const stretch = block || need >= 0;
  return {
    box: raw.box, at: raw.at, line: raw.line, forced: raw.forced, row: raw.row,
    gap: stretch ? need : 0, above: 0,
    shift: { dx, dy: stretch ? 0 : need },
    cells: raw.at === "row" && stretch ? cellBreaks(raw, (bottom) => distance(bottom) + previous.dy, y) : [],
    oldBottom: raw.bottom, pagesBack, y, headerY: null,
  };
}

export interface PageResult { page: PageLayout; next: PageStart | null }

/** Objects placed one by one. With more in the page, several go at the same time. */
const OBJECT_PASSES = 16;

export function layoutPage(boxes: readonly Box[], start: PageStart, env: LayoutEnv): PageResult {
  if (start.blank) return layoutAround(boxes, start, env, [], new Set());
  // As in Word, an object goes where the text it follows is without it, once the ones before are in place, and stays
  // there although the text around it moves. Following the text it could go up and down for ever.
  const placed = new Map<string, PageObject>();
  const banned = new Set<string>();
  for (;;) {
    const objects = [...placed.values()];
    const result = layoutAround(boxes, start, env, objects, banned);
    const found = env.objects(result.page);
    const here = new Set(found.map(objectKey));
    const gone = objects.find((object) => !here.has(objectKey(object)));
    if (gone) {
      placed.delete(objectKey(gone));
      banned.add(objectKey(gone));
      continue;
    }
    const left = found.filter((object) => !placed.has(objectKey(object)));
    let room = Math.ceil(left.length / OBJECT_PASSES);
    for (const object of left) {
      if (room === 0) break;
      placed.set(objectKey(object), object);
      // The ones that move no text let the next go in too.
      if (moves(object) && !banned.has(objectKey(object))) room -= 1;
    }
    if (!left.some(moves)) {
      result.page.objects = [...placed.values()];
      return result;
    }
  }
}
const moves = ({ anchor }: PageObject) => anchor.wrap !== "none";

function layoutAround(boxes: readonly Box[], start: PageStart, env: LayoutEnv, objects: readonly PageObject[], banned: ReadonlySet<string>): PageResult {
  let section = start.section;
  const geometry = env.geometries[section];
  const variant = storyVariant(env.sections[section], start.sectionPage, start.number, env.evenAndOdd);
  const area = bodyArea(env, section, variant);
  const pitch = pagePitch(geometry, env.pageGap);
  const page: PageLayout = {
    start, section, number: start.number, variant, geometry, bodyTop: area.top, bodyBottom: area.bottom,
    blank: Boolean(start.blank), regions: [], placed: [], breaks: [], notes: [], endnotes: null, sectionNotes: [], notesTop: null, x: 0,
  };
  const follow = (extra: Partial<PageStart>): PageStart => ({
    box: null, carry: [], section, sectionPage: start.sectionPage + 1, number: start.number + 1, top: "none",
    pending: null, ...extra,
  });
  if (start.blank) {
    const pending = start.pending && { ...start.pending, toNextPage: start.pending.toNextPage + pitch };
    return { page, next: { ...start, blank: false, number: start.number + 1, sectionPage: 1, pending } };
  }

  const room = new NoteRoom(env.note, env.noteSeparator);
  if (start.carry.length) room.resume(start.carry, area.bottom - area.top, start.box ? MIN_TEXT : 0);
  let cursor: Cursor | null = start.box && { index: start.box.index, text: start.text, row: start.row };
  let pending = start.pending;
  let top = start.top;
  let y = area.top;
  let atTop = true;
  let shift = NO_SHIFT;
  /** The browser already puts the next block in its place. */
  let natural = false;

  if (start.sectionNotes && cursor) {
    const result = afterSection(area.top, start.sectionNotes);
    if (result) return result;
  }

  while (cursor) {
    const { columns } = env.geometries[section];
    const height = area.bottom - y;
    const aroundOf = (column: number): Around => {
      const place = { left: env.geometries[section].left + columns.at[column].x, width: columns.at[column].width };
      return {
        ...place, top: y, objects, banned,
        reach: (box, rel, atTop) => env.reach(page, place, column + 1 === columns.count, box, rel, atTop),
      };
    };
    const sectionType = env.sections[section + 1]?.type;
    const flowsOn = sectionType === "continuous" || (sectionType === "nextColumn" && columns.count === 1);
    const run = (limit: number): FillResult[] => {
      const results: FillResult[] = [];
      let at: Cursor | null = cursor;
      for (let column = 0; column < columns.count && at; column += 1) {
        const result: FillResult = fill(boxes, at, {
          limit, room, wholeRows: columns.count > 1, force: atTop && column === 0, top: column === 0 ? top : "none",
          width: columns.unequal ? columns.at[column].width : undefined,
          around: aroundOf(column),
        });
        results.push(result);
        at = result.next;
        if (result.reason === "page" || result.reason === "section" || result.reason === "end") break;
      }
      return results;
    };
    const before = room.save();
    let results = run(height);
    if (columns.count > 1) results = settleColumns(results, run, height, before, room, flowsOn);

    const region: Region = { section, top: y, bottom: y, columns };
    results.forEach((result, column) => {
      const dx = columns.at[column].x;
      if (result.placed.length === 0) return;
      const first = result.placed[0];
      if (pending && !(natural && column === 0)) {
        const raw = pending.raw;
        const { bottom, toNextPage } = pending;
        const samePage = toNextPage === 0;
        const base = samePage ? -bottom : toNextPage;
        // `distance(b)` turns a place in the old frame into one relative to this page.
        const distance = (value: number) => base + bottom - value;
        const target = env.snap(y + (raw.at === "block" ? first.y : 0) + result.headerHeight);
        const brk = resolve(raw, distance, target, pending.shift, dx, samePage ? 0 : 1);
        brk.oldBottom = bottom;
        brk.above = boxes[first.box.index - 1]?.after ?? 0;
        if (result.headerHeight) brk.headerY = y;
        page.breaks.push(brk);
        shift = brk.shift;
        const second = result.placed[1];
        if (second && shift.dy) {
          // The flow still counts the lines that went to the other column: pull the next block back.
          page.breaks.push({
            box: second.box, at: "block", gap: second.y - first.bottom + shift.dy, above: first.box.after,
            shift: { dx, dy: 0 }, cells: [], oldBottom: y + first.bottom, pagesBack: 0, y: env.snap(y + second.y), headerY: null,
          });
        }
      }
      result.placed.forEach(({ box, lowered, ...placed }, index) => {
        page.placed.push({ box, x: dx, y: y + placed.y, bottom: y + placed.bottom, from: placed.from, to: placed.to });
        if (!lowered || page.breaks.some((brk) => brk.box === box && brk.at === "block")) return;
        const bottom = index ? result.placed[index - 1].bottom : 0;
        page.breaks.push({
          box, at: "block", gap: placed.y - bottom, above: boxes[box.index - 1]?.after ?? 0,
          shift: { dx, dy: 0 }, cells: [], oldBottom: y + bottom, pagesBack: 0, y: env.snap(y + placed.y), headerY: null,
        });
      });
      const last = result.placed.at(-1)!;
      // A shift only lives as long as the box it started in.
      if (last.box !== first.box || !pending || pending.raw.at === "block") {
        if (last.box !== pending?.raw.box) shift = NO_SHIFT;
      }
      region.bottom = Math.max(region.bottom, y + result.y);
      pending = result.brk && { raw: moved(result.brk, y), toNextPage: 0, bottom: y + result.brk.bottom, shift };
    });
    if (region.bottom > region.top) page.regions.push(region);

    const last = results.at(-1)!;
    const wasColumns = columns.count > 1;
    cursor = last.next;
    if (!cursor) break;
    if (last.reason === "section") {
      const bottom = y + (last.placed.at(-1)?.bottom ?? 0);
      const result = afterSection(region.bottom, null, wasColumns, bottom);
      if (result) return result;
      continue;
    }
    return finish(follow({ top: "none" }));
  }
  if (room.carry.length) {
    placeNotes();
    return { page, next: follow({ carry: [...room.carry] }) };
  }
  placeNotes();
  return { page, next: null };

  function placeNotes(): void {
    page.notes = [...room.slices];
    if (!page.notes.length || !env.notesBeneath(page.section) || page.sectionNotes.length) return;
    const last = page.placed.at(-1)?.box;
    const text = Math.max(area.top, ...page.regions.map((item) => item.bottom)) + (pending?.raw.at !== "line" && pending?.raw.at !== "row" ? (last?.after ?? 0) : 0);
    const height = room.height - env.noteSeparator;
    page.notesTop = Math.min(area.bottom - height, text + env.noteSeparator);
  }

  /** The endnotes of the section that ends at `bottom`, and the way into the next one. Null when that one goes on in this page. */
  function afterSection(bottom: number, from: NoteCursor | null, wasColumns = false, lastBottom = bottom): PageResult | null {
    const ids = env.sectionNotes(section);
    let end = bottom;
    if (ids.length) {
      const above = boxes[cursor!.index - 1];
      const after = (above?.mark ? boxes[cursor!.index - 2] : above)?.after ?? 0;
      const result = fillEndnotes(ids, from ?? { index: 0, line: 0 }, env.endnote, {
        top: from ? bottom : bottom + after, limit: area.bottom - room.height, separator: env.noteSeparator, alone: Boolean(from),
      });
      if (result.placed) page.sectionNotes.push(result.placed);
      if (result.next) return finish(follow({ sectionNotes: result.next }));
      end = result.bottom;
    }
    const type = env.sections[section + 1]?.type;
    const flowsOn = type === "continuous" || (type === "nextColumn" && env.geometries[section].columns.count === 1);
    const paper = env.geometries[section + 1];
    section = Math.min(section + 1, env.sections.length - 1);
    if (flowsOn && paper.width === geometry.width && paper.height === geometry.height &&
      !boxes[cursor!.index].breakBefore && area.bottom - end - room.height > 1) {
      // The space after the text belongs to the section that ends, and only its last column counts it.
      const columns = !ids.length && (wasColumns || env.geometries[section].columns.count > 1);
      y = env.snap(columns ? Math.max(end, lastBottom + Math.min(afterOf(boxes, cursor!.index), boxes[cursor!.index].lead)) : end);
      atTop = false;
      top = ids.length ? "full" : columns ? "rest" : "lead";
      natural = !ids.length && !wasColumns && env.geometries[section].left === env.geometries[section - 1].left;
      return null;
    }
    const number = env.sections[section].pageNumbers?.start ?? start.number + 1;
    // The blank page takes the number before it.
    const blank = (type === "evenPage" && number % 2 === 1) || (type === "oddPage" && number % 2 === 0);
    return finish(follow({ section, sectionPage: 1, number, top: "section", blank }));
  }

  function finish(next: PageStart): PageResult {
    placeNotes();
    next.box = boxes[cursor!.index];
    next.text = cursor!.text;
    next.row = cursor!.row;
    next.carry = [...room.carry];
    // Nothing else on this page: what waited for it waits for the next one.
    if (pending) next.pending = { ...pending, toNextPage: pending === start.pending ? pending.toNextPage + pitch : pitch - pending.bottom };
    return { page, next };
  }
}

/** Frame coordinates to page coordinates. */
function moved(raw: RawBreak, by: number): RawBreak {
  return {
    ...raw, bottom: raw.bottom + by,
    cells: raw.cells?.map((cell) => ({ ...cell, bottom: cell.bottom + by, brk: cell.brk && moved(cell.brk, by) })),
  };
}

/** Footnotes found in a later column shorten the earlier ones; the end of a section is balanced. */
function settleColumns(
  first: FillResult[], run: (limit: number) => FillResult[], height: number,
  before: ReturnType<NoteRoom["save"]>, room: NoteRoom, balance: boolean,
): FillResult[] {
  let results = first;
  let limit = height;
  const again = (next: number) => {
    room.restore(before);
    return run(next);
  };
  const bottomOf = (list: FillResult[]) => Math.max(...list.map((result) => result.y));
  /** Levelled, the last column also counts the space after its text. */
  const tail = (list: FillResult[]) => list.at(-1)?.placed.at(-1)?.box.after ?? 0;
  // `limit` only decreases, so this ends.
  for (let pass = 0; pass < 6; pass += 1) {
    const notes = room.height;
    if (!notes || bottomOf(results) + notes <= height + 0.1) break;
    limit = Math.min(limit - 1, height - (bottomOf(results) + notes - height));
    results = again(limit);
  }
  const complete = (list: FillResult[], within = Infinity) =>
    list.at(-1)?.reason === "section" && list.every((r, index) => r.reason !== "column" && r.fit + (index === list.length - 1 && within < Infinity ? tail(list) : 0) <= within + 0.1);
  if (!balance || !complete(results)) return results;
  let low = 0;
  let high = bottomOf(results) + room.height + tail(results);
  for (let pass = 0; pass < 14 && high - low > 1; pass += 1) {
    const middle = (low + high) / 2;
    if (complete(again(middle), middle)) high = middle;
    else low = middle;
  }
  return again(high);
}

function sameCursor(a: Cursor | null, b: Cursor | null): boolean {
  if (!a || !b) return a === b;
  return a.index === b.index && sameInner(a, b);
}
function sameInner(a: Pick<Cursor, "text" | "row">, b: Pick<Cursor, "text" | "row">): boolean {
  if (a.text?.line !== b.text?.line || a.text?.forced !== b.text?.forced || a.text?.at !== b.text?.at) return false;
  if (!a.row || !b.row) return a.row === b.row;
  if (a.row.row !== b.row.row || a.row.cells.size !== b.row.cells.size) return false;
  for (const [cell, cursor] of a.row.cells) {
    if (!b.row.cells.has(cell) || !sameCursor(cursor, b.row.cells.get(cell)!)) return false;
  }
  return true;
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** Whether two pages that start like this have the same content. `number` counts when anything depends on it. */
export function sameStart(a: PageStart, b: PageStart, numbers: boolean): boolean {
  if (a.box !== b.box || a.section !== b.section || a.top !== b.top || Boolean(a.blank) !== Boolean(b.blank)) return false;
  if (a.sectionNotes?.index !== b.sectionNotes?.index || a.sectionNotes?.line !== b.sectionNotes?.line) return false;
  if ((a.sectionPage === 1) !== (b.sectionPage === 1) || (numbers && a.number !== b.number)) return false;
  if (!sameInner(a, b) || a.carry.length !== b.carry.length) return false;
  if (a.carry.some((slice, index) => slice.id !== b.carry[index].id || slice.from !== b.carry[index].from)) return false;
  if (!a.pending || !b.pending) return a.pending === b.pending;
  return near(a.pending.toNextPage, b.pending.toNextPage) && near(a.pending.shift.dy, b.pending.shift.dy);
}

export { headerHeightOf, topSpace };
export type { TableBox };
