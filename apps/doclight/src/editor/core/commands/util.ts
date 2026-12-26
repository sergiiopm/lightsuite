import { Mark, type Attrs, type Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Selection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { ParagraphProps } from "@/model/document";
import { getParts, partsAfter, setPart } from "../parts";
import { PARAGRAPH_KEYS, runPropsToMarks } from "../props";
import { BUILT_IN_STYLES } from "../styles/defaults";
import { getResolver, type StyleResolver, type TableContext } from "../styles/resolve";
import { tableContext } from "../plugins/structure";
import { clearSelection, leaveLocked } from "./controls";
import { SKIP_LOCKS } from "./locks";

export type { Command };

export interface Located {
  node: PmNode;
  pos: number;
}

export const resolverOf = (state: EditorState): StyleResolver => getResolver(getParts(state));

/** Text blocks touched by the selection, in every range of a cell selection. */
export function selectedParagraphs(state: Pick<EditorState, "doc" | "selection">): Located[] {
  const found: Located[] = [];
  const seen = new Set<number>();
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock) return !node.isInline;
      if (!seen.has(pos)) {
        seen.add(pos);
        found.push({ node, pos });
      }
      return false;
    });
  }
  return found;
}

/** Deletes text, and the field that is left without any, which nobody would see. */
export function deleteText(tr: Transaction, from: number, to: number): Transaction {
  return dropEmptyField(tr.delete(from, to), from);
}
export function dropEmptyField(tr: Transaction, at: number): Transaction {
  const $at = tr.doc.resolve(at);
  return $at.parent.type.name === "field" && $at.parent.content.size === 0 ? deleteText(tr, $at.before(), $at.after()) : tr;
}

/** Paragraph around the cursor, also when the cursor is inside a field. */
export function paragraphDepth($pos: { depth: number; node(depth: number): PmNode }): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1) if ($pos.node(depth).isTextblock && $pos.node(depth).type.name === "paragraph") return depth;
  return -1;
}

export function currentParagraph(state: Pick<EditorState, "selection">): Located | null {
  const { $from } = state.selection;
  const depth = paragraphDepth($from);
  return depth > 0 ? { node: $from.node(depth), pos: $from.before(depth) } : null;
}

export function tableContextAt(state: EditorState, pos: number, resolver = resolverOf(state)): TableContext | null {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 1; depth -= 1) {
    if ($pos.node(depth).type.name !== "tableCell") continue;
    const table = $pos.node(depth - 2);
    return tableContext(table, $pos.before(depth) - $pos.start(depth - 2), resolver);
  }
  return null;
}

export function setAttrs(tr: Transaction, pos: number, patch: Attrs): Transaction {
  const node = tr.doc.nodeAt(pos);
  if (!node) return tr;
  const changed = Object.entries(patch).some(([key, value]) => JSON.stringify(node.attrs[key]) !== JSON.stringify(value));
  return changed ? tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch }, node.marks) : tr;
}

export const CLEARED_PARAGRAPH: Attrs = Object.fromEntries(PARAGRAPH_KEYS.map((key) => [key, null]));

/** Adds a built-in style to the document the first time a command needs it. */
export function ensureStyle(state: EditorState, tr: Transaction, id: string): string {
  const { styles } = partsAfter(state, tr).styles;
  if (styles[id]) return id;
  const builtIn = BUILT_IN_STYLES[id];
  if (!builtIn) return id;
  // The document may have the same style under a localized id ("Ttulo1", name "heading 1").
  const name = builtIn.name.toLowerCase();
  const existing = Object.values(styles).find((style) => style.type === builtIn.type && style.name.toLowerCase() === name);
  if (existing) return existing.id;
  let { basedOn, next } = builtIn;
  if (basedOn) {
    basedOn = basedOn === "Normal" ? partsAfter(state, tr).styles.defaultParagraphStyle : ensureStyle(state, tr, basedOn);
  }
  if (next === "Normal") next = partsAfter(state, tr).styles.defaultParagraphStyle;
  setPart(state, tr, ["styles", "styles", id], { ...builtIn, basedOn, next, dirty: true });
  return id;
}

export function createParagraph(state: EditorState, attrs: Attrs = {}, content?: PmNode | PmNode[]): PmNode {
  return state.schema.nodes.paragraph.create(attrs, content);
}

/** Nodes that are not part of the text around them: references to notes, bookmarks and what is kept as XML. */
const SILENT = new Set(["footnoteRef", "endnoteRef", "rawInline", "bookmarkStart", "bookmarkEnd"]);

/**
 * Formatting for what is typed next to a note mark or after a link, which must not take theirs: that of
 * the nearest text. Null when the usual one is right.
 */
export function typingMarks(state: Pick<EditorState, "selection" | "doc">, hyperlink: () => string | undefined): readonly Mark[] | null {
  const { $from, empty } = state.selection;
  const { parent } = $from;
  if (!empty || !parent.isTextblock || parent.type.name !== "paragraph" || !parent.content.size) return null;
  const usual = $from.marks();
  const beside = $from.nodeBefore ?? $from.nodeAfter!;
  let marks = usual;
  if (SILENT.has(beside.type.name)) {
    let source: PmNode | null = null;
    for (let index = $from.index() - 1; index >= 0 && !source; index -= 1) if (!SILENT.has(parent.child(index).type.name)) source = parent.child(index);
    for (let index = $from.index(); index < parent.childCount && !source; index += 1) if (!SILENT.has(parent.child(index).type.name)) source = parent.child(index);
    marks = source ? withoutContentMarks(source.marks) : runPropsToMarks(parent.type.schema, parent.attrs.markRun ?? {});
    if (source && isLinked(source)) marks = withoutLinkStyle(marks, hyperlink());
    for (const mark of usual) if (CONTENT_MARKS.includes(mark.type.name)) marks = mark.addToSet(marks);
  } else if (isLinked(beside) && !usual.some((mark) => mark.type.name === "link")) {
    marks = withoutLinkStyle(usual, hyperlink());
  }
  return Mark.sameSet(marks, usual) ? null : marks;
}
const isLinked = (node: PmNode) => node.marks.some((mark) => mark.type.name === "link");
const withoutLinkStyle = (marks: readonly Mark[], hyperlinkId: string | undefined) =>
  marks.filter((mark) => !(hyperlinkId && mark.type.name === "charStyle" && mark.attrs.styleId === hyperlinkId));

/** Drawn in its own place and not in the line that holds it. */
const isFloating = ({ attrs }: PmNode) =>
  Boolean(attrs.anchor) || /<wp:anchor\b|<v:\w+\b[^>]*\sstyle="[^"]*position:absolute(?![\s\S]*<wp:inline\b)/.test(String(attrs.xml ?? ""));

/** Block kept as the file has it, with nothing to write in. */
export const isSelectedBlock = (selection: Selection): selection is NodeSelection =>
  selection instanceof NodeSelection && selection.node.isBlock && selection.node.isAtom;

/**
 * Where typing goes when it must not touch what is there: beside a selected object instead of replacing
 * it, and out of a field when the cursor is at one of its ends, as updating it would lose the text.
 * As in Word, what is typed goes before an object in the line and after a floating one, and Enter before both.
 * A block has no text beside it, and gets a paragraph.
 */
export function leaveObject(tr: Transaction, what: "insert" | "type" | "enter" = "insert"): Transaction {
  const { selection } = tr;
  if (isSelectedBlock(selection)) {
    const at = what === "insert" ? selection.to : selection.from;
    return tr.insert(at, tr.doc.type.schema.nodes.paragraph.create()).setSelection(TextSelection.create(tr.doc, at + 1));
  }
  if (selection instanceof NodeSelection && selection.node.isInline) {
    const isBefore = what === "enter" || (what === "type" && !isFloating(selection.node));
    return tr.setSelection(TextSelection.create(tr.doc, isBefore ? selection.from : selection.to));
  }
  const { $from, empty } = selection;
  if (!empty || $from.parent.type.name !== "field") return tr;
  const { storedMarks } = tr;
  if ($from.parentOffset === $from.parent.content.size) tr.setSelection(TextSelection.create(tr.doc, $from.after()));
  else if ($from.parentOffset === 0) tr.setSelection(TextSelection.create(tr.doc, $from.before()));
  else return tr;
  return tr.setStoredMarks(storedMarks);
}

/** Marks for text typed at the cursor. */
export function activeMarks(state: Pick<EditorState, "selection" | "storedMarks">): readonly Mark[] {
  return state.storedMarks ?? state.selection.$from.marks();
}

export const CONTENT_MARKS = ["link", "comment", "insertion", "deletion", "formatChange"];
export const withoutContentMarks = (marks: readonly Mark[]) => marks.filter((mark) => !CONTENT_MARKS.includes(mark.type.name));

/** Inserts an inline node with the formatting at the cursor and leaves the cursor after it, so typing goes on. */
export function insertInline(state: EditorState, tr: Transaction, node: PmNode): Transaction {
  const marks = withoutContentMarks(activeMarks(state));
  if (tr.selection instanceof TextSelection) clearSelection(tr);
  const { from } = leaveLocked(leaveObject(tr)).selection;
  const steps = tr.steps.length;
  tr.replaceSelectionWith(node.mark(marks), false);
  const at = tr.mapping.slice(steps).map(from, -1);
  if (tr.doc.nodeAt(at)?.type === node.type) tr.setSelection(TextSelection.create(tr.doc, at + tr.doc.nodeAt(at)!.nodeSize));
  return tr.setStoredMarks(marks).scrollIntoView();
}

export function cursorNear(tr: Transaction, pos: number, bias = 1): Transaction {
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), bias));
}

/** Runs several commands as one transaction, so they are one undo step. Stops at the first that does not apply. */
export function batch(...commands: Command[]): Command {
  return (state, dispatch, view) => {
    const tr = state.tr;
    let current = state;
    for (const command of commands) {
      const applied = command(current, (step) => {
        for (const item of step.steps) tr.step(item);
        if (step.selectionSet) {
          tr.setSelection(step.selection.getBookmark().resolve(tr.doc));
        }
        if (step.getMeta(SKIP_LOCKS)) tr.setMeta(SKIP_LOCKS, true);
        if (step.storedMarksSet) tr.setStoredMarks(step.storedMarks);
        current = current.apply(step);
      }, view);
      if (!applied) return false;
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

export type ParagraphPatch = { [K in keyof ParagraphProps]?: ParagraphProps[K] | null };
