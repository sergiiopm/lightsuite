/** What the keys do in the script. Pure commands of ProseMirror, so the tests use the same ones as the app. */
import { deleteSelection, toggleMark } from "prosemirror-commands";
import type { Node, ResolvedPos } from "prosemirror-model";
import { NodeSelection, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import type { ListKind } from "~/app/model";
import { parseText, type PlainLine } from "./paste";
import { isItem, lineNode, newLineId, noteNode, schema } from "./schema";

const { slide, title, line, picture, note, br } = schema.nodes;

/** Set on what is undone by itself, and not with the letters around it. */
export const APART = "apart";

export interface Place { node: Node; pos: number; index: number }
export const slideAt = ($pos: ResolvedPos): Place => {
  const index = Math.min($pos.index(0), $pos.doc.childCount - 1);
  return $pos.depth ? { node: $pos.node(1), pos: $pos.before(1), index } : { node: $pos.doc.child(index), pos: startOf($pos.doc, index), index };
};
export const startOf = (doc: Node, index: number): number => {
  let pos = 0;
  for (let at = 0; at < index; at += 1) pos += doc.child(at).nodeSize;
  return pos;
};
const caret = (tr: Transaction, pos: number) => tr.setSelection(TextSelection.create(tr.doc, pos)).scrollIntoView();
/** The end of what is before `pos`: a text, or a picture as a whole. */
const upTo = (tr: Transaction, pos: number) => tr.setSelection(Selection.near(tr.doc.resolve(pos), -1)).scrollIntoView();
/** The picture that is selected. */
export const pictureIn = ({ selection }: EditorState): { node: Node; pos: number } | null =>
  selection instanceof NodeSelection && selection.node.type === picture ? { node: selection.node, pos: selection.from } : null;
const isBare = (node: Node): boolean => {
  let bare = true;
  node.descendants((child) => { if (child.isInline || child.type === picture) bare = false; });
  return bare;
};
/** New slides get their number later, see `editor.ts`. */
const fresh = (lines: Node[] = [], notes = "") => slide.create({ id: 0 }, [title.create(), ...lines, noteNode(notes)]);

export const newSlide: Command = (state, dispatch) => {
  const { pos, node } = slideAt(state.selection.$head);
  const at = pos + node.nodeSize;
  dispatch?.(caret(state.tr.insert(at, fresh()), at + 2));
  return true;
};

/** A line below. On an empty line, the slide ends there and the rest goes to a new one. */
export const enter: Command = (state, dispatch) => {
  if (!dispatch) return true;
  let { tr } = state;
  const shown = pictureIn(state);
  if (shown) {
    dispatch(caret(tr.insert(shown.pos + 1, line.create({ id: newLineId() })), shown.pos + 2));
    return true;
  }
  if (!state.selection.empty) {
    deleteSelection(state, (deleted) => { tr = deleted; });
  }
  const { $from } = tr.selection;
  if ($from.depth < 2) return false;
  const { parent } = $from;
  const { node, pos } = slideAt($from);
  if (parent.type === note) {
    if (!parent.textContent.trim() || (parent.textContent.endsWith("\n") && $from.parentOffset === parent.content.size)) {
      // Twice at the end of a note, or once in an empty one, is the next slide.
      const extra = parent.content.size ? 1 : 0;
      if (extra) tr.delete($from.pos - 1, $from.pos);
      const at = pos + node.nodeSize - extra;
      dispatch(caret(tr.insert(at, fresh()), at + 2));
    } else dispatch(tr.insertText("\n").scrollIntoView());
    return true;
  }
  if (parent.type === line && !parent.content.size) {
    const below: Node[] = [];
    node.forEach((child, _offset, index) => { if (isItem(child) && index > $from.index(1)) below.push(child); });
    const from = $from.before(2);
    const to = pos + node.nodeSize - 1 - node.lastChild!.nodeSize;
    tr.delete(from, to);
    const at = pos + node.nodeSize - (to - from);
    dispatch(caret(tr.insert(at, fresh(below)), at + 2));
    return true;
  }
  if (parent.type === title) {
    const rest = parent.content.cut($from.parentOffset);
    tr.delete($from.pos, $from.end());
    const at = $from.after(2) - rest.size;
    dispatch(caret(tr.insert(at, line.create({ id: newLineId() }, rest)), at + 1));
    return true;
  }
  if ($from.parentOffset === 0) {
    // The text keeps its number, and the empty line above is the new one.
    const at = $from.before(2);
    tr.insert(at, line.create({ ...parent.attrs, id: newLineId() }));
    dispatch(tr.scrollIntoView());
    return true;
  }
  dispatch(tr.split($from.pos, 1, [{ type: line, attrs: { ...parent.attrs, id: newLineId() } }]).scrollIntoView());
  return true;
};

export const breakLine: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (pictureIn(state)) return enter(state, dispatch);
  if ($from.parent.type === note) dispatch?.(state.tr.insertText("\n").scrollIntoView());
  else dispatch?.(state.tr.replaceSelectionWith(br.create()).scrollIntoView());
  return true;
};

/** The slide at `index` joins the one above: its title is one more line there. */
function joinUp(state: EditorState, index: number, dispatch?: (tr: Transaction) => void): boolean {
  if (index < 1) return true;
  const { doc, tr } = state;
  const above = doc.child(index - 1);
  const below = doc.child(index);
  const pos = startOf(doc, index);
  const noteAt = pos - 1 - above.lastChild!.nodeSize;
  if (isBare(below)) {
    // The caret goes to the end of the last line above.
    dispatch?.(upTo(tr.delete(pos, pos + below.nodeSize), noteAt));
    return true;
  }
  const lines: Node[] = [];
  if (below.firstChild!.content.size) lines.push(line.create({ id: newLineId() }, below.firstChild!.content));
  below.forEach((child) => { if (isItem(child)) lines.push(child); });
  const notes = [above.lastChild!.textContent, below.lastChild!.textContent].filter(Boolean).join("\n");
  const whole = slide.create(above.attrs, [above.firstChild!, ...above.children.filter(isItem), ...lines, noteNode(notes)]);
  tr.replaceWith(pos - above.nodeSize, pos + below.nodeSize, whole);
  dispatch?.(lines.length && below.firstChild!.content.size ? caret(tr, noteAt + 1) : upTo(tr, noteAt));
  return true;
}

export const backspace: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty) return deleteSelection(state, dispatch);
  if ($from.parentOffset > 0) return false;
  const { parent } = $from;
  if (parent.type === title) return joinUp(state, $from.index(0), dispatch);
  const before = $from.before(2);
  if (parent.type === note) {
    // A note does not join the lines. The caret goes up to them.
    dispatch?.(upTo(state.tr, before));
    return true;
  }
  if (parent.attrs.list !== "none") {
    dispatch?.(state.tr.setNodeMarkup(before, undefined, { ...parent.attrs, list: "none", level: 0 }));
    return true;
  }
  const above = state.doc.resolve(before).nodeBefore!;
  const at = before - 1;
  if (above.type === picture) {
    // It is not taken with a key that was for the text. The next one does it.
    const { tr } = state;
    if (!parent.content.size) tr.delete(before, before + parent.nodeSize);
    dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, before - 1)).scrollIntoView());
    return true;
  }
  if (above.type === line && !above.content.size) {
    // The empty one goes, so the text keeps its number.
    dispatch?.(state.tr.delete(before - above.nodeSize, before).scrollIntoView());
    return true;
  }
  const tr = state.tr.delete(before, before + parent.nodeSize).insert(at, parent.content);
  dispatch?.(caret(tr, at));
  return true;
};

/** The mirror of `backspace`: what comes after joins this. */
export const del: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty) return deleteSelection(state, dispatch);
  const { parent } = $from;
  if ($from.parentOffset < parent.content.size) return false;
  const next = parent.type === note ? null : state.doc.resolve($from.after(2)).nodeAfter;
  if (next?.type === picture) {
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, $from.after(2))).scrollIntoView());
    return true;
  }
  if (next?.type === line) {
    const at = $from.after(2);
    const tr = parent.content.size || parent.type === title
      ? state.tr.delete(at, at + next.nodeSize).insert($from.pos, next.content) : state.tr.delete($from.before(2), at);
    dispatch?.(caret(tr, parent.content.size || parent.type === title ? $from.pos : $from.before(2) + 1));
    return true;
  }
  if ($from.index(0) + 1 >= state.doc.childCount) return true;
  const { selection } = state;
  return joinUp(state, $from.index(0) + 1, dispatch && ((tr) => dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.from)))));
};

/** The lines a selection touches. */
export function linesIn(state: EditorState): { node: Node; pos: number }[] {
  const found: { node: Node; pos: number }[] = [];
  state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
    if (node.type === line) found.push({ node, pos });
    return node.type === slide || node.type === schema.nodes.doc;
  });
  return found;
}
export const toggleList = (list: ListKind): Command => (state, dispatch) => {
  const lines = linesIn(state);
  if (!lines.length) return false;
  const off = lines.every(({ node }) => node.attrs.list === list);
  const { tr } = state;
  for (const { node, pos } of lines) tr.setNodeMarkup(pos, undefined, { ...node.attrs, list: off ? "none" : list, level: off ? 0 : node.attrs.level });
  dispatch?.(tr.setMeta(APART, true));
  return true;
};
export const shiftLevel = (by: 1 | -1): Command => (state, dispatch) => {
  const lines = linesIn(state).filter(({ node }) => node.attrs.list !== "none" && node.attrs.level + by >= 0 && node.attrs.level + by <= 4);
  if (!lines.length) return false;
  const { tr } = state;
  for (const { node, pos } of lines) tr.setNodeMarkup(pos, undefined, { ...node.attrs, level: node.attrs.level + by });
  dispatch?.(tr.setMeta(APART, true));
  return true;
};
/** In a plain line it separates cells, and in a list it goes a level in. */
export const tab: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if (shiftLevel(1)(state, dispatch)) return true;
  if ($from.parent.type === line && $from.sameParent($to) && $from.parent.attrs.list === "none") dispatch?.(state.tr.insertText("\t").scrollIntoView());
  return true;
};
const styled = (mark: "strong" | "em"): Command => (state, dispatch) => state.selection.$from.parent.type !== note && toggleMark(schema.marks[mark])(state, dispatch);
export const bold = styled("strong");
export const italic = styled("em");
export const hasMark = (state: EditorState, mark: "strong" | "em"): boolean => {
  if (pictureIn(state)) return false;
  const { from, to, empty, $from } = state.selection;
  const type = schema.marks[mark];
  if (empty) return type.isInSet(state.storedMarks ?? $from.marks()) !== undefined;
  let all = true;
  state.doc.nodesBetween(from, to, (node, _pos, parent) => { if (node.isText && parent?.type !== note && !type.isInSet(node.marks)) all = false; });
  return all;
};

export const moveSlide = (by: 1 | -1): Command => (state, dispatch) => {
  const { $head } = state.selection;
  const { node, pos, index } = slideAt($head);
  const to = index + by;
  if (to < 0 || to >= state.doc.childCount) return false;
  const inside = (pictureIn(state)?.pos ?? $head.pos) - pos;
  const tr = state.tr.delete(pos, pos + node.nodeSize);
  const at = startOf(tr.doc, to);
  tr.insert(at, node).setMeta(APART, true);
  dispatch?.(pictureIn(state) ? tr.setSelection(NodeSelection.create(tr.doc, at + inside)).scrollIntoView() : caret(tr, at + inside));
  return true;
};
export const deleteSlide: Command = (state, dispatch) => {
  const { node, pos, index } = slideAt(state.selection.$head);
  const { tr, doc } = state;
  if (doc.childCount === 1) {
    if (isBare(node)) return false;
    dispatch?.(caret(tr.replaceWith(pos, pos + node.nodeSize, fresh()), 2));
    return true;
  }
  tr.delete(pos, pos + node.nodeSize);
  dispatch?.(caret(tr, startOf(tr.doc, Math.min(index, tr.doc.childCount - 1)) + 2));
  return true;
};

/** Typing "- " or "1. " at the start of a line makes it a list. */
export function listFromTyping(state: EditorState, from: number, to: number, text: string): Transaction | null {
  const $from = state.doc.resolve(from);
  if (text !== " " || from !== to || $from.parent.type !== line || $from.parent.attrs.list !== "none") return null;
  const typed = $from.parent.textBetween(0, $from.parentOffset);
  const list: ListKind | null = /^[-*]$/.test(typed) ? "bullet" : /^1[.)]$/.test(typed) ? "number" : null;
  return list && state.tr.delete(from - typed.length, from).setNodeMarkup($from.before(2), undefined, { ...$from.parent.attrs, list });
}

/** Text from anywhere: lines go in as lines, and after an empty line there is another slide. */
export function pasteText(state: EditorState, text: string): Transaction | null {
  let { tr } = state;
  const shown = pictureIn(state);
  if (shown) caret(tr.insert(shown.pos + 1, line.create({ id: newLineId() })), shown.pos + 2);
  else if (!state.selection.empty) deleteSelection(state, (deleted) => { tr = deleted; });
  const { $from } = tr.selection;
  const { parent } = $from;
  if (parent.type === note) return tr.insertText(text.replace(/\r\n?|\v/g, "\n").trimEnd()).scrollIntoView();
  const slides = parseText(text);
  if (!slides.length) return null;
  const [first, ...others] = slides;
  const isRow = ({ text: value }: PlainLine) => value.includes("\t");
  if (!others.length && first.lines.length === 1 && !first.notes && !(parent.type === title && isRow(first.lines[0]))) {
    const [only] = first.lines;
    // Inside a text it is only more text, with the spaces it had.
    const piece = parent.content.size ? text.replace(/[\r\n\v]+$/, "").replace(parent.type === title ? /[\r\n\v\t]+/g : /[\r\n\v]+/g, " ") : only.text;
    tr.insertText(piece);
    if (only.list !== "none" && parent.type === line && !parent.content.size) tr.setNodeMarkup($from.before(2), undefined, { ...parent.attrs, list: only.list, level: only.level });
    return tr.scrollIntoView();
  }
  const asLine = ({ text: value, list, level }: PlainLine) => lineNode([{ text: value }], list, level);
  const { node, pos } = slideAt($from);
  const at = $from.index(1);
  const before = parent.content.cut(0, $from.parentOffset);
  const after = parent.content.cut($from.parentOffset);
  const children: Node[] = [];
  node.forEach((child, _offset, index) => { if (index < at) children.push(child); });
  const lines = [...first.lines];
  // An empty place takes the first line. Otherwise the text is split around what comes in.
  if (parent.type === title) children.push(title.create(null, before.size || !lines.length || isRow(lines[0]) ? before : schema.text(lines.shift()!.text)));
  else if (before.size) children.push(line.create(parent.attrs, before));
  children.push(...lines.map(asLine));
  const more = others.map((item) => {
    // A table that comes alone has no title.
    const alone = item.lines.length > 0 && isRow(item.lines[0]);
    const head = alone ? null : item.lines[0];
    const rest = alone ? item.lines : item.lines.slice(1);
    return slide.create({ id: 0 }, [title.create(null, head ? schema.text(head.text) : null), ...rest.map(asLine), noteNode(item.notes)]);
  });
  const tail: Node[] = after.size ? [line.create({ id: before.size || parent.type === title ? newLineId() : parent.attrs.id }, after)] : [];
  node.forEach((child, _offset, index) => { if (index > at && isItem(child)) tail.push(child); });
  const notes = [node.lastChild!.textContent, first.notes].filter(Boolean).join("\n");
  // What was below stays with the last thing that came in.
  let end: number;
  if (more.length) {
    const last = more.pop()!;
    children.push(noteNode(notes));
    const kept = last.children.slice(0, -1);
    more.push(slide.create({ id: 0 }, [...kept, ...tail, last.lastChild!]));
    end = kept.reduce((sum, child) => sum + child.nodeSize, 0);
  } else {
    end = children.reduce((sum, child) => sum + child.nodeSize, 0);
    children.push(...tail, noteNode(notes));
  }
  const whole = [slide.create(node.attrs, children), ...more];
  const start = pos + whole.slice(0, -1).reduce((sum, child) => sum + child.nodeSize, 0);
  tr.replaceWith(pos, pos + node.nodeSize, whole);
  return caret(tr, start + end);
}
