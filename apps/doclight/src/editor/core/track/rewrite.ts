/**
 * Tracked changes mode. A transaction about to be applied is compared with the document
 * and replaced by an equivalent one that keeps deleted text, marked, and marks what is
 * new. Commands do not need to know about it, and since the result is a single ordinary
 * transaction, undo needs no special handling.
 */
import { ChangeSet, type Change } from "@tiptap/pm/changeset";
import type { Attrs, Mark, Node as PmNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { TableMap, removeRow } from "@tiptap/pm/tables";
import type { ChangeInfo, ParagraphChange, RunProps } from "@/model/document";
import { clearSelection, crossesField } from "../commands/controls";
import { deleteText } from "../commands/util";
import { PartStep, getParts } from "../parts";
import { withoutFormat } from "./change";
import { FORMAT_MARKS, PARAGRAPH_KEYS, attrsToParagraphProps, charStyleOf, marksToRunProps } from "../props";

export const SKIP_TRACKING = "skipTracking";
/** Merging and splitting cells, and adding and removing columns, which Word does not mark. Unlike the other, the locks still look at it. */
export const MOVES_ONLY = "movesOnly";
/** Meta with the rows a command deletes: merged cells across them change too, so the document alone does not show it. */
export const DELETED_ROWS = "deletedRows";
export interface DeletedRows { tableStart: number; top: number; bottom: number }
export const TRACK_MARKS = ["insertion", "deletion", "formatChange"];
const isTrackMark = (mark: Mark) => TRACK_MARKS.includes(mark.type.name);

/** Direct formatting before a change, enough to restore it. */
export type RunBefore = RunProps & { charStyle?: string };

let lastId = Math.floor(Math.random() * 1_000_000_000) + 1_000_000;
const newId = () => String((lastId += 1));

export function shouldTrack(state: EditorState, tr: Transaction): boolean {
  return tr.steps.some((step) => !(step instanceof PartStep)) &&
    getParts(state).settings.trackChanges &&
    !tr.getMeta(SKIP_TRACKING) && !tr.getMeta(MOVES_ONLY) && !tr.getMeta("history$");
}

class Untrackable extends Error {}

interface Placed {
  fromB: number;
  toB: number;
  /** Position in the output right after it was inserted, and how many steps existed by then. */
  at: number;
  steps: number;
}

type Replaced = Pick<Change, "fromA" | "toA" | "fromB" | "toB">;
/** `at` is where the new text goes. */
type Whole = Replaced & { at: number };

/**
 * What replaces a selection is read from the selection. Comparing the texts would keep the 9 of 900 when 950 is typed over
 * it, and could not follow what is joined between a cell and the text before it, or around a field that is cut.
 */
function replacedSelection(state: EditorState, tr: Transaction): Whole | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  const { $from, $to, from, to } = selection;
  const cleared = clearSelection(state.tr);
  // What comes after deleting can only be something written at the cursor.
  if (!cleared.steps.every((step, index) => JSON.stringify(step) === JSON.stringify(tr.steps[index]))) return null;
  const fromB = cleared.selection.from;
  const toB = tr.selection.head;
  if (toB < fromB || !tr.doc.resolve(toB).sameParent(tr.doc.resolve(fromB)) || tr.doc.content.size - cleared.doc.content.size !== toB - fromB) return null;
  if (!tr.doc.eq(cleared.replace(fromB, fromB, tr.doc.slice(fromB, toB)).doc)) return null;
  const range = { fromA: from, toA: to, fromB, toB };
  if ($from.sameParent($to)) return { ...range, at: to };
  const inField = ({ parent }: ResolvedPos) => parent.type.name === "field";
  const first = !inField($from) ? from : $from.parentOffset ? $from.after() : $from.before();
  const last = !inField($to) ? to : $to.parentOffset === $to.parent.content.size ? $to.after() : $to.before();
  // New text goes after what it replaces, if that is in the same kind of place, and never into a field.
  return { ...range, at: state.doc.resolve(last).depth === tr.selection.$head.depth ? last : first };
}

class Rewriter {
  readonly out: Transaction;
  private readonly changes: readonly Replaced[];
  /** Set when all the edit does is to replace the selection. */
  private readonly whole: Whole | null;
  private readonly placed = new Map<Replaced, Placed>();
  private readonly insertion: ChangeInfo;
  private readonly deletion: ChangeInfo;

  constructor(
    private readonly state: EditorState,
    private readonly tr: Transaction,
    private readonly author: string,
  ) {
    this.out = state.tr;
    const date = new Date().toISOString();
    this.insertion = { id: newId(), author, date };
    this.deletion = { id: newId(), author, date };
    this.whole = replacedSelection(state, tr);
    this.changes = this.whole ? [this.whole] : ChangeSet.create(state.doc).addSteps(tr.doc, tr.mapping.maps, 0).changes;
  }

  run(): Transaction {
    for (const step of this.tr.steps) if (step instanceof PartStep) this.out.step(step);
    const rows = this.tr.getMeta(DELETED_ROWS) as DeletedRows | undefined;
    if (rows) {
      this.deleteRows(rows);
      return this.finish();
    }
    // Right to left, so positions before the change being made stay as they were.
    for (const change of [...this.changes].reverse()) this.replace(change);
    if (!this.whole) this.syncFormatting();
    this.restoreSelection();
    return this.finish();
  }

  private replace(change: Replaced) {
    const { fromA, toA, fromB, toB } = change;
    const steps = this.out.steps.length;
    if (toA > fromA) this.delete(fromA, toA);
    if (toB <= fromB) return;
    // New text goes after what it replaces.
    const slice = this.tr.doc.slice(fromB, toB);
    const at = this.out.mapping.slice(steps).map(this.whole?.at ?? toA);
    const $at = this.out.doc.resolve(at);
    if (slice.openEnd > $at.depth || slice.openStart > $at.depth || this.tr.doc.resolve(toB).depth !== $at.depth) throw new Untrackable();
    const size = this.out.doc.content.size;
    const owner = $at.parent;
    this.out.replace(at, at, slice);
    if (this.out.doc.content.size - size !== toB - fromB) throw new Untrackable();
    this.keepOldFormat(owner, at + toB - fromB);
    this.placed.set(change, { fromB, toB, at, steps: this.out.steps.length });
    this.markInserted(at, at + toB - fromB);
  }

  /** After a split the old paragraph mark is that of the second half, which may have been given another style. */
  private keepOldFormat(before: PmNode, at: number) {
    const $at = this.out.doc.resolve(at);
    const { parent } = $at;
    if (!before.isTextblock || !parent.isTextblock || $at.depth === 0) return;
    const change = parent.attrs.change as ParagraphChange | null;
    if (change?.format || this.isOwn(change?.insertion) || !differs(before.attrs, parent.attrs)) return;
    this.setAttr($at.before(), "change", { ...change, format: { ...this.insertion, id: newId(), before: paragraphBefore(before) } });
  }

  private isOwn = (info: ChangeInfo | Mark["attrs"] | undefined) => info?.author === this.author;

  /** Marks a range of the output as deleted, or deletes it when this author had just inserted it. */
  private delete(from: number, to: number) {
    const { out } = this;
    const { schema } = out.doc.type;
    const removals: { from: number; to: number }[] = [];
    const joins: number[] = [];
    const rows: number[] = [];
    const fields: number[] = [];
    // Removing cells one by one is a column operation, which has no tracked form.
    if (out.doc.resolve(from).parent.type.name === "tableRow") throw new Untrackable();
    const info = this.reuse(from, to, "deletion") ?? schema.marks.deletion.create(this.deletion);
    out.doc.nodesBetween(from, to, (node, pos) => {
      const end = pos + node.nodeSize;
      const covered = pos >= from && end <= to;
      if (node.isInline) {
        if (!node.isLeaf) {
          fields.push(pos);
          return true;
        }
        const range = { from: Math.max(pos, from), to: Math.min(end, to) };
        if (this.isOwn(schema.marks.insertion.isInSet(node.marks)?.attrs)) removals.push(range);
        else if (!schema.marks.deletion.isInSet(node.marks)) out.addMark(range.from, range.to, info);
        return false;
      }
      if (node.isTextblock) {
        if (end > from && end <= to) {
          const change = node.attrs.change as ParagraphChange | null;
          if (this.isOwn(change?.insertion)) joins.push(pos);
          else if (!change?.deletion) this.setAttr(pos, "change", { ...change, deletion: this.deletion });
        }
        return true;
      }
      if (node.type.name === "tableRow" && covered) {
        if (this.isOwn(node.attrs.change?.insertion)) {
          rows.push(pos);
          return false;
        }
        this.setAttr(pos, "change", { ...node.attrs.change, deletion: this.deletion });
        return true;
      }
      if (node.isAtom) throw new Untrackable();
      return true;
    });
    const steps = out.steps.length;
    const map = (pos: number, assoc: number) => out.mapping.slice(steps).map(pos, assoc);
    for (const range of removals.reverse()) deleteText(out, map(range.from, 1), map(range.to, -1));
    for (const pos of joins.reverse()) this.joinNext(map(pos, 1));
    for (const pos of rows.reverse()) this.removeOwnRow(map(pos, 1));
    // A field without any text left goes too, code and all. Word mixes both up otherwise.
    for (const field of fields) {
      const { pos, deletedAfter } = out.mapping.slice(steps).mapResult(field, 1);
      const node = deletedAfter ? null : out.doc.nodeAt(pos);
      if (node?.isInline && !node.isLeaf && node.children.every((child) => schema.marks.deletion.isInSet(child.marks))) out.addNodeMark(pos, info);
    }
  }

  /** Marks the rows as deleted. Those this author had just inserted go away. */
  private deleteRows({ tableStart, top, bottom }: DeletedRows) {
    const { out } = this;
    for (let index = bottom - 1; index >= top; index -= 1) {
      const table = out.doc.resolve(tableStart).parent;
      let pos = tableStart;
      for (let row = 0; row < index; row += 1) pos += table.child(row).nodeSize;
      const row = table.child(index);
      if (this.isOwn(row.attrs.change?.insertion)) this.removeOwnRow(pos);
      else this.delete(pos, pos + row.nodeSize);
    }
    out.setSelection(TextSelection.near(out.doc.resolve(out.mapping.map(this.state.selection.from))));
  }

  private removeOwnRow(pos: number) {
    const { out } = this;
    const $row = out.doc.resolve(pos);
    const table = $row.parent;
    if (table.childCount > 1) removeRow(out, { map: TableMap.get(table), table, tableStart: $row.start(), top: 0, bottom: 0, left: 0, right: 0 }, $row.index());
    else if ($row.node($row.depth - 1).childCount > 1) out.delete($row.before(), $row.after());
    else throw new Untrackable();
  }

  private rowCovered(cellPos: number, from: number, to: number): boolean {
    const $cell = this.out.doc.resolve(cellPos);
    return $cell.before() >= from && $cell.after() <= to;
  }

  private joinNext(pos: number) {
    const node = this.out.doc.nodeAt(pos)!;
    const end = pos + node.nodeSize;
    const next = this.out.doc.resolve(end).nodeAfter;
    if (!next?.isTextblock) return;
    if (node.content.size === 0) {
      this.out.delete(pos, end);
      return;
    }
    this.out.join(end);
    let change = next.attrs.change as ParagraphChange | null;
    // Back to what it was before the split, so there is no change of format any more.
    if (change?.format && JSON.stringify(change.format.before) === JSON.stringify(paragraphBefore(node))) change = withoutFormat(change);
    else if (!change?.format && !this.isOwn(change?.insertion) && differs(node.attrs, next.attrs)) {
      change = { ...change, format: { ...this.insertion, id: newId(), before: paragraphBefore(next) } };
    }
    this.out.setNodeMarkup(pos, undefined, { ...node.attrs, sectionId: next.attrs.sectionId, change });
  }

  private setAttr(pos: number, name: string, value: unknown) {
    const node = this.out.doc.nodeAt(pos)!;
    this.out.setNodeMarkup(pos, undefined, { ...node.attrs, [name]: value }, node.marks);
  }

  /** The author's own mark next to the range, so consecutive typing is one change. */
  private reuse(from: number, to: number, name: "insertion" | "deletion"): Mark | null {
    const type = this.out.doc.type.schema.marks[name];
    for (const node of [this.out.doc.resolve(from).nodeBefore, this.out.doc.resolve(to).nodeAfter]) {
      const mark = node && type.isInSet(node.marks);
      if (mark && this.isOwn(mark.attrs) && !mark.attrs.raw) return mark;
    }
    return null;
  }

  private markInserted(from: number, to: number) {
    const { out } = this;
    const { schema } = out.doc.type;
    const mark = this.reuse(from, to, "insertion") ?? schema.marks.insertion.create(this.insertion);
    for (const name of TRACK_MARKS) out.removeMark(from, to, schema.marks[name]);
    out.addMark(from, to, mark);
    const nodes: { pos: number; change: object | null }[] = [];
    out.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isInline) {
        if (!node.isLeaf && pos >= from) {
          for (const old of node.marks.filter(isTrackMark)) out.removeNodeMark(pos, old);
          out.addNodeMark(pos, mark);
        }
        return !node.isLeaf;
      }
      const end = pos + node.nodeSize;
      if (node.isTextblock) {
        // The first half of a paragraph split in two keeps its pending format change.
        const format = (node.attrs.change as ParagraphChange | null)?.format;
        if (end > from && end <= to) nodes.push({ pos, change: { ...(format && { format }), insertion: this.insertion } });
      } else if (node.type.name === "tableRow" && pos >= from && end <= to) {
        nodes.push({ pos, change: { insertion: this.insertion } });
      } else if (node.type.name === "tableCell" && pos >= from && end <= to && !(this.rowCovered(pos, from, to))) {
        // A column cannot be a tracked change in Word either.
        throw new Untrackable();
      }
      return true;
    });
    for (const { pos, change } of nodes) this.setAttr(pos, "change", change);
  }

  /** Position in the output of a position in the document the command produced. */
  private toOut(posB: number, assoc: number): number {
    let offset = 0;
    for (const change of this.changes) {
      if (posB < change.fromB || (posB === change.fromB && assoc < 0 && change.toB > change.fromB)) break;
      const inside = posB < change.toB || (posB === change.toB && (assoc < 0 || change.toB === change.fromB));
      if (inside) {
        const placed = this.placed.get(change);
        if (!placed) return this.out.mapping.map(this.deletionCaret(change));
        return this.out.mapping.slice(placed.steps).map(placed.at + posB - change.fromB, assoc);
      }
      offset = change.toA - change.toB;
    }
    return this.out.mapping.map(posB + offset, assoc);
  }

  /** Backspace leaves the cursor before the deleted text and Delete after it, so pressing again goes on. */
  private deletionCaret({ fromA, toA }: Replaced): number {
    const { selection } = this.state;
    return selection.empty && selection.from <= fromA ? toA : fromA;
  }

  /** Formatting the command changed on text and nodes that were already there. */
  private syncFormatting() {
    const { tr, out } = this;
    let from = Infinity;
    let to = -Infinity;
    tr.steps.forEach((step, index) => {
      const later = tr.mapping.slice(index + 1);
      const { from: start, to: end } = step as unknown as { from?: number; to?: number; pos?: number };
      const pos = (step as unknown as { pos?: number }).pos;
      tr.mapping.maps[index].forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        from = Math.min(from, later.map(newStart, -1));
        to = Math.max(to, later.map(newEnd, 1));
      });
      if (tr.mapping.maps[index].toString() === "[]" || (start === undefined && pos !== undefined)) {
        from = Math.min(from, later.map(start ?? pos ?? Infinity, -1));
        to = Math.max(to, later.map(end ?? (pos ?? 0) + 1, 1));
      }
    });
    if (from > to) return;
    const isNew = (pos: number) => this.changes.some((change) => pos >= change.fromB && pos < change.toB);
    const joined = (pos: number, end: number) => this.changes.some((change) =>
      change.toA > change.fromA && change.fromB > pos && change.toB < end && this.crossesParagraph(change));

    const nodes: { pos: number; node: PmNode }[] = [];
    const leaves: { from: number; to: number; marks: readonly Mark[] }[] = [];
    tr.doc.nodesBetween(Math.max(0, from), Math.min(tr.doc.content.size, to), (node, pos) => {
      if (isNew(pos) && !node.isText) return !node.isLeaf;
      if (!node.isText) nodes.push({ pos, node });
      if (node.isLeaf && node.isInline) {
        const pieces = this.unchangedPieces(Math.max(pos, from), Math.min(pos + node.nodeSize, to));
        for (const piece of pieces) leaves.push({ ...piece, marks: node.marks });
      }
      return true;
    });
    for (const { pos, node } of nodes) {
      if (node.isTextblock && joined(pos, pos + node.nodeSize)) continue;
      const at = this.toOut(pos, 1);
      const current = out.doc.nodeAt(at);
      if (current?.type !== node.type || current.hasMarkup(node.type, node.attrs, current.marks)) continue;
      this.syncAttrs(at, current, node);
    }
    for (const leaf of leaves) this.syncMarks(this.toOut(leaf.from, 1), this.toOut(leaf.to, -1), leaf.marks);
  }

  private crossesParagraph({ fromA, toA }: Replaced): boolean {
    return !this.state.doc.resolve(fromA).sameParent(this.state.doc.resolve(toA));
  }

  private unchangedPieces(from: number, to: number): { from: number; to: number }[] {
    const pieces: { from: number; to: number }[] = [];
    let start = from;
    for (const { fromB, toB } of this.changes) {
      if (toB <= start || fromB >= to) {
        if (fromB > start && fromB < to) {
          pieces.push({ from: start, to: fromB });
          start = fromB;
        }
        continue;
      }
      if (fromB > start) pieces.push({ from: start, to: fromB });
      start = Math.max(start, toB);
    }
    if (start < to) pieces.push({ from: start, to });
    return pieces;
  }

  private syncAttrs(at: number, current: PmNode, target: PmNode) {
    const change = current.attrs.change as ParagraphChange | null | undefined;
    let attrs = "change" in current.attrs ? { ...target.attrs, change } : { ...target.attrs };
    if (current.isTextblock) {
      // A section ends with its paragraph mark, so only a new mark can take or give one.
      if (!this.isOwn(change?.insertion)) attrs = { ...attrs, sectionId: current.attrs.sectionId };
      if (differs(current.attrs, target.attrs) && !change?.format && !this.isOwn(change?.insertion)) {
        attrs = { ...attrs, change: { ...change, format: { ...this.insertion, id: newId(), before: paragraphBefore(current) } } };
      }
    }
    this.out.setNodeMarkup(at, undefined, attrs, current.marks);
  }

  private syncMarks(from: number, to: number, target: readonly Mark[]) {
    const { out } = this;
    const { schema } = out.doc.type;
    const spans: { from: number; to: number; marks: readonly Mark[] }[] = [];
    out.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isInline && node.isLeaf) spans.push({ from: Math.max(pos, from), to: Math.min(pos + node.nodeSize, to), marks: node.marks });
    });
    for (const span of spans) {
      const removed = span.marks.filter((mark) => !isTrackMark(mark) && !mark.isInSet(target));
      const added = target.filter((mark) => !isTrackMark(mark) && !mark.isInSet(span.marks));
      if (!removed.length && !added.length) continue;
      for (const mark of removed) out.removeMark(span.from, span.to, mark);
      for (const mark of added) out.addMark(span.from, span.to, mark);
      const isFormat = [...removed, ...added].some((mark) => FORMAT_MARKS.includes(mark.type.name));
      if (!isFormat || this.isOwn(schema.marks.insertion.isInSet(span.marks)?.attrs)) continue;
      const previous = schema.marks.formatChange.isInSet(span.marks);
      const after = runBefore(target);
      if (previous) {
        if (sameRun(previous.attrs.before, after)) out.removeMark(span.from, span.to, previous);
        continue;
      }
      out.addMark(span.from, span.to, schema.marks.formatChange.create({ ...this.insertion, before: runBefore(span.marks) }));
    }
  }

  private restoreSelection() {
    const { selection, doc } = this.tr;
    const { out } = this;
    if (selection instanceof TextSelection) {
      const anchor = this.toOut(selection.anchor, -1);
      const head = this.toOut(selection.head, -1);
      out.setSelection(TextSelection.between(out.doc.resolve(anchor), out.doc.resolve(head)));
    } else if (selection instanceof NodeSelection) {
      const at = this.toOut(selection.from, 1);
      if (out.doc.nodeAt(at)?.type === selection.node.type) out.setSelection(NodeSelection.create(out.doc, at));
    } else if (out.doc.content.size === doc.content.size) {
      out.setSelection(selection.getBookmark().resolve(out.doc));
    }
  }

  private finish(): Transaction {
    const { tr, out } = this;
    const { meta } = tr as unknown as { meta: Record<string, unknown> };
    for (const [key, value] of Object.entries(meta)) out.setMeta(key, value);
    out.setTime(tr.time);
    if (tr.storedMarksSet) out.setStoredMarks(tr.storedMarks?.filter((mark) => !isTrackMark(mark)) ?? null);
    if (tr.scrolledIntoView) out.scrollIntoView();
    return out;
  }
}

const PARAGRAPH_ATTRS = ["styleId", ...PARAGRAPH_KEYS];
const differs = (a: Attrs, b: Attrs) => PARAGRAPH_ATTRS.some((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
const paragraphBefore = ({ attrs }: PmNode) => ({ ...attrsToParagraphProps(attrs), ...(attrs.styleId && { styleId: attrs.styleId as string }) });

export function runBefore(marks: readonly Mark[]): RunBefore {
  const charStyle = charStyleOf(marks);
  return { ...marksToRunProps(marks), ...(charStyle && { charStyle }) };
}
const sameRun = (a: RunBefore | null, b: RunBefore) => {
  const sorted = (run: RunBefore | null) => JSON.stringify(Object.entries(run ?? {}).sort(([x], [y]) => x.localeCompare(y)));
  return sorted(a) === sorted(b);
};

/**
 * The tracked equivalent of a transaction. Table operations that Word cannot track either
 * (columns, merged cells) are applied as they are.
 */
export function trackTransaction(state: EditorState, tr: Transaction, author: string): Transaction {
  // The browser's own way to delete across the edge of a field moves text into it.
  if (tr.steps.length === 1 && crossesField(state) && tr.doc.eq(state.tr.deleteSelection().doc)) {
    const { meta } = tr as unknown as { meta: Record<string, unknown> };
    tr = Object.entries(meta).reduce((next, [key, value]) => next.setMeta(key, value), clearSelection(state.tr));
  }
  try {
    return new Rewriter(state, tr, author).run();
  } catch (error) {
    if (error instanceof Untrackable || error instanceof RangeError || (error as Error)?.name === "ReplaceError") return tr;
    throw error;
  }
}
