/** Locks of content controls (`w:lock`): what cannot be edited, what cannot be deleted, or both. */
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Command, Transaction } from "@tiptap/pm/state";
import { SKIP_TRACKING } from "../track/rewrite";
import type { ControlLock } from "@/model/document";
import type { TableControl } from "../schema/shapes";
import { isControl, markersIn } from "./controls";

/** Meta for a change the user did not ask for on that text, such as the marks of a table of contents. */
export const SKIP_LOCKS = "skipLocks";
/** Meta for a change that goes against a lock in a way the document alone does not show. */
export const BREAKS_LOCK = "breaksLock";

interface Lock { content: boolean; whole: boolean }
interface LockedControl extends Lock {
  /** What tells it from another one: its XML, or its place in a table. */
  xml: string;
  /** Around the control, and around what it holds. */
  start: number;
  end: number;
  from: number;
  to: number;
}

const locks = new Map<string, Lock | null>();
export function lockOf(xml: string): Lock | null {
  let lock = locks.get(xml);
  if (lock === undefined) {
    lock = lockNamed(/<w:lock\b[^>]*\bw:val=["'](\w+)["']/.exec(xml)?.[1]);
    locks.set(xml, lock);
  }
  return lock;
}
function lockNamed(kind: string | null | undefined): Lock | null {
  const lock = { content: kind === "contentLocked" || kind === "sdtContentLocked", whole: kind === "sdtLocked" || kind === "sdtContentLocked" };
  return lock.content || lock.whole ? lock : null;
}

/** A row or cell comes with its lock worked out, from all the controls around it. */
export const lockOfCell = (node: PmNode): Lock | null => lockNamed(node.attrs.lock as string | null);

/** The controls and lock of a row or cell inserted between two, which is inside the ones around both. */
export function sharedControls(a: PmNode | null | undefined, b: PmNode | null | undefined): { lock: ControlLock | null; controls: TableControl[] | null; breaks: boolean } {
  if (!a || !b) return { lock: null, controls: null, breaks: false };
  const [left, right] = [a, b].map((node) => node.attrs.controls as TableControl[] | null);
  // Without the controls, two locks side by side are taken as one: better to refuse than to open it.
  if (!left || !right) return { lock: null, controls: null, breaks: Boolean(lockOfCell(a)?.content && lockOfCell(b)?.content) };
  let count = 0;
  while (count < left.length && left[count].id === right[count]?.id) count += 1;
  const shared = left.slice(0, count);
  const found = shared.map(({ xml }) => lockOf(xml));
  const [content, whole] = [found.some((lock) => lock?.content), found.some((lock) => lock?.whole)];
  return {
    lock: content && whole ? "sdtContentLocked" : content ? "contentLocked" : whole ? "sdtLocked" : null,
    controls: count ? shared : null, breaks: content,
  };
}

/** For table commands: not available when a lock refuses them. When run all the same, the editor refuses the change and says so. */
export const unlessLocked = (command: Command): Command => (state, dispatch, view) => {
  const { $from } = state.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.name !== "table") depth -= 1;
  const table = depth > 0 ? $from.node(depth) : null;
  if (dispatch || !table || !lockedIn(table).length) return command(state, dispatch, view);
  let isFree = true;
  return command(state, (tr) => { isFree = respectsLocks(tr); }, view) && isFree;
};

/** Locked controls of each block, from its start. Typing only looks again at the block that changed. */
const cache = new WeakMap<PmNode, LockedControl[]>();
function lockedIn(block: PmNode): LockedControl[] {
  let found = cache.get(block);
  if (!found) {
    found = [];
    if (block.isTextblock) {
      for (const { start, end } of markersIn(block, 0).pairs) {
        const xml = String(start.node.attrs.xml);
        const lock = isControl(start.node) ? lockOf(xml) : null;
        if (lock) found.push({ ...lock, xml, start: start.pos, end: end.pos + 1, from: start.pos + 1, to: end.pos });
      }
    } else if (!block.isLeaf) {
      const xml = block.type.name === "sdtBlock" ? String(block.attrs.rawSdtPr ?? "") : "";
      const lock = lockOf(xml);
      if (lock) found.push({ ...lock, xml, start: 0, end: block.nodeSize, from: 1, to: block.nodeSize - 1 });
      const own = block.type.name === "tableRow" || block.type.name === "tableCell" ? lockOfCell(block) : null;
      if (own) found.push({ ...own, xml: block.type.name, start: 0, end: block.nodeSize, from: 1, to: block.nodeSize - 1 });
      block.forEach((child, offset) => found!.push(...lockedIn(child).map((control) => moved(control, offset + 1))));
    }
    cache.set(block, found);
  }
  return found;
}
const moved = (control: LockedControl, by: number): LockedControl =>
  ({ ...control, start: control.start + by, end: control.end + by, from: control.from + by, to: control.to + by });

function lockedBetween(doc: PmNode, first: number, last: number): LockedControl[] {
  const found: LockedControl[] = [];
  doc.forEach((block, pos, index) => {
    if (index >= first && index < last) for (const control of lockedIn(block)) found.push(moved(control, pos));
  });
  return found;
}

/**
 * Tells whether replacing a range would touch something locked. For commands that change many places
 * and skip those. A control marked as deleted no longer counts, so its deletion can be accepted.
 */
export function lockTest(doc: PmNode): (from: number, to: number) => boolean {
  const controls = lockedBetween(doc, 0, doc.childCount).filter((control) => !isMarkedDeleted(doc, control.start));
  return (from, to) => controls.some((control) =>
    (control.content && (from === to ? from >= control.from && to <= control.to : from < control.to && to > control.from && !(from <= control.start && to >= control.end))) ||
    (control.whole && from <= control.start && to >= control.end));
}

function isMarkedDeleted(doc: PmNode, pos: number): boolean {
  const node = doc.nodeAt(pos);
  const row = node?.type.name === "tableRow" ? node : node?.type.name === "tableCell" ? doc.resolve(pos).parent : null;
  return Boolean(row ? row.attrs.change?.deletion : node?.marks.some((mark) => mark.type.name === "deletion"));
}

/** Changing the attributes of a row or cell replaces its edges, so only a step that takes all of it deletes it. */
function isDeletedWhole(tr: Transaction, { start, end }: LockedControl): boolean {
  let [from, to] = [start, end];
  for (const map of tr.mapping.maps) {
    let isCovered = false;
    map.forEach((oldStart, oldEnd) => {
      if (oldStart <= from && oldEnd >= to) isCovered = true;
    });
    if (isCovered) return true;
    from = map.map(from, map.mapResult(from, 1).deletedAfter ? -1 : 1);
    to = map.map(to, map.mapResult(to, -1).deletedBefore ? 1 : -1);
  }
  return false;
}

/** Sizes and spans follow the rest of the table, so they can change in a locked one. */
const isSameCell = (a: PmNode, b: PmNode) => a.content.eq(b.content) &&
  ["borders", "shading", "margins", "vAlign"].every((name) => JSON.stringify(a.attrs[name]) === JSON.stringify(b.attrs[name]));

function hasSameContent(old: PmNode, a: LockedControl, now: PmNode, b: LockedControl): boolean {
  if (!a.xml.startsWith("table")) return now.slice(b.from, b.to).content.eq(old.slice(a.from, a.to).content);
  const [before, after] = [old.nodeAt(a.start)!, now.nodeAt(b.start)!];
  if (before.type.name === "tableCell") return isSameCell(before, after);
  return before.childCount === after.childCount &&
    ["height", "header", "cantSplit"].every((name) => JSON.stringify(before.attrs[name]) === JSON.stringify(after.attrs[name])) &&
    Array.from({ length: before.childCount }, (_, index) => isSameCell(before.child(index), after.child(index))).every(Boolean);
}

/**
 * Whether a change respects the locks. As in Word, one that does not is refused whole. It compares
 * the controls before and after, so moving one or rebuilding the table around it is allowed.
 */
export function respectsLocks(tr: Transaction): boolean {
  if (!tr.docChanged || tr.getMeta(SKIP_LOCKS) || tr.getMeta(SKIP_TRACKING) || isHistoryTransaction(tr)) return true;
  // Tiptap marks this way the loading of another document.
  if (tr.getMeta("preventUpdate") !== undefined) return true;
  if (tr.getMeta(BREAKS_LOCK)) return false;
  const { before, doc } = tr;
  const count = Math.min(before.childCount, doc.childCount);
  let first = 0;
  while (first < count && before.child(first) === doc.child(first)) first += 1;
  let same = 0;
  while (same < count - first && before.child(before.childCount - 1 - same) === doc.child(doc.childCount - 1 - same)) same += 1;
  const old = lockedBetween(before, first, before.childCount - same);
  if (!old.length) return true;
  const now = lockedBetween(doc, first, doc.childCount - same);
  const isGone = (pos: number, control: LockedControl) =>
    !isMarkedDeleted(before, control.start) && isMarkedDeleted(doc, pos);
  const take = (control: LockedControl) => now.splice(now.indexOf(control), 1);
  // Those still in their place first, so that one like them cannot stand for one that was deleted.
  const missing = old.filter((control) => {
    const { pos, deletedAfter } = tr.mapping.mapResult(control.start, 1);
    const same = deletedAfter ? undefined : now.find((candidate) => candidate.start === pos && candidate.xml === control.xml);
    if (!same || isGone(pos, control) || (control.content && !hasSameContent(before, control, doc, same))) return true;
    take(same);
    return false;
  });
  for (const control of missing) {
    const candidates = now.filter((candidate) => candidate.xml === control.xml && !isGone(candidate.start, control));
    const match = candidates.find((candidate) => !control.content || hasSameContent(before, control, doc, candidate));
    if (match) {
      take(match);
      continue;
    }
    let survives: boolean;
    if (control.xml.startsWith("table")) {
      survives = !isDeletedWhole(tr, control) && !isGone(tr.mapping.map(control.start, 1), control);
    } else {
      const start = tr.mapping.mapResult(control.start, 1);
      const end = tr.mapping.mapResult(control.end, -1);
      survives = candidates.length > 0 || (!start.deletedAfter && !isGone(start.pos, control)) || (!end.deletedBefore && !isGone(end.pos - 1, control));
    }
    if (survives ? control.content : control.whole) return false;
  }
  return true;
}
