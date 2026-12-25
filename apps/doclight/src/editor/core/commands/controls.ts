/**
 * Word's content controls. One inside a line is a pair of `rawInline` markers around its
 * text, `wrapStart` and `wrapEnd`, that must stay in the same paragraph. One around whole
 * paragraphs is an `sdtBlock`. Markers have no width, so keys treat them as if they were not there.
 */
import { Fragment, type Mark, type Node as PmNode, type ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type Command, type Transaction } from "@tiptap/pm/state";
import { lockOf } from "./locks";
import { currentParagraph, cursorNear } from "./util";

export const isMarker = (node: PmNode | null | undefined): node is PmNode =>
  node?.type.name === "rawInline" && (node.attrs.label === "wrapStart" || node.attrs.label === "wrapEnd");
export const isStart = (node: PmNode) => node.attrs.label === "wrapStart";
/** Smart tags and text direction use the same markers but can be cut in two, controls cannot. */
export const isControl = (start: PmNode) => String(start.attrs.xml).startsWith("<w:sdt>");

export interface Marker { node: PmNode; pos: number }
export interface MarkerPair { start: Marker; end: Marker }

/** Markers of a text block, matched. `open` have no end and `close` no start. */
export function markersIn(block: PmNode, pos: number): { pairs: MarkerPair[]; open: Marker[]; close: Marker[] } {
  const pairs: MarkerPair[] = [];
  const open: Marker[] = [];
  const close: Marker[] = [];
  block.descendants((node, offset) => {
    if (!isMarker(node)) return;
    const marker = { node, pos: pos + 1 + offset };
    if (isStart(node)) open.push(marker);
    else {
      const start = open.pop();
      if (start) pairs.push({ start, end: marker });
      else close.push(marker);
    }
  });
  return { pairs, open, close };
}

/** What Word lets a control hold: paragraphs' worth of anything, plain lines, one plain line, or only what it offers. */
type Holds = "anything" | "lines" | "line" | "choice";
function holds(xml: string): Holds {
  if (/<w:(?:dropDownList|comboBox|date|picture|equation)\b|:checkbox\b/.test(xml)) return "choice";
  const text = xml.match(/<w:text\b[^>]*>/)?.[0];
  return !text ? "anything" : /multiLine="(?:1|true|on)"/.test(text) ? "lines" : "line";
}

/** The innermost control around the cursor, within its line. */
export function controlAt(tr: Pick<Transaction, "selection">): (MarkerPair & { holds: Holds }) | null {
  const paragraph = currentParagraph(tr);
  if (!paragraph) return null;
  const { from } = tr.selection;
  const pair = markersIn(paragraph.node, paragraph.pos).pairs.find(({ start, end }) => isControl(start.node) && start.pos < from && from <= end.pos);
  return pair ? { ...pair, holds: holds(String(pair.start.node.attrs.xml)) } : null;
}

/** Position past the markers next to `pos`. */
export function pastMarkers(doc: PmNode, pos: number, direction: -1 | 1): number {
  for (;;) {
    const $pos = doc.resolve(pos);
    if (!isMarker(direction < 0 ? $pos.nodeBefore : $pos.nodeAfter)) return pos;
    pos += direction;
  }
}

/** At either end of a control the cursor looks the same as outside, so what cannot go inside goes there. */
function leaveAtEdge(tr: Transaction) {
  const { from } = tr.selection;
  const [before, after] = [pastMarkers(tr.doc, from, -1), pastMarkers(tr.doc, from, 1)];
  if (after > from) tr.setSelection(TextSelection.create(tr.doc, after));
  else if (before < from) tr.setSelection(TextSelection.create(tr.doc, before));
}

/** Out of a control that cannot be edited, when the cursor is only at its edge. For what is about to be inserted. */
export function leaveLocked(tr: Transaction): Transaction {
  const control = tr.selection.empty ? controlAt(tr) : null;
  if (!control || !lockOf(String(control.start.node.attrs.xml))?.content) return tr;
  const { storedMarks } = tr;
  leaveAtEdge(tr);
  return tr.setStoredMarks(storedMarks);
}

/** The same, and out of a field from its end or its start. */
function pastEdges(doc: PmNode, pos: number, direction: -1 | 1): number {
  for (;;) {
    const $pos = doc.resolve(pastMarkers(doc, pos, direction));
    if ($pos.parent.type.name !== "field" || $pos.parentOffset !== (direction < 0 ? 0 : $pos.parent.content.size)) return $pos.pos;
    pos = direction < 0 ? $pos.before() : $pos.after();
  }
}

/** Backspace and Delete look past markers for what to delete. */
export const acrossMarkers = (direction: -1 | 1, command: Command): Command => (state, dispatch, view) => {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return command(state, dispatch, view);
  const pos = pastEdges(state.doc, selection.head, direction);
  if (pos === selection.head) return command(state, dispatch, view);
  const move = state.tr.setSelection(TextSelection.create(state.doc, pos));
  if (command(state.apply(move), dispatch, view)) return true;
  // What is left to the browser needs its caret there too.
  dispatch?.(move);
  return false;
};

const newLine = (tr: Transaction, marks: readonly Mark[]) => {
  tr.replaceSelectionWith(tr.doc.type.schema.nodes.hardBreak.create(null, null, marks), false).setStoredMarks(marks);
};

/**
 * Enter where a control does not allow another paragraph. Those with one plain line ignore it,
 * as in Word, and the rest get a line break. Returns whether that is all there is to do;
 * otherwise the cursor is where the paragraph can be split.
 */
export function enterInControl(tr: Transaction, marks: readonly Mark[]): boolean {
  if (controlAt(tr)) leaveAtEdge(tr);
  const inline = controlAt(tr);
  if (inline) {
    if (inline.holds === "anything" || inline.holds === "lines") newLine(tr, marks);
    return true;
  }
  const { $from } = tr.selection;
  const depth = blockControlDepth($from);
  if (depth < 0) return false;
  const kind = holds(String($from.node(depth).attrs.rawSdtPr ?? ""));
  if (kind === "anything") return false;
  const paragraph = tr.doc.type.schema.nodes.paragraph.create();
  if ($from.pos === TextSelection.atEnd($from.node(depth)).to + $from.start(depth)) {
    const after = $from.after(depth);
    cursorNear(tr.insert(after, paragraph), after + 1);
  } else if ($from.pos === TextSelection.atStart($from.node(depth)).from + $from.start(depth)) tr.insert($from.before(depth), paragraph);
  else if (kind === "lines") newLine(tr, marks);
  return true;
}

function blockControlDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1) if ($pos.node(depth).type.name === "sdtBlock") return depth;
  return -1;
}

/** Backspace and Delete stop at the border of a block control. An empty paragraph outside it goes away. */
export const stopAtControl = (direction: -1 | 1): Command => (state, dispatch) => {
  const paragraph = currentParagraph(state);
  if (!paragraph || !state.selection.empty) return false;
  const { node, pos } = paragraph;
  const end = pos + node.nodeSize;
  if (state.selection.head !== (direction < 0 ? pos + 1 : end - 1)) return false;
  const $side = state.doc.resolve(direction < 0 ? pos : end);
  const next = direction < 0 ? $side.nodeBefore : $side.nodeAfter;
  const outside = next?.type.name === "sdtBlock";
  if (!outside && (next || $side.parent.type.name !== "sdtBlock")) return false;
  const { tr } = state;
  const removable = node.content.size === 0 && $side.parent.childCount > 1 && !node.attrs.sectionId;
  if (removable) tr.delete(pos, end);
  if (outside) cursorNear(tr, direction < 0 ? pos - 1 : removable ? pos + 1 : end + 1, direction < 0 ? -1 : 1);
  else if (removable) cursorNear(tr, direction < 0 ? pos + 1 : pos - 1, direction < 0 ? 1 : -1);
  dispatch?.(tr.scrollIntoView());
  return true;
};

const fieldDepth = ($pos: ResolvedPos) => {
  for (let depth = 1; depth <= $pos.depth; depth += 1) if ($pos.node(depth).type.name === "field") return depth;
  return -1;
};
/** Whether the selection ends in another field than it starts, or only one of its ends is in one. */
export function crossesField({ selection }: Pick<Transaction, "selection">): boolean {
  const { $from, $to } = selection;
  const [first, last] = [fieldDepth($from), fieldDepth($to)];
  return selection instanceof TextSelection && (first > 0 || last > 0) && !(first > 0 && last > 0 && $from.before(first) === $to.before(last));
}

/**
 * Deletes a selection that cuts fields. Each one keeps what was not selected, and nothing from outside
 * goes into it, because updating the field would lose it.
 */
function clearAcrossFields(tr: Transaction): Transaction {
  const { $from, $to, from, to } = tr.selection;
  const [first, last] = [fieldDepth($from), fieldDepth($to)];
  let [start, end] = [from, to];
  if (last > 0) {
    end = to === $to.end(last) ? $to.after(last) : $to.before(last);
    if (end < to) tr.delete($to.start(last), to);
  }
  if (first > 0) start = from === $from.start(first) ? $from.before(first) : $from.after(first);
  if (end > start) clearSelection(tr.setSelection(TextSelection.create(tr.doc, start, end)));
  else tr.setSelection(TextSelection.create(tr.doc, start));
  if (first > 0 && start > from) tr.delete(from, $from.end(first));
  return tr;
}

/** Deletes the selection without dissolving a block control. */
export function clearSelection(tr: Transaction): Transaction {
  separateSelection(tr);
  return tr.selection.empty ? tr : tr.deleteSelection();
}

/**
 * Deletes a selection that covers a block control only in part, and no other. What is left of
 * each side stays on its side, because joining them would dissolve the control.
 */
export function separateSelection(tr: Transaction): Transaction {
  if (crossesField(tr)) return clearAcrossFields(tr);
  const { selection } = tr;
  const { $from, $to } = selection;
  if (!(selection instanceof TextSelection) || blockControl($from) === blockControl($to)) return tr;
  let shared = $from.sharedDepth($to.pos);
  while (shared > 0 && !["doc", "sdtBlock", "tableCell"].includes($from.node(shared).type.name)) shared -= 1;
  const [first, last] = [$from.node(shared + 1), $to.node(shared + 1)];
  const [firstPos, lastPos] = [$from.before(shared + 1), $to.before(shared + 1)];
  const isWhole = (node: PmNode, edge: boolean) => node.type.name === "sdtBlock" && edge;
  const wholeFirst = isWhole(first, pastMarkers(tr.doc, $from.pos, -1) === firstPos + 1 + TextSelection.atStart(first).from);
  const wholeLast = isWhole(last, pastMarkers(tr.doc, $to.pos, 1) === lastPos + 1 + TextSelection.atEnd(last).to);
  // From the end, so the positions before stay as they were.
  if (wholeLast) tr.delete(lastPos, lastPos + last.nodeSize);
  else trim(tr, $to, shared + 1, -1);
  tr.delete(firstPos + first.nodeSize, lastPos);
  if (!wholeFirst) {
    trim(tr, $from, shared + 1, 1);
    return tr.setSelection(TextSelection.create(tr.doc, $from.pos));
  }
  if (wholeLast && $from.node(shared).childCount === $to.index(shared) - $from.index(shared) + 1) {
    tr.replaceWith(firstPos, firstPos + first.nodeSize, tr.doc.type.schema.nodes.paragraph.create());
  } else tr.delete(firstPos, firstPos + first.nodeSize);
  return cursorNear(tr, firstPos + 1);
}
const blockControl = ($pos: ResolvedPos) => {
  const depth = blockControlDepth($pos);
  return depth < 0 ? -1 : $pos.before(depth);
};
/** Empties the block at `depth` from the position on, or up to it. Tables only lose text of their cell. */
function trim(tr: Transaction, $pos: ResolvedPos, depth: number, direction: -1 | 1) {
  const cut = (at: number) => {
    const [from, to] = direction > 0 ? [at, $pos.end(depth)] : [$pos.start(depth), at];
    if (to > from) tr.delete(from, to);
  };
  const node = $pos.node(depth);
  if (node.isTextblock) return cut($pos.pos);
  if (node.type.name !== "sdtBlock") {
    const block = $pos.depth;
    if ($pos.parent.isTextblock) tr.delete(direction > 0 ? $pos.pos : $pos.start(block), direction > 0 ? $pos.end(block) : $pos.pos);
    return;
  }
  if (direction > 0) {
    cut($pos.after(depth + 1));
    trim(tr, $pos, depth + 1, direction);
  } else {
    trim(tr, $pos, depth + 1, direction);
    cut($pos.before(depth + 1));
  }
}

/**
 * Blocks about to be pasted, as the content of one line when the cursor is in a control that
 * cannot take them. Null when they can go in as they are, with the cursor out of the control
 * if it was at its edge.
 */
export function pasteInControl(tr: Transaction, blocks: readonly PmNode[], marks: readonly Mark[]): Fragment | null {
  if (controlAt(tr) && !tr.selection.empty) tr.deleteSelection();
  const control = controlAt(leaveLocked(tr));
  if (!control) return null;
  const several = blocks.length > 1 || blocks.some((block) => !block.isInline && !block.isTextblock);
  if (several && control.end.pos > control.start.pos + 1) leaveAtEdge(tr);
  const inside = controlAt(tr);
  if (!inside || (!several && inside.holds === "anything")) return null;
  const { schema } = tr.doc.type;
  const plain = inside.holds !== "anything";
  const breaks = inside.holds === "anything" || inside.holds === "lines";
  const separator = () => (breaks ? schema.nodes.hardBreak.create(null, null, marks) : schema.text(" ", marks));
  const line: PmNode[] = [];
  const addInline = (node: PmNode) => {
    if (!plain) line.push(node);
    else if (node.isText) line.push(schema.text(node.text!, marks));
    else if (node.type.name === "hardBreak") line.push(separator());
    else if (node.type.name === "tab") line.push(node.mark(marks));
    else node.forEach(addInline);
  };
  const add = (block: PmNode) => {
    if (block.isInline) return addInline(block);
    if (!block.isTextblock) return block.forEach(add);
    if (line.length) line.push(separator());
    block.forEach(addInline);
  };
  blocks.forEach(add);
  return Fragment.from(line);
}
