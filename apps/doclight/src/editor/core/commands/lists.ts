/** Lists are a reference on flat paragraphs; the definitions live in `parts.numbering`. */
import type { Command, EditorState, Transaction } from "@tiptap/pm/state";
import type { DocumentParts, NumberingLevel, NumberingList } from "@/model/document";
import { nextId, partsAfter, setPart } from "../parts";
import { NO_NUMBERING } from "../props";
import { createListLevels, type ListKind } from "../styles/defaults";
import type { ListItem } from "../numbering/counter";
import { getResolver } from "../styles/resolve";
import { ensureStyle, resolverOf, selectedParagraphs, setAttrs, type Located } from "./util";

export function listKindOf(parts: Pick<DocumentParts, "numbering">, item: ListItem | null): ListKind | null {
  const list = item && parts.numbering.lists[item.numId];
  if (!list) return null;
  if (list.levels[item.level]?.format === "bullet") return "bullet";
  return list.levels[1]?.text.includes("%1") ? "outline" : "decimal";
}

/** Adds a list definition and returns its id. */
export function addList(state: EditorState, tr: Transaction, levels: NumberingLevel[], abstractId?: string): string {
  const { lists } = partsAfter(state, tr).numbering;
  const numId = nextId(Object.keys(lists));
  const list: NumberingList = {
    abstractId: abstractId ?? nextId(Object.values(lists).map((item) => item.abstractId), 0),
    levels,
    dirty: true,
  };
  setPart(state, tr, ["numbering", "lists", numId], list);
  return numId;
}

/** Whether removing the attribute is enough, or the style brings a list of its own. */
function withoutList(state: EditorState, paragraph: Located) {
  const resolver = resolverOf(state);
  const style = resolver.style(resolver.paragraphStyleId(paragraph.node.attrs));
  const isListStyle = resolver.sheet.styles[paragraph.node.attrs.styleId]?.name.toLowerCase() === "list paragraph";
  return {
    numbering: style.paragraph.numbering ? { numId: NO_NUMBERING, level: 0 } : null,
    ...(isListStyle && { styleId: null }),
  };
}

function putInList(state: EditorState, tr: Transaction, paragraph: Located, item: ListItem) {
  const { attrs } = paragraph.node;
  const isBody = resolverOf(state).paragraphStyleId(attrs) === resolverOf(state).sheet.defaultParagraphStyle;
  setAttrs(tr, paragraph.pos, {
    numbering: item, indentLeft: null, firstLine: null,
    ...(isBody && { styleId: ensureStyle(state, tr, "ListParagraph") }),
  });
}

/** The nearest list paragraph before or after, with nothing but the selection in between. */
function adjacentList(state: EditorState, paragraphs: Located[], direction: -1 | 1): ListItem | null {
  const edge = direction < 0 ? paragraphs[0] : paragraphs[paragraphs.length - 1];
  const $pos = state.doc.resolve(edge.pos);
  const sibling = $pos.parent.maybeChild($pos.index() + direction);
  return sibling?.isTextblock ? resolverOf(state).numberingOf(sibling.attrs) : null;
}

export function toggleList(kind: ListKind): Command {
  return (state, dispatch) => {
    const paragraphs = selectedParagraphs(state);
    if (!paragraphs.length) return false;
    if (!dispatch) return true;
    const { tr } = state;
    const parts = partsAfter(state, tr);
    const resolver = resolverOf(state);
    const items = paragraphs.map(({ node }) => resolver.numberingOf(node.attrs));
    if (items.every((item) => listKindOf(parts, item) === kind)) {
      for (const paragraph of paragraphs) setAttrs(tr, paragraph.pos, withoutList(state, paragraph));
    } else {
      const neighbour = [adjacentList(state, paragraphs, -1), adjacentList(state, paragraphs, 1)]
        .find((item) => listKindOf(parts, item && { ...item, level: 0 }) === kind);
      const numId = neighbour?.numId ?? addList(state, tr, createListLevels(kind));
      paragraphs.forEach((paragraph, index) => putInList(state, tr, paragraph, { numId, level: items[index]?.level ?? 0 }));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Puts the selection in an existing or new list with the given levels. */
export function applyList(list: { numId: string } | { levels: NumberingLevel[] }): Command {
  return (state, dispatch) => {
    const paragraphs = selectedParagraphs(state);
    if (!paragraphs.length) return false;
    if ("numId" in list && !partsAfter(state, state.tr).numbering.lists[list.numId]) return false;
    if (dispatch) {
      const { tr } = state;
      const numId = "numId" in list ? list.numId : addList(state, tr, list.levels);
      for (const paragraph of paragraphs) {
        putInList(state, tr, paragraph, { numId, level: resolverOf(state).numberingOf(paragraph.node.attrs)?.level ?? 0 });
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

export const removeList: Command = (state, dispatch) => {
  const resolver = resolverOf(state);
  const paragraphs = selectedParagraphs(state).filter(({ node }) => resolver.numberingOf(node.attrs));
  if (!paragraphs.length) return false;
  if (dispatch) {
    const { tr } = state;
    for (const paragraph of paragraphs) setAttrs(tr, paragraph.pos, withoutList(state, paragraph));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** Some lists only define their first levels. Without the one asked for, the item would have no number. */
function ensureLevel(state: EditorState, tr: Transaction, numId: string, level: number) {
  const parts = partsAfter(state, tr);
  const list = parts.numbering.lists[numId];
  const last = list?.levels.at(-1);
  if (!last || list.levels[level]) return;
  const count = list.levels.length;
  const defaults = createListLevels(listKindOf(parts, { numId, level: 0 }) ?? "decimal");
  const shift = (last.paragraph?.indentLeft ?? 0) - (defaults[count - 1].paragraph?.indentLeft ?? 0);
  const added = defaults.slice(count, 9).map((item) => ({
    ...item,
    text: item.format !== "bullet" && last.text.endsWith(")") ? item.text.replace(/\.$/, ")") : item.text,
    paragraph: { ...item.paragraph, indentLeft: (item.paragraph?.indentLeft ?? 0) + shift },
  }));
  setPart(state, tr, ["numbering", "lists", numId], { ...list, levels: [...list.levels, ...added], dirty: true });
}

export function changeListLevel(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const resolver = resolverOf(state);
    const items = selectedParagraphs(state).flatMap((paragraph) => {
      const item = resolver.numberingOf(paragraph.node.attrs);
      return item ? [{ paragraph, item }] : [];
    });
    if (!items.length) return false;
    const { tr } = state;
    for (const { paragraph, item } of items) {
      const level = Math.max(0, Math.min(8, item.level + direction));
      if (level === item.level) continue;
      ensureLevel(state, tr, item.numId, level);
      setAttrs(tr, paragraph.pos, { numbering: { numId: item.numId, level }, indentLeft: null, firstLine: null });
    }
    if (!tr.docChanged) return false;
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Moves this item and the ones after it in the same list to another list id. */
function renumberFrom(state: EditorState, tr: Transaction, start: Located, from: ListItem, to: string) {
  const resolver = getResolver(partsAfter(state, state.tr));
  state.doc.nodesBetween(start.pos, state.doc.content.size, (node, pos) => {
    if (!node.isTextblock) return !node.isInline;
    if (pos < start.pos) return false;
    const item = resolver.numberingOf(node.attrs);
    if (item?.numId === from.numId) setAttrs(tr, pos, { numbering: { numId: to, level: item.level } });
    return false;
  });
}

/** Starts counting again at `value` from the current item. */
export function restartNumbering(value = 1): Command {
  return (state, dispatch) => {
    const paragraph = selectedParagraphs(state)[0];
    const item = paragraph && resolverOf(state).numberingOf(paragraph.node.attrs);
    if (!item) return false;
    if (dispatch) {
      const { tr } = state;
      const list = partsAfter(state, tr).numbering.lists[item.numId];
      if (!list) return false;
      const levels = list.levels.map((level, index) => ({ ...level, startOverride: index === item.level ? value : level.start }));
      renumberFrom(state, tr, paragraph, item, addList(state, tr, levels, list.abstractId));
      dispatch(tr);
    }
    return true;
  };
}

/** Joins the current list to the previous one of the same kind. */
export const continueNumbering: Command = (state, dispatch) => {
  const paragraph = selectedParagraphs(state)[0];
  const resolver = resolverOf(state);
  const item = paragraph && resolver.numberingOf(paragraph.node.attrs);
  if (!item) return false;
  const parts = partsAfter(state, state.tr);
  const kind = listKindOf(parts, item);
  let previous: ListItem | null = null;
  state.doc.nodesBetween(0, paragraph.pos, (node, pos) => {
    if (!node.isTextblock) return !node.isInline;
    const other = pos < paragraph.pos ? resolver.numberingOf(node.attrs) : null;
    if (other && other.numId !== item.numId && listKindOf(parts, other) === kind) previous = other;
    return false;
  });
  if (!previous) return false;
  if (dispatch) {
    const { tr } = state;
    renumberFrom(state, tr, paragraph, item, (previous as ListItem).numId);
    dispatch(tr);
  }
  return true;
};

/** Changes how one level looks, for every paragraph of the list. */
export function modifyListLevel(numId: string, level: number, patch: Partial<NumberingLevel>): Command {
  return (state, dispatch) => {
    const list = partsAfter(state, state.tr).numbering.lists[numId];
    if (!list?.levels[level]) return false;
    dispatch?.(setPart(state, state.tr, ["numbering", "lists", numId], {
      ...list, dirty: true,
      levels: list.levels.map((current, index) => (index === level ? { ...current, ...patch } : current)),
    }));
    return true;
  };
}
