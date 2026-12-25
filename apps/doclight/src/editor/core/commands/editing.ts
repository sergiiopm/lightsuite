/** Enter, Backspace, Delete and Tab with Word's behavior on flat paragraphs. */
import {
  chainCommands, joinBackward, joinForward, selectNodeBackward, selectNodeForward,
} from "@tiptap/pm/commands";
import { undoInputRule } from "@tiptap/pm/inputrules";
import { NodeSelection, TextSelection, type Command } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";
import { CellSelection, deleteCellSelection, goToNextCell, isInTable } from "@tiptap/pm/tables";
import { acrossMarkers, clearSelection, controlAt, enterInControl, pastMarkers, stopAtControl } from "./controls";
import { changeListLevel, removeList } from "./lists";
import { addRow } from "./tables";
import {
  CLEARED_PARAGRAPH, activeMarks, currentParagraph, cursorNear, insertInline, leaveObject, resolverOf, selectedParagraphs, setAttrs, withoutContentMarks,
  deleteText, dropEmptyField, isSelectedBlock,
} from "./util";
import { partsAfter } from "../parts";
import { marksToRunProps } from "../props";
import { formatOnly } from "../track/change";

/** Enter on an empty list item goes up a level and finally leaves the list. */
export const exitEmptyListItem: Command = (state, dispatch, view) => {
  const paragraph = currentParagraph(state);
  if (!paragraph || !state.selection.empty || paragraph.node.content.size > 0) return false;
  const item = resolverOf(state).numberingOf(paragraph.node.attrs);
  if (!item) return false;
  return (item.level > 0 ? changeListLevel(-1) : removeList)(state, dispatch, view);
};

export const splitParagraph: Command = (state, dispatch) => {
  const { tr } = state;
  const marks = withoutContentMarks(activeMarks(state));
  if (state.selection instanceof CellSelection) return false;
  if (isSelectedBlock(state.selection)) {
    const { from } = state.selection;
    tr.insert(from, state.schema.nodes.paragraph.create());
    dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, from + 2)).scrollIntoView());
    return true;
  }
  const isUneven = state.selection.$from.depth !== state.selection.$to.depth;
  clearSelection(leaveObject(tr, "enter"));
  if (isUneven && tr.docChanged && partsAfter(state, tr).settings.trackChanges) {
    // Text and part of a table: the deletion can be tracked, but not together with the new paragraph.
    dispatch?.(tr.scrollIntoView());
    return true;
  }
  if (!tr.selection.$from.parent.isTextblock || !canSplit(tr.doc, tr.selection.from)) return false;
  if (!dispatch) return true;
  if (enterInControl(tr, marks)) {
    dispatch(tr.scrollIntoView());
    return true;
  }
  const { $from } = tr.selection;
  if ($from.parent.type.name !== "paragraph") {
    // Inside a field: the split leaves it first.
    let depth = $from.depth;
    while (depth > 0 && $from.node(depth).type.name !== "paragraph") depth -= 1;
    tr.setSelection(TextSelection.create(tr.doc, $from.after(depth + 1)));
  }
  const $pos = tr.selection.$from;
  const { attrs } = $pos.parent;
  const { sheet } = resolverOf(state);
  const atEnd = $pos.parentOffset === $pos.parent.content.size && $pos.parent.content.size > 0;
  const next = atEnd ? sheet.styles[attrs.styleId ?? sheet.defaultParagraphStyle]?.next : undefined;
  const styleId = attrs.styleId ?? sheet.defaultParagraphStyle;
  const following: Record<string, unknown> = next && next !== styleId && sheet.styles[next]
    ? { ...attrs, ...CLEARED_PARAGRAPH, rawPPr: null, markRun: null, styleId: next === sheet.defaultParagraphStyle ? null : next }
    : { ...attrs, pageBreakBefore: $pos.parentOffset === 0 ? attrs.pageBreakBefore : null };
  const first = $pos.before();
  tr.split($pos.pos, 1, [{ type: $pos.parent.type, attrs: following }]);
  // The section end and the tracked state belong to the original mark, which is now the second one. A change of format is of both.
  const run = marksToRunProps(marks);
  setAttrs(tr, first, { sectionId: null, change: formatOnly(attrs.change), ...(Object.keys(run).length && { markRun: run }) });
  if (following.styleId === attrs.styleId) tr.setStoredMarks(marks);
  dispatch(tr.scrollIntoView());
  return true;
};

export const enter: Command = chainCommands(exitEmptyListItem, splitParagraph);

const insertLeaf = (name: string): Command => (state, dispatch) => {
  if (!currentParagraph(state)) return false;
  dispatch?.(insertInline(state, state.tr, state.schema.nodes[name].create()));
  return true;
};
export const insertLineBreak = insertLeaf("hardBreak");

/**
 * A break between two paragraphs, as Word does: a page break has one of its own, plain, and a column
 * break starts the second. In a table or a content control, where the text cannot be parted, it is one more character.
 */
const insertBreak = (name: "pageBreak" | "columnBreak"): Command => (state, dispatch) => {
  const { tr, schema } = state;
  if (!currentParagraph(state)) return false;
  const marks = withoutContentMarks(activeMarks(state));
  // As with a section break, replacing text of several paragraphs could not be rejected.
  if (partsAfter(state, tr).settings.trackChanges && state.selection instanceof TextSelection) tr.setSelection(TextSelection.create(tr.doc, tr.selection.to));
  clearSelection(leaveObject(tr));
  let { $from } = tr.selection;
  if (!dispatch) return true;
  let inCell = false;
  for (let depth = $from.depth; depth > 0; depth -= 1) inCell ||= $from.node(depth).type.name === "tableCell";
  if (inCell || controlAt(tr) || $from.parent.type.name !== "paragraph" || !canSplit(tr.doc, $from.pos)) {
    dispatch(insertInline(state, tr, schema.nodes[name].create()));
    return true;
  }
  const run = marksToRunProps(marks);
  const markRun = Object.keys(run).length ? run : null;
  // Column breaks one after another share their paragraph.
  const isBroken = name === "columnBreak" && $from.parent.content.cut(0, $from.parentOffset).content.every((node) => node.type.name === name);
  if ($from.parentOffset > 0 && !isBroken) {
    const first = $from.before();
    const { attrs } = $from.parent;
    tr.split($from.pos, 1, [{ type: $from.parent.type, attrs: { ...attrs, pageBreakBefore: null } }]);
    setAttrs(tr, first, { sectionId: null, change: formatOnly(attrs.change), ...(markRun && { markRun }) });
    ({ $from } = tr.selection);
  }
  const node = schema.nodes[name].create(null, null, marks);
  if (name === "pageBreak") {
    const at = $from.before();
    const paragraph = schema.nodes.paragraph.create({ markRun }, node);
    tr.insert(at, paragraph).setSelection(TextSelection.create(tr.doc, at + paragraph.nodeSize + 1));
  } else tr.insert($from.pos, node);
  dispatch(tr.setStoredMarks(marks).scrollIntoView());
  return true;
};
export const insertPageBreak = insertBreak("pageBreak");
export const insertColumnBreak = insertBreak("columnBreak");
export const insertTab = insertLeaf("tab");
export const insertNoBreakHyphen = insertLeaf("noBreakHyphen");
export const insertSoftHyphen = insertLeaf("softHyphen");

/** Backspace at the start of a paragraph undoes its layout before joining it to the previous one. */
const backspaceAtStart: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const paragraph = currentParagraph(state);
  if (!empty || !paragraph || pastMarkers(state.doc, $from.pos, -1) !== paragraph.pos + 1) return false;
  const resolver = resolverOf(state);
  const { tr } = state;
  const { attrs } = paragraph.node;
  if (resolver.numberingOf(attrs)) {
    const { indentLeft } = resolver.resolveParagraph(attrs);
    return removeList(state, dispatch && ((change) => {
      if (indentLeft) setAttrs(change, paragraph.pos, { indentLeft, firstLine: 0 });
      dispatch(change);
    }), view);
  }
  if (attrs.indentLeft || attrs.firstLine) {
    setAttrs(tr, paragraph.pos, { indentLeft: null, firstLine: null });
    dispatch?.(tr);
    return true;
  }
  const $before = state.doc.resolve(paragraph.pos);
  const before = $before.nodeBefore;
  if (before?.type.name === "table") {
    // An empty paragraph after a table goes away; anything else stays, so a key press never deletes a table.
    if (paragraph.node.content.size === 0 && $before.parent.childCount > $before.index() + 1) {
      tr.delete(paragraph.pos, paragraph.pos + paragraph.node.nodeSize);
    }
    dispatch?.(cursorNear(tr, paragraph.pos - 1, -1).scrollIntoView());
    return true;
  }
  if (before?.isTextblock) {
    return joinBackward(state, dispatch && ((change) => {
      const at = change.mapping.map(paragraph.pos - before.nodeSize, -1);
      if (change.doc.nodeAt(at)?.isTextblock) setAttrs(change, at, { sectionId: attrs.sectionId });
      dispatch(change);
    }), view);
  }
  return false;
};

const deleteAtEnd: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const paragraph = currentParagraph(state);
  if (!empty || !paragraph || $from.pos !== paragraph.pos + 1 + paragraph.node.content.size) return false;
  const after = state.doc.resolve(paragraph.pos + paragraph.node.nodeSize).nodeAfter;
  if (!after?.isTextblock) return after?.type.name === "table";
  return joinForward(state, dispatch && ((change) => {
    const at = change.mapping.map(paragraph.pos, -1);
    if (change.doc.nodeAt(at)?.isTextblock) setAttrs(change, at, { sectionId: after.attrs.sectionId });
    dispatch(change);
  }), view);
};

/** Characters that may belong to a larger one, which the browser knows how to delete. */
const COMPLEX = /[\p{M}\p{Cf}\u{10000}-\u{10ffff}\ud800-\udfff\ufe00-\ufe0f\u1100-\u11ff]/u;

/** Deletes one plain character without going through the browser, for the same reason. */
export const deleteCharacter = (direction: -1 | 1): Command => (state, dispatch, view) => {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || view?.composing) return false;
  const node = direction < 0 ? selection.$from.nodeBefore : selection.$from.nodeAfter;
  if (!node?.isText) return false;
  // With the neighbours, because a mark or joiner after the character changes what is deleted.
  const { parent, parentOffset } = selection.$from;
  if (COMPLEX.test(parent.textBetween(Math.max(0, parentOffset - 2), Math.min(parent.content.size, parentOffset + 2), "", " "))) return false;
  const { head } = selection;
  if (dispatch) {
    const tr = deleteText(state.tr, Math.min(head, head + direction), Math.max(head, head + direction));
    // An emptied paragraph goes on with the formatting it had.
    if (parent.content.size === 1) tr.ensureMarks(withoutContentMarks(node.marks));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const deleteSelected: Command = (state, dispatch) => {
  if (state.selection.empty) return false;
  if (dispatch) {
    const tr = clearSelection(state.tr);
    dispatch(dropEmptyField(tr, tr.selection.from).scrollIntoView());
  }
  return true;
};

export const backspace: Command = chainCommands(
  undoInputRule, deleteCellSelection, deleteSelected,
  acrossMarkers(-1, chainCommands(backspaceAtStart, stopAtControl(-1), joinBackward, selectNodeBackward, deleteCharacter(-1))),
);
export const deleteForward: Command = chainCommands(
  deleteCellSelection, deleteSelected, acrossMarkers(1, chainCommands(stopAtControl(1), deleteAtEnd, joinForward, selectNodeForward, deleteCharacter(1))),
);

export const tab: Command = (state, dispatch, view) => {
  if (isInTable(state)) {
    return goToNextCell(1)(state, dispatch) || addRow("after")(state, dispatch, view);
  }
  const paragraphs = selectedParagraphs(state);
  const atStart = state.selection.empty && state.selection.$from.parentOffset === 0;
  const inList = paragraphs.some(({ node }) => resolverOf(state).numberingOf(node.attrs));
  if (inList && (atStart || !state.selection.empty)) {
    changeListLevel(1)(state, dispatch, view);
    return true;
  }
  return insertTab(state, dispatch, view);
};

export const shiftTab: Command = (state, dispatch, view) => {
  if (isInTable(state)) return goToNextCell(-1)(state, dispatch);
  changeListLevel(-1)(state, dispatch, view);
  return true;
};
