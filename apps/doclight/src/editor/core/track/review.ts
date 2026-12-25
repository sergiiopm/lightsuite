/** Listing, accepting and rejecting tracked changes. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { TableMap, removeRow as pmRemoveRow } from "@tiptap/pm/tables";
import type { MapResult } from "@tiptap/pm/transform";
import type { ChangeInfo, DocumentParts, ParagraphChange, RowChange } from "@/model/document";
import { lockTest } from "../commands/locks";
import { deleteText } from "../commands/util";
import { getParts, partsKey, setAt } from "../parts";
import { FORMAT_MARKS, PARAGRAPH_KEYS, runPropsToMarks } from "../props";
import { getResolver } from "../styles/resolve";
import { propertyChange, settleProperties } from "./properties";
import { SKIP_TRACKING, TRACK_MARKS, type RunBefore } from "./rewrite";

export type ChangeKind = "insertion" | "deletion" | "format";

export interface TrackedChange {
  id: string;
  kind: ChangeKind;
  /** What changed: text, a paragraph mark or its format, a table row, or the properties of a table, its rows and cells. */
  target: "text" | "paragraph" | "row" | "table";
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
  // Word writes one record per cell for a single edit of the table.
  const groups = new Map<string, string>();
  doc.nodesBetween(from, to, (node, pos) => {
    const end = pos + node.nodeSize;
    const properties = node.isInline || node.isTextblock ? null : propertyChange(node);
    if (properties) {
      const $pos = doc.resolve(pos);
      const table = node.type.name === "table" ? pos : $pos.before($pos.depth - (node.type.name === "tableCell" ? 1 : 0));
      const key = `${table}/${properties.author}/${properties.date}`;
      if (!groups.has(key)) groups.set(key, `table${properties.id}`);
      push({ ...properties, id: groups.get(key)! }, "format", "table", pos, end, "", node);
    }
    if (node.isInline) {
      for (const mark of node.marks) {
        if (TRACK_MARKS.includes(mark.type.name)) {
          // Of a field, its code. Its text has marks of its own.
          push(mark.attrs as ChangeInfo, kindOf(mark.type.name), "text", pos, node.isLeaf ? end : pos + 1, node.text ?? node.type.spec.leafText?.(node) ?? "", node);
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
    if (last && (change.from - last.to <= 2 || change.target === "table") && change.from >= last.from) {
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

/** A field that was inserted or deleted, once its text is settled. It stays when somebody else wrote in it. */
function resolveField(tr: Transaction, at: MapResult, { kind, id }: TrackedChange, old: PmNode, accept: boolean, removes: boolean) {
  const node = at.deletedAfter ? null : tr.doc.nodeAt(at.pos);
  if (node?.type !== old.type) return;
  if (removes && node.content.size === 0) {
    tr.delete(at.pos, at.pos + node.nodeSize);
    return;
  }
  const mark = node.marks.find((item) => TRACK_MARKS.includes(item.type.name) && kindOf(item.type.name) === kind && String(item.attrs.id) === id);
  if (!mark) return;
  let marks = mark.removeFromSet(node.marks);
  if (kind === "format" && !accept) {
    const { charStyle, ...run } = (mark.attrs.before ?? {}) as RunBefore;
    marks = marks.filter(({ type }) => type.name === "rawRPr" || !FORMAT_MARKS.includes(type.name));
    marks = runPropsToMarks(tr.doc.type.schema, run).reduce((set, item) => item.addToSet(set), marks);
    if (charStyle) marks = tr.doc.type.schema.marks.charStyle.create({ styleId: charStyle }).addToSet(marks);
  }
  tr.setNodeMarkup(at.pos, undefined, node.attrs, marks);
}

function without(change: ParagraphChange & RowChange, ...keys: ("insertion" | "deletion" | "format")[]) {
  const next = { ...change };
  for (const key of keys) delete next[key];
  return Object.keys(next).length ? next : null;
}

/**
 * The text of a paragraph that is joined takes the style of the next one, but Word leaves its pictures and other
 * objects with the letters they had, which count for the height of their line.
 */
function keepObjectFormat(tr: Transaction, pos: number, node: PmNode, next: PmNode, parts: DocumentParts) {
  const resolver = getResolver(parts);
  const [old, given] = [node, next].map(({ attrs }) => resolver.style(resolver.paragraphStyleId(attrs)).run as Record<string, unknown>);
  const lost = Object.fromEntries(Object.entries(old).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(given[key])));
  const marks = runPropsToMarks(node.type.schema, lost);
  if (!marks.length) return;
  node.descendants((child, offset) => {
    const isObject = ["image", "shape"].includes(child.type.name) || /<w:(?:drawing|pict|object)\b/.test(String(child.attrs.xml ?? ""));
    if (!isObject) return !child.isLeaf;
    const own = new Set(child.marks.map(({ type }) => type.name));
    const all = marks.filter(({ type }) => !own.has(type.name)).reduce((set, mark) => mark.addToSet(set), child.marks);
    tr.setNodeMarkup(pos + 1 + offset, undefined, child.attrs, all);
    return false;
  });
}

/** Removes the mark of the paragraph at `pos`, joining it with the next one, whose mark and format stay, as in Word. */
function removeParagraphMark(tr: Transaction, pos: number, parts: DocumentParts) {
  const node = tr.doc.nodeAt(pos);
  if (!node) return;
  const end = pos + node.nodeSize;
  const $end = tr.doc.resolve(end);
  const next = $end.nodeAfter;
  if (node.content.size === 0 && $end.parent.childCount > 1 && (next || $end.nodeBefore === node)) {
    tr.delete(pos, end);
  } else if (next?.isTextblock) {
    keepObjectFormat(tr, pos, node, next, parts);
    tr.join(end);
    tr.setNodeMarkup(pos, undefined, next.attrs);
  } else {
    // The last mark of a cell, or one before a table, has nothing to join and stays.
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, change: without(node.attrs.change ?? {}, "insertion", "deletion") });
  }
}

function removeRow(tr: Transaction, pos: number) {
  const $row = tr.doc.resolve(pos);
  if ($row.parent.childCount > 1) {
    // Merged cells that go through the row get one row shorter.
    const table = $row.parent;
    const rect = { map: TableMap.get(table), table, tableStart: $row.start(), left: 0, right: 0, top: 0, bottom: 0 };
    pmRemoveRow(tr, rect, $row.index());
    return;
  }
  const from = $row.before();
  const $table = tr.doc.resolve(from);
  if ($table.parent.childCount > 1) tr.delete(from, $row.after());
  else tr.replaceWith(from, $row.after(), tr.doc.type.schema.nodes.paragraph.create());
}

/** Moved text has its ends marked too. They go when nothing tracked is left between them. */
function removeMoveMarkers(tr: Transaction) {
  const found: { pos: number; kind: string; id: string; isStart: boolean }[] = [];
  tr.doc.descendants((node, pos) => {
    const xml = node.type.name === "rawInline" ? String(node.attrs.xml) : "";
    const [, kind, edge] = /^<w:(moveFrom|moveTo)Range(Start|End)\b/.exec(xml) ?? [];
    if (kind) found.push({ pos, kind, id: /\sw:id="([^"]*)"/.exec(xml)?.[1] ?? "", isStart: edge === "Start" });
  });
  const gone: number[] = [];
  for (const start of found) {
    const end = start.isStart && found.find((item) => !item.isStart && item.kind === start.kind && item.id === start.id && item.pos > start.pos);
    if (!end) continue;
    let isPending = false;
    visit(tr.doc, start.pos, end.pos, () => { isPending = true; });
    if (!isPending) gone.push(start.pos, end.pos);
  }
  for (const pos of gone.sort((a, b) => b - a)) tr.delete(pos, pos + 1);
}

export function resolveChanges(accept: boolean, matches: Matcher, range?: { from: number; to: number }): Command {
  return (state, dispatch) => {
    const { schema } = state;
    const work: { change: TrackedChange; node: PmNode }[] = [];
    const isLocked = lockTest(state.doc);
    visit(state.doc, range?.from ?? 0, range?.to ?? state.doc.content.size, (change, node) => {
      // The properties of a table are not the content of the controls in it.
      const [from, to] = change.target === "table" ? [change.from + 1, change.from + 1] : [change.from, change.to];
      if (matches(change) && !isLocked(from, to)) work.push({ change, node });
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
        if (!node.isLeaf) {
          resolveField(tr, tr.mapping.mapResult(change.from, 1), change, node, accept, removes);
          continue;
        }
        const from = tr.mapping.map(change.from, 1);
        const to = tr.mapping.map(change.to, -1);
        if (removes) {
          deletedLeaves.add(change.from);
          deleteText(tr, from, to);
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
        else removeParagraphMark(tr, pos, getParts(state));
        continue;
      }
      if (change.target === "table") {
        const settled = settleProperties(current, accept);
        tr.setNodeMarkup(pos, undefined, settled);
        // The width of a dragged column would win over the old grid.
        if (current.type.name === "table" && settled.grid !== current.attrs.grid) {
          current.descendants((cell, offset) => {
            if (cell.type.name === "tableCell" && cell.attrs.colwidth) tr.setNodeAttribute(pos + 1 + offset, "colwidth", null);
            return cell.type.name === "tableRow";
          });
        }
        continue;
      }
      let attrs = { ...current.attrs, change: without(current.attrs.change ?? {}, change.kind) };
      if (change.kind === "format" && !accept) {
        const before = (node.attrs.change as ParagraphChange).format?.before ?? {};
        attrs = { ...attrs, styleId: null, ...Object.fromEntries(PARAGRAPH_KEYS.map((key) => [key, null])), ...before };
      }
      tr.setNodeMarkup(pos, undefined, attrs);
    }
    removeMoveMarkers(tr);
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
  const touched = getChanges(state).filter((change) => change.from <= to && change.to >= from);
  // A change in the whole table is only meant when there is nothing closer to the cursor.
  const closest = touched.filter((change) => change.target !== "table");
  const ids = new Set((closest.length ? closest : touched).map((change) => `${change.kind}/${change.id}`));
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
