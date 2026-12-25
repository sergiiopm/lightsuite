/** Locks of content controls (`w:lock`): what cannot be edited, what cannot be deleted, or both. */
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { SKIP_TRACKING } from "../track/rewrite";
import { isControl, markersIn } from "./controls";

/** Meta for a change the user did not ask for on that text, such as the marks of a table of contents. */
export const SKIP_LOCKS = "skipLocks";

interface Lock { content: boolean; whole: boolean }
interface LockedControl extends Lock {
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
    const kind = /<w:lock\b[^>]*\bw:val=["'](\w+)["']/.exec(xml)?.[1] ?? "";
    lock = { content: kind === "contentLocked" || kind === "sdtContentLocked", whole: kind === "sdtLocked" || kind === "sdtContentLocked" };
    if (!lock.content && !lock.whole) lock = null;
    locks.set(xml, lock);
  }
  return lock;
}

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

const isMarkedDeleted = (doc: PmNode, pos: number) => Boolean(doc.nodeAt(pos)?.marks.some((mark) => mark.type.name === "deletion"));

/**
 * Whether a change respects the locks. As in Word, one that does not is refused whole. It compares
 * the controls before and after, so moving one or rebuilding the table around it is allowed.
 */
export function respectsLocks(tr: Transaction): boolean {
  if (!tr.docChanged || tr.getMeta(SKIP_LOCKS) || tr.getMeta(SKIP_TRACKING) || isHistoryTransaction(tr)) return true;
  // Tiptap marks this way the loading of another document.
  if (tr.getMeta("preventUpdate") !== undefined) return true;
  const { before, doc } = tr;
  const count = Math.min(before.childCount, doc.childCount);
  let first = 0;
  while (first < count && before.child(first) === doc.child(first)) first += 1;
  let same = 0;
  while (same < count - first && before.child(before.childCount - 1 - same) === doc.child(doc.childCount - 1 - same)) same += 1;
  const old = lockedBetween(before, first, before.childCount - same);
  if (!old.length) return true;
  const now = lockedBetween(doc, first, doc.childCount - same);
  for (const control of old) {
    const content = before.slice(control.from, control.to).content;
    const wasDeleted = isMarkedDeleted(before, control.start);
    const isDeleted = (pos: number) => !wasDeleted && isMarkedDeleted(doc, pos);
    const candidates = now.filter((candidate) => candidate.xml === control.xml && !isDeleted(candidate.start));
    const match = candidates.find((candidate) => !control.content || doc.slice(candidate.from, candidate.to).content.eq(content));
    if (match) {
      now.splice(now.indexOf(match), 1);
      continue;
    }
    const start = tr.mapping.mapResult(control.start, 1);
    const end = tr.mapping.mapResult(control.end, -1);
    const survives = candidates.length > 0 || (!start.deletedAfter && !isDeleted(start.pos)) || (!end.deletedBefore && !isDeleted(end.pos - 1));
    if (survives ? control.content : control.whole) return false;
  }
  return true;
}
