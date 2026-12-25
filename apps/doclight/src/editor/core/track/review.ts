/** Listing, accepting and rejecting tracked changes. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { ChangeInfo, ParagraphChange, RowChange } from "@/model/document";
import { lockTest } from "../commands/locks";
import { getParts, partsKey, setAt } from "../parts";
import { FORMAT_MARKS, PARAGRAPH_KEYS, runPropsToMarks } from "../props";
import { SKIP_TRACKING, TRACK_MARKS, type RunBefore } from "./rewrite";

export type ChangeKind = "insertion" | "deletion" | "format";

export interface TrackedChange {
  id: string;
  kind: ChangeKind;
  /** What changed: text, a paragraph mark or its format, a table row. */
  target: "text" | "paragraph" | "row";
  from: number;
  to: number;
  author: string;
  date: string | null;
  text: string;
}

const kindOf = (markName: string): ChangeKind => (markName === "formatChange" ? "format" : (markName as ChangeKind));

function visit(doc: PmNode, from: number, to: number, add: (change: TrackedChange, node: PmNode) => void) {
  const push = (info: ChangeInfo, kind: ChangeKind, target: TrackedChange["target"], start: number, end: number, text: string, node: PmNode) =>
    add({ id: String(info.id), kind, target, from: start, to: end, author: info.author ?? "", date: info.date ?? null, text }, node);
  doc.nodesBetween(from, to, (node, pos) => {
    const end = pos + node.nodeSize;
    if (node.isInline && node.isLeaf) {
      for (const mark of node.marks) {
        if (TRACK_MARKS.includes(mark.type.name)) {
          push(mark.attrs as ChangeInfo, kindOf(mark.type.name), "text", pos, end, node.text ?? node.type.spec.leafText?.(node) ?? "", node);
        }
      }
    } else if (node.attrs.change) {
      const change = node.attrs.change as ParagraphChange & RowChange;
      const target = node.isTextblock ? "paragraph" : "row";
      const start = node.isTextblock ? end - 1 : pos;
      if (change.insertion) push(change.insertion, "insertion", target, start, end, "", node);
      if (change.deletion) push(change.deletion, "deletion", target, start, end, "", node);
      if (change.format) push(change.format, "format", target, pos, end, "", node);
    }
  });
}

/** Changes in order. Neighbouring pieces with the same id are one change. */
export function getChanges(state: Pick<EditorState, "doc">): TrackedChange[] {
  const changes: TrackedChange[] = [];
  const open = new Map<string, TrackedChange>();
  visit(state.doc, 0, state.doc.content.size, (change) => {
    const key = `${change.kind}/${change.id}`;
    const last = open.get(key);
    // Paragraph boundaries are two tokens wide.
    if (last && change.from - last.to <= 2 && change.from >= last.from) {
      last.to = Math.max(last.to, change.to);
      last.text += change.text;
      if (change.target !== "text" && last.target === "text") return;
    } else {
      open.set(key, change);
      changes.push(change);
    }
  });
  return changes.sort((a, b) => a.from - b.from);
}

type Matcher = (change: TrackedChange) => boolean;

function restoreRun(tr: Transaction, from: number, to: number, before: RunBefore | null) {
  const { schema } = tr.doc.type;
  for (const name of FORMAT_MARKS) if (name !== "rawRPr") tr.removeMark(from, to, schema.marks[name]);
  const { charStyle, ...run } = before ?? {};
  for (const mark of runPropsToMarks(schema, run)) tr.addMark(from, to, mark);
  if (charStyle) tr.addMark(from, to, schema.marks.charStyle.create({ styleId: charStyle }));
}

function without(change: ParagraphChange & RowChange, ...keys: ("insertion" | "deletion" | "format")[]) {
  const next = { ...change };
  for (const key of keys) delete next[key];
  return Object.keys(next).length ? next : null;
}

/** Removes the mark of the paragraph at `pos`, joining it with the next one. */
function removeParagraphMark(tr: Transaction, pos: number, keepLast: boolean) {
  const node = tr.doc.nodeAt(pos);
  if (!node) return;
  const end = pos + node.nodeSize;
  const $end = tr.doc.resolve(end);
  const next = $end.nodeAfter;
  if (node.content.size === 0 && $end.parent.childCount > 1 && (next || $end.nodeBefore === node)) {
    tr.delete(pos, end);
  } else if (next?.isTextblock) {
    tr.join(end);
    const attrs = keepLast || node.content.size === 0 ? next.attrs : { ...node.attrs, sectionId: next.attrs.sectionId, change: next.attrs.change };
    tr.setNodeMarkup(pos, undefined, attrs);
  }
}

function removeRow(tr: Transaction, pos: number) {
  const $row = tr.doc.resolve(pos);
  const row = $row.nodeAfter!;
  if ($row.parent.childCount > 1) {
    tr.delete(pos, pos + row.nodeSize);
    return;
  }
  const from = $row.before();
  const $table = tr.doc.resolve(from);
  if ($table.parent.childCount > 1) tr.delete(from, $row.after());
  else tr.replaceWith(from, $row.after(), tr.doc.type.schema.nodes.paragraph.create());
}

export function resolveChanges(accept: boolean, matches: Matcher, range?: { from: number; to: number }): Command {
  return (state, dispatch) => {
    const { schema } = state;
    const work: { change: TrackedChange; node: PmNode }[] = [];
    const isLocked = lockTest(state.doc);
    visit(state.doc, range?.from ?? 0, range?.to ?? state.doc.content.size, (change, node) => {
      if (matches(change) && !isLocked(change.from, change.to)) work.push({ change, node });
    });
    if (!work.length) return false;
    if (!dispatch) return true;
    const { tr } = state;
    // From the end, so positions still to be handled do not move; removals last at each place.
    const rank = ({ change }: { change: TrackedChange }) => {
      const removes = change.kind !== "format" && (change.kind === "deletion") === accept;
      return (change.target === "text" ? 0 : change.target === "paragraph" ? 1 : 2) + (removes ? 3 : 0);
    };
    const start = ({ change, node }: { change: TrackedChange; node: PmNode }) =>
      (change.target === "paragraph" && change.kind !== "format" ? change.to - node.nodeSize : change.from);
    work.sort((a, b) => start(b) - start(a) || rank(a) - rank(b));
    const deletedLeaves = new Set<number>();
    for (const item of work) {
      const { change, node } = item;
      const removes = change.kind !== "format" && (change.kind === "deletion") === accept;
      if (change.target === "text") {
        if (deletedLeaves.has(change.from)) continue;
        const from = tr.mapping.map(change.from, 1);
        const to = tr.mapping.map(change.to, -1);
        if (removes) {
          deletedLeaves.add(change.from);
          tr.delete(from, to);
        } else {
          const name = change.kind === "format" ? "formatChange" : change.kind;
          const mark = node.marks.find((candidate) => candidate.type.name === name)!;
          tr.removeMark(from, to, schema.marks[name]);
          if (change.kind === "format" && !accept) restoreRun(tr, from, to, mark.attrs.before);
        }
        continue;
      }
      const pos = tr.mapping.map(start(item), 1);
      const current = tr.doc.nodeAt(pos);
      if (!current || current.type !== node.type) continue;
      if (removes) {
        if (change.target === "row") removeRow(tr, pos);
        else removeParagraphMark(tr, pos, !accept);
        continue;
      }
      let attrs = { ...current.attrs, change: without(current.attrs.change ?? {}, change.kind) };
      if (change.kind === "format" && !accept) {
        const before = (node.attrs.change as ParagraphChange).format?.before ?? {};
        attrs = { ...attrs, styleId: null, ...Object.fromEntries(PARAGRAPH_KEYS.map((key) => [key, null])), ...before };
      }
      tr.setNodeMarkup(pos, undefined, attrs);
    }
    dispatch(tr.setMeta(SKIP_TRACKING, true).scrollIntoView());
    return true;
  };
}

export const acceptAllChanges: Command = resolveChanges(true, () => true);
export const rejectAllChanges: Command = resolveChanges(false, () => true);
export const acceptChange = (id: string): Command => resolveChanges(true, (change) => change.id === id);
export const rejectChange = (id: string): Command => resolveChanges(false, (change) => change.id === id);

/** The change at the cursor, or every change the selection touches. */
const atSelection = (accept: boolean): Command => (state, dispatch, view) => {
  const { from, to } = state.selection;
  const ids = new Set(getChanges(state).filter((change) => change.from <= to && change.to >= from).map((change) => `${change.kind}/${change.id}`));
  return ids.size > 0 && resolveChanges(accept, (change) => ids.has(`${change.kind}/${change.id}`))(state, dispatch, view);
};
export const acceptAtSelection = atSelection(true);
export const rejectAtSelection = atSelection(false);

export function goToChange(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const changes = getChanges(state);
    if (!changes.length) return false;
    const { from, to } = state.selection;
    const target = direction > 0
      ? (changes.find((change) => change.from > from || (change.from === from && change.to > to)) ?? changes[0])
      : ([...changes].reverse().find((change) => change.from < from) ?? changes[changes.length - 1]);
    const { doc } = state;
    dispatch?.(state.tr.setSelection(TextSelection.between(doc.resolve(target.from), doc.resolve(target.to))).scrollIntoView());
    return true;
  };
}

/** Not an undo step: switching the mode is a setting, not an edit. */
export const setTrackChanges = (on: boolean): Command => (state, dispatch) => {
  dispatch?.(state.tr.setMeta(partsKey, setAt(getParts(state), ["settings", "trackChanges"], on)).setMeta("addToHistory", false));
  return true;
};
