/** What the keys do in the script. Pure commands of ProseMirror, so the tests use the same ones as the app. */
import { toggleMark } from "prosemirror-commands";
import { Fragment, type Node, type ResolvedPos } from "prosemirror-model";
import { AllSelection, NodeSelection, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import type { ListKind, Run } from "~/app/model";
import { parseText, type Pasted, type PlainLine, type PlainSlide } from "./paste";
import { inline, isItem, itemsIn, lineNode, newLineId, noteNode, pictureNode, schema, spareIn } from "./schema";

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
export const isBare = (node: Node): boolean => {
  let bare = true;
  node.descendants((child) => { if (child.isInline || child.type === picture) bare = false; });
  return bare;
};
/** The slide that ends at a place outside any text, as the blank below them all. */
export function endingAt($pos: ResolvedPos): Omit<Place, "index"> | null {
  if (!$pos.depth) return $pos.nodeBefore && { node: $pos.nodeBefore, pos: $pos.pos - $pos.nodeBefore.nodeSize };
  return $pos.depth === 1 && !$pos.nodeAfter ? { node: $pos.parent, pos: $pos.before() } : null;
}
export const notesOf = ({ node, pos }: Omit<Place, "index">): { note: Node; at: number } => ({ note: node.lastChild!, at: pos + node.nodeSize - 1 - node.lastChild!.nodeSize });
/** New slides get their number later, see `editor.ts`. */
const fresh = (lines: Node[] = [], notes = "") => slide.create({ id: 0 }, [title.create(), ...lines, noteNode(notes)]);

/** The selection goes over more than one text. */
export const isWide = ({ selection }: EditorState): boolean =>
  !selection.empty && !(selection instanceof NodeSelection) && !(selection instanceof TextSelection && selection.$from.sameParent(selection.$to));

/**
 * What is selected goes away, and what is left at both ends is one text, as on a page. The slide that loses
 * its title takes what is left of the one below.
 */
export function removed(state: EditorState): Transaction {
  const { selection, doc, tr } = state;
  if (selection instanceof AllSelection) return caret(tr.replaceWith(0, doc.content.size, slide.create(doc.firstChild!.attrs, [title.create(), noteNode("")])), 2);
  // With nothing selected it would leave the marks of the letter after the caret for what is typed.
  if (selection.empty) return tr;
  if (!isWide(state)) return tr.deleteSelection();
  const { $from, $to } = selection;
  const [head, rest] = [$from.parent.content.cut(0, $from.parentOffset), $to.parent.content.cut($to.parentOffset)];
  const [top, low] = [slideAt($from), slideAt($to)];
  const above = top.node.children.slice(0, $from.index(1));
  const spare = spareIn(low.node);
  const below = low.node.children.slice($to.index(1) + 1).filter((node) => node !== spare);
  const from = $from.parent;
  const to = $to.parent;
  let slides: Node[];
  if (from.type === note && to.type !== note) {
    // The slide below only loses its start.
    const kept = to.type === title ? [title.create(null, rest)] : [title.create(), to.copy(rest)];
    slides = [slide.create(top.node.attrs, [...above, note.create(null, head)]), slide.create(low.node.attrs, [...kept, ...below])];
  } else if (to.type === note && from.type !== note) slides = [slide.create(top.node.attrs, [...above, from.copy(head), note.create(null, rest)])];
  else {
    const whole = head.append(rest);
    const joined = from.type === line && !head.size && rest.size && to.type === line ? to.copy(whole) : from.copy(whole);
    // A slide that was selected from its start is the one that goes.
    const own = from.type === title && !head.size && (rest.size > 0 || below.some((node) => node.content.size || node.type === picture)) ? low : top;
    slides = [slide.create(own.node.attrs, [...above, joined, ...below])];
  }
  tr.replaceWith(top.pos, low.pos + low.node.nodeSize, slides);
  return caret(tr, $from.pos).setMeta(APART, true);
}
const remove: Command = (state, dispatch) => {
  dispatch?.(removed(state).scrollIntoView());
  return true;
};
/** Letters in the place of what is selected. A picture stays, and they go below it. */
export function typed(state: EditorState, text: string): Transaction {
  const shown = pictureIn(state);
  if (shown) return caret(state.tr.insert(shown.pos + 1, line.create({ id: newLineId() })), shown.pos + 2).insertText(text).scrollIntoView();
  return removed(state).insertText(text).scrollIntoView();
}

export const newSlide: Command = (state, dispatch) => {
  const { pos, node } = slideAt(state.selection.$head);
  const at = pos + node.nodeSize;
  dispatch?.(caret(state.tr.insert(at, fresh()), at + 2));
  return true;
};

/** A new line below one that has a single look goes on with it, but not with its bold: see `Para::after` in the engine. */
function goesOn(tr: Transaction, above: Node): Transaction {
  const [first, ...rest] = above.children.map((child) => schema.marks.look.isInSet(child.marks));
  return first && !tr.selection.$from.parent.content.size && rest.every((mark) => mark?.eq(first)) ? tr.setStoredMarks([first]) : tr;
}
/** A line below. On an empty line, the slide ends there and the rest goes to a new one. */
export const enter: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const shown = pictureIn(state);
  if (shown) {
    const { tr } = state;
    dispatch(caret(tr.insert(shown.pos + 1, line.create({ id: newLineId() })), shown.pos + 2));
    return true;
  }
  const tr = removed(state);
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
    if (!spareIn(node)) tr.insert(at, line.create({ id: newLineId() }, rest));
    else if (rest.size) tr.insert(at + 1, rest);
    dispatch(goesOn(caret(tr, at + 1), parent));
    return true;
  }
  if ($from.parentOffset === 0) {
    // The text keeps its number, and the empty line above is the new one.
    const at = $from.before(2);
    tr.insert(at, line.create({ ...parent.attrs, id: newLineId() }));
    dispatch(tr.scrollIntoView());
    return true;
  }
  dispatch(goesOn(tr.split($from.pos, 1, [{ type: line, attrs: { ...parent.attrs, id: newLineId() } }]).scrollIntoView(), parent));
  return true;
};

export const breakLine: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (pictureIn(state)) return enter(state, dispatch);
  if ($from.parent.type === note) dispatch?.(typed(state, "\n"));
  else dispatch?.(removed(state).replaceSelectionWith(br.create()).scrollIntoView());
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
  lines.push(...itemsIn(below));
  const notes = [above.lastChild!.textContent, below.lastChild!.textContent].filter(Boolean).join("\n");
  const whole = slide.create(above.attrs, [above.firstChild!, ...itemsIn(above), ...lines, noteNode(notes)]);
  const at = noteAt - (spareIn(above)?.nodeSize ?? 0);
  tr.replaceWith(pos - above.nodeSize, pos + below.nodeSize, whole);
  dispatch?.(lines.length && below.firstChild!.content.size ? caret(tr, at + 1) : upTo(tr, at));
  return true;
}

export const backspace: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty) return remove(state, dispatch);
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
  if (parent === spareIn($from.node(1))) {
    // There is nothing to take, and the place stays.
    dispatch?.(upTo(state.tr, before));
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
  if (!empty) return remove(state, dispatch);
  const { parent } = $from;
  if ($from.parentOffset < parent.content.size) return false;
  const next = parent.type === note || (parent.type === title && spareIn($from.node(1))) ? null : state.doc.resolve($from.after(2)).nodeAfter;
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
  return joinUp(state, $from.index(0) + 1, dispatch && ((tr) => {
    // The caret does not move. The notes went down with the lines that came in.
    const joined = tr.doc.child($from.index(0));
    const at = parent.type === note ? $from.before(1) + joined.nodeSize - 1 - joined.lastChild!.nodeSize + 1 + $from.parentOffset : $from.pos;
    // A picture may have come to the place where one was going to write.
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(at))).scrollIntoView());
  }));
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

const { link } = schema.marks;
export interface LinkPlace { href: string; from: number; to: number }
/** The link where the caret is, also at its ends, or that has all that is selected. */
export function linkAt({ selection }: EditorState): LinkPlace | null {
  const { $from, $to } = selection;
  if (!$from.parent.inlineContent || !$from.sameParent($to)) return null;
  const all: LinkPlace[] = [];
  $from.parent.forEach((child, offset) => {
    const href = link.isInSet(child.marks)?.attrs.href as string | undefined;
    if (!href) return;
    const from = $from.start() + offset;
    const last = all.at(-1);
    if (last?.to === from && last.href === href) last.to += child.nodeSize;
    else all.push({ href, from, to: from + child.nodeSize });
  });
  // Between two of them, the one that comes.
  return all.findLast(({ from, to }) => from <= $from.pos && to >= $to.pos) ?? null;
}
/** Titles and lines have links, and notes do not. */
export const canLink = (state: EditorState): boolean => !pictureIn(state) && (isWide(state) || (state.selection.$from.parent.inlineContent && state.selection.$from.parent.type !== note));
/** `text` is what it says, when it is not what is there. Without an address the link goes and its text stays. */
export const setLink = (href: string | null, text?: string): Command => (state, dispatch) => {
  if (!canLink(state)) return false;
  const { from, to } = linkAt(state) ?? state.selection;
  const { tr } = state;
  if (!href) {
    dispatch?.(tr.removeMark(from, to, link).setMeta(APART, true));
    return true;
  }
  if (from === to && !text) return false;
  const same = text === undefined || state.doc.textBetween(from, to, " ", " ") === text;
  const end = same ? to : from + text.length;
  if (!same) tr.replaceWith(from, to, schema.text(text, from === to ? state.storedMarks ?? state.doc.resolve(from).marks() : state.doc.resolve(from + 1).marks()));
  tr.addMark(from, end, link.create({ href }));
  dispatch?.((isWide(state) ? tr : tr.setSelection(TextSelection.create(tr.doc, end))).setMeta(APART, true).scrollIntoView());
  return true;
};
/** One address and nothing more. */
export const addressIn = (text: string): string | null => {
  const only = text.trim();
  return /^(?:https?:\/\/|www\.|mailto:)[^\s<>"]+$/i.test(only) ? (/^www\./i.test(only) ? `https://${only}` : only) : null;
};
/** An address just written before the caret becomes a link. It is undone by itself. */
export function linkFromTyping(state: EditorState, at = state.selection.from): Transaction | null {
  const $at = state.doc.resolve(at);
  if ($at.parent.type === note || !$at.parent.inlineContent) return null;
  const before = $at.parent.textBetween(0, $at.parentOffset, " ", " ");
  const word = /(?:^|[\s([{"“'¿¡])((?:https?:\/\/|www\.)[^\s<>"“”]+)$/i.exec(before)?.[1];
  if (!word) return null;
  // What ends the phrase is not of the address, but a parenthesis that it opened is.
  let found = word;
  while (/[.,;:!?'’\]}]$/.test(found) || (found.endsWith(")") && !found.includes("("))) found = found.slice(0, -1);
  const href = addressIn(found);
  if (!href || !/[\p{L}\d]\.[\p{L}\d]|\/\/localhost/iu.test(found)) return null;
  const from = $at.start() + before.length - word.length;
  return state.doc.rangeHasMark(from, from + found.length, link) ? null : state.tr.addMark(from, from + found.length, link.create({ href })).setMeta(APART, true);
}

/** Text from anywhere: lines go in as lines, and after an empty line there is another slide. */
export const pasteText = (state: EditorState, text: string): Transaction | null => paste(state, { slides: parseText(text) }, text);

/** Slides from the clipboard. `text` is the same without any style, for a note and for the spaces around a word. */
export function paste(state: EditorState, { slides, joins: [joinsTop, joinsLow] = [false, false] }: Pasted, text: string): Transaction | null {
  const shown = pictureIn(state);
  const tr = shown ? caret(state.tr.insert(shown.pos + 1, line.create({ id: newLineId() })), shown.pos + 2) : removed(state);
  const { $from } = tr.selection;
  const { parent } = $from;
  // eslint-disable-next-line no-control-regex
  if (parent.type === note) return text.trim() ? tr.insertText(text.replace(/\r\n?|\v/g, "\n").replace(/[\u0000-\u0008\u000c-\u001f]/g, "").trimEnd()).scrollIntoView() : null;
  if (!slides.length) return null;
  const { node, pos } = slideAt($from);
  const isRow = (item: PlainLine | undefined) => item !== undefined && (item.picture !== undefined || item.text.includes("\t"));
  const runs = (item: PlainLine): Run[] => item.runs ?? [{ text: item.text }];
  const asLine = (item: PlainLine) => (item.picture === undefined ? lineNode(runs(item), item.list, item.level) : pictureNode(0, item.picture));
  const asSlide = (item: PlainSlide): Node => {
    // A table that comes alone has no title, nor does a picture.
    const [head, rest] = item.title || isRow(item.lines[0]) || !item.lines.length ? [item.title ?? [], item.lines] : [runs(item.lines[0]), item.lines.slice(1)];
    return slide.create({ id: 0 }, [title.create(null, inline(head)), ...rest.map(asLine), noteNode(item.notes)]);
  };
  const [first, ...others] = slides;

  if (first.title && (others.length || first.lines.length || first.notes)) {
    // They have titles of their own, so they are slides, and none of them breaks this one.
    const whole = slides.map(asSlide);
    const bare = isBare(node);
    if (bare) whole[0] = slide.create(node.attrs, whole[0].content);
    const at = bare ? pos : pos + node.nodeSize;
    tr.replaceWith(at, pos + node.nodeSize, whole);
    return upTo(tr, at + whole.reduce((sum, item) => sum + item.nodeSize, 0) - 1 - whole.at(-1)!.lastChild!.nodeSize);
  }
  const lines = [...(first.title ? [{ text: "", runs: first.title, list: "none", level: 0 } satisfies PlainLine] : []), ...first.lines];
  if (!others.length && lines.length === 1 && !first.notes && !(parent.type === title && isRow(lines[0])) && lines[0].picture === undefined) {
    const [only] = lines;
    // Inside a text it is only more text, with the spaces it had.
    const inside = parent.content.size > 0;
    const flat = (value: string) => (parent.type === title ? value.replace(/[\r\n\v\t]+/g, " ") : value.replace(/[\r\n]+/g, only.runs ? "\v" : " "));
    const plain = text.replace(/[\r\n\v]+$/, "");
    const pieces = only.runs ? only.runs.map((run) => ({ ...run, text: flat(run.text) })) : [{ text: flat(inside ? plain : only.text).replace(/\v/g, " ") }];
    if (only.runs && inside && pieces.length) {
      if (/^[ \u00a0]/.test(plain) && !/^\s/.test(pieces[0].text)) pieces[0].text = ` ${pieces[0].text}`;
      if (/[ \u00a0]$/.test(plain) && !/\s$/.test(pieces.at(-1)!.text)) pieces.at(-1)!.text += " ";
    }
    if (!pieces.some((piece) => piece.text)) return null;
    // Without a style of its own it takes the one around it.
    const around = $from.marks().find(({ type }) => type === schema.marks.look)?.attrs.key as string | undefined;
    if (pieces.every((piece) => !piece.bold && !piece.italic && !piece.link && !piece.look) && !joinsTop) tr.insertText(pieces.map((piece) => piece.text).join(""));
    else tr.insert($from.pos, inline(joinsTop ? pieces : pieces.map((piece) => ({ ...piece, look: piece.look ?? around }))));
    if (only.list !== "none" && parent.type === line && !inside) tr.setNodeMarkup($from.before(2), undefined, { ...parent.attrs, list: only.list, level: only.level });
    return tr.scrollIntoView();
  }

  const at = $from.index(1);
  const before = parent.content.cut(0, $from.parentOffset);
  const after = parent.content.cut($from.parentOffset);
  const children = node.children.slice(0, at);
  // An empty place takes the first line. Otherwise the text is split around what comes in.
  const start = (): Fragment => Fragment.from(inline(runs(lines.shift()!)));
  const joinsFirst = joinsTop && lines.length > 0 && lines[0].picture === undefined;
  if (parent.type === title) children.push(title.create(null, joinsFirst ? before.append(start()) : before.size || !lines.length || isRow(lines[0]) ? before : start()));
  else if (before.size) children.push(line.create(parent.attrs, joinsFirst ? before.append(start()) : before));
  children.push(...lines.map(asLine));
  const spare = spareIn(node);
  const below = node.children.slice(at + 1).filter((child) => isItem(child) && child !== spare);
  const own = node.lastChild!.textContent;
  // The text after the caret takes its notes with it, when it goes on with what comes in.
  const goes = joinsLow && others.length > 0;
  const notes = [goes ? "" : own, first.notes].filter(Boolean).join("\n");
  const made = others.map(asSlide);
  // What was below stays with the last thing that came in.
  const last = made.pop();
  const items = last ? last.children.slice(0, -1) : children;
  const size = (nodes: readonly Node[]) => nodes.reduce((sum, child) => sum + child.nodeSize, 0);
  let end = size(items);
  const final = items.at(-1)!;
  if (after.size && joinsLow && !final.isLeaf) {
    items[items.length - 1] = final.copy(final.content.append(after));
    end -= 1;
  } else if (after.size) items.push(line.create({ id: before.size || parent.type === title ? newLineId() : parent.attrs.id }, after));
  items.push(...below, last ? (goes ? noteNode([last.lastChild!.textContent, own].filter(Boolean).join("\n")) : last.lastChild!) : noteNode(notes));
  const whole = last ? [slide.create(node.attrs, [...children, noteNode(notes)]), ...made, slide.create({ id: 0 }, items)] : [slide.create(node.attrs, items)];
  tr.replaceWith(pos, pos + node.nodeSize, whole);
  return upTo(tr, pos + size(whole.slice(0, -1)) + 1 + end);
}
