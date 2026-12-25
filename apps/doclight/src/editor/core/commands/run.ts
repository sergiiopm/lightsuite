/** Character formatting. */
import type { Mark, Node as PmNode } from "@tiptap/pm/model";
import { TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { RunProps } from "@/model/document";
import {
  FORMAT_MARKS, TOGGLE_KEYS, charStyleOf, isRunKey, marksToRunProps, runKeyToMarkAttrs, type RunKey, type ToggleKey,
} from "../props";
import type { StyleResolver, TableContext } from "../styles/resolve";
import {
  activeMarks, currentParagraph, ensureStyle, resolverOf, selectedParagraphs, setAttrs, tableContextAt, type Located,
} from "./util";

export type RunPatch = { [K in keyof RunProps]?: RunProps[K] | null };

const TOGGLES = new Set<string>(TOGGLE_KEYS);

export interface RunSpan {
  node: PmNode;
  from: number;
  to: number;
  paragraph: Located;
}

/** Inline leaves in the selection, clipped to it. */
export function selectedRuns(state: Pick<EditorState, "doc" | "selection">): RunSpan[] {
  const spans: RunSpan[] = [];
  for (const { $from, $to } of state.selection.ranges) {
    let paragraph: Located | null = null;
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (node.isTextblock) paragraph = { node, pos };
      if (node.isInline && node.isLeaf && paragraph) {
        const from = Math.max(pos, $from.pos);
        const to = Math.min(pos + node.nodeSize, $to.pos);
        if (to > from) spans.push({ node, from, to, paragraph });
      }
    });
  }
  return spans;
}

/** Paragraphs whose mark is inside the selection, or that are selected in full. */
function selectedMarks(state: EditorState): Located[] {
  const { from, to, empty } = state.selection;
  return selectedParagraphs(state).filter(({ node, pos }) => {
    if (node.content.size === 0) return true;
    if (empty) return false;
    return to > pos + 1 + node.content.size || (from <= pos + 1 && to >= pos + 1 + node.content.size);
  });
}

function patchRunProps(run: RunProps | null, patch: RunPatch): RunProps | null {
  const next: Record<string, unknown> = { ...run };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  return Object.keys(next).length ? (next as RunProps) : null;
}

/**
 * A toggle needs direct formatting only when it differs from what the style already
 * gives, so "bold off" on normal text leaves nothing behind.
 */
function toggleNeedsMark(
  resolver: StyleResolver, paragraph: PmNode, marks: readonly Mark[], table: TableContext | null, key: ToggleKey, value: boolean,
): boolean {
  return Boolean(resolver.resolveRun(paragraph.attrs, {}, charStyleOf(marks), table)[key]) !== value;
}

function patchMarks(state: EditorState, marks: readonly Mark[], patch: RunPatch, paragraph: PmNode, table: TableContext | null) {
  const resolver = resolverOf(state);
  let next = marks;
  for (const [key, value] of Object.entries(patch) as [RunKey, unknown][]) {
    const type = state.schema.marks[key];
    next = type.removeFromSet(next);
    if (value === null || value === undefined) continue;
    if (TOGGLES.has(key) && !toggleNeedsMark(resolver, paragraph, marks, table, key as ToggleKey, Boolean(value))) continue;
    next = type.create(runKeyToMarkAttrs(key, value)).addToSet(next);
  }
  return next;
}

/** `null` removes the direct formatting, leaving what the style says. */
export function setRun(patch: RunPatch): Command {
  return (state, dispatch) => {
    const { tr, schema, selection } = state;
    const keys = Object.keys(patch) as RunKey[];
    if (!keys.length) return false;
    if (!dispatch) return true;
    if (selection.empty) {
      const paragraph = currentParagraph(state);
      if (!paragraph) return false;
      const table = tableContextAt(state, selection.from);
      if (paragraph.node.content.size === 0) {
        setAttrs(tr, paragraph.pos, { markRun: patchRunProps(paragraph.node.attrs.markRun, patch) });
      }
      tr.setStoredMarks(patchMarks(state, activeMarks(state), patch, paragraph.node, table));
      dispatch(tr);
      return true;
    }
    const resolver = resolverOf(state);
    const tables = new Map<PmNode, TableContext | null>();
    for (const span of selectedRuns(state)) {
      if (!tables.has(span.paragraph.node)) tables.set(span.paragraph.node, tableContextAt(state, span.from, resolver));
      const table = tables.get(span.paragraph.node)!;
      for (const key of keys) {
        const type = schema.marks[key];
        const value = patch[key];
        const keep = value !== null && value !== undefined && (!TOGGLES.has(key) ||
          toggleNeedsMark(resolver, span.paragraph.node, span.node.marks, table, key as ToggleKey, Boolean(value)));
        if (keep) tr.addMark(span.from, span.to, type.create(runKeyToMarkAttrs(key, value)));
        else if (type.isInSet(span.node.marks)) tr.removeMark(span.from, span.to, type);
      }
    }
    for (const { node, pos } of selectedMarks(state)) {
      setAttrs(tr, pos, { markRun: patchRunProps(node.attrs.markRun, patch) });
    }
    dispatch(tr);
    return true;
  };
}

/** Whether every selected character has the property on. */
export function isRunActive(state: EditorState, key: ToggleKey | "underline"): boolean {
  const resolver = resolverOf(state);
  const isOn = (run: RunProps) => (key === "underline" ? Boolean(run.underline && run.underline.style !== "none") : Boolean(run[key]));
  if (state.selection.empty) {
    const paragraph = currentParagraph(state);
    if (!paragraph) return false;
    return isOn(resolver.resolveMarks(paragraph.node.attrs, activeMarks(state), tableContextAt(state, state.selection.from)));
  }
  const runs = selectedRuns(state);
  return runs.length > 0 && runs.every((run) =>
    isOn(resolver.resolveMarks(run.paragraph.node.attrs, run.node.marks, tableContextAt(state, run.from, resolver))));
}

export function toggleRun(key: ToggleKey | "underline"): Command {
  return (state, dispatch) => {
    const active = isRunActive(state, key);
    if (key === "underline") {
      const paragraph = currentParagraph(state) ?? selectedParagraphs(state)[0];
      if (!paragraph) return false;
      const styled = resolverOf(state).resolveRun(paragraph.node.attrs, {}, charStyleOf(activeMarks(state))).underline;
      return setRun({ underline: active ? (styled ? { style: "none" } : null) : { style: "single" } })(state, dispatch);
    }
    return setRun({ [key]: !active })(state, dispatch);
  };
}

export const toggleVertAlign = (value: "superscript" | "subscript"): Command => (state, dispatch) => {
  const runs = selectedRuns(state);
  const marks = runs.length ? runs.map((run) => run.node.marks) : [activeMarks(state)];
  const active = marks.every((set) => marksToRunProps(set).vertAlign === value);
  return setRun({ vertAlign: active ? null : value })(state, dispatch);
};

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

/** Grow or shrink font, following the sizes of Word's list. Each run keeps its own size. */
export function stepFontSize(direction: 1 | -1): Command {
  const step = (halfPoints: number) => {
    const size = halfPoints / 2;
    if (size >= 72) return Math.max(144, (Math.floor(size / 10) + direction) * 20);
    if (size < 8 || (size === 8 && direction < 0)) return Math.max(2, (size + direction) * 2);
    const next = direction > 0 ? SIZES.find((value) => value > size) : SIZES.filter((value) => value < size).at(-1);
    return (next ?? size) * 2;
  };
  return (state, dispatch) => {
    const resolver = resolverOf(state);
    if (state.selection.empty) {
      const paragraph = currentParagraph(state);
      if (!paragraph) return false;
      const size = resolver.resolveMarks(paragraph.node.attrs, activeMarks(state)).size ?? 20;
      return setRun({ size: step(size) })(state, dispatch);
    }
    if (!dispatch) return true;
    const { tr } = state;
    for (const run of selectedRuns(state)) {
      const size = resolver.resolveMarks(run.paragraph.node.attrs, run.node.marks, tableContextAt(state, run.from, resolver)).size ?? 20;
      tr.addMark(run.from, run.to, state.schema.marks.size.create({ value: step(size) }));
    }
    dispatch(tr);
    return true;
  };
}

export type CaseMode = "upper" | "lower" | "title" | "sentence" | "toggle";

export function changeCase(mode: CaseMode): Command {
  return (state, dispatch) => {
    const runs = selectedRuns(state).filter((run) => run.node.isText);
    if (!runs.length) return false;
    if (!dispatch) return true;
    const { tr } = state;
    let paragraph: PmNode | null = null;
    let starts = true;
    const convert = (text: string) => {
      let result = "";
      for (const char of text) {
        const isLetter = /\p{L}/u.test(char);
        if (mode === "upper") result += char.toLocaleUpperCase();
        else if (mode === "lower") result += char.toLocaleLowerCase();
        else if (mode === "toggle") result += char === char.toLocaleUpperCase() ? char.toLocaleLowerCase() : char.toLocaleUpperCase();
        else result += isLetter && starts ? char.toLocaleUpperCase() : char.toLocaleLowerCase();
        if (mode === "title") starts = !/[\p{L}\p{N}'’]/u.test(char);
        else if (isLetter) starts = false;
        else if (/[.!?]/.test(char)) starts = true;
      }
      return result;
    };
    for (const run of runs) {
      if (run.paragraph.node !== paragraph) {
        paragraph = run.paragraph.node;
        starts = true;
      }
      const text = state.doc.textBetween(run.from, run.to);
      const next = convert(text);
      if (next === text) continue;
      tr.replaceWith(tr.mapping.map(run.from), tr.mapping.map(run.to), state.schema.text(next, run.node.marks));
    }
    const { selection } = state;
    if (selection instanceof TextSelection && tr.doc.content.size === state.doc.content.size) {
      tr.setSelection(TextSelection.create(tr.doc, selection.anchor, selection.head));
    }
    dispatch(tr);
    return true;
  };
}

export function setCharacterStyle(styleId: string | null): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const { tr, schema, selection } = state;
    const id = styleId && ensureStyle(state, tr, styleId);
    const type = schema.marks.charStyle;
    if (selection.empty) {
      const marks = type.removeFromSet(activeMarks(state));
      tr.setStoredMarks(id ? type.create({ styleId: id }).addToSet(marks) : marks);
    } else {
      for (const { from, to } of selectedRuns(state)) {
        if (id) tr.addMark(from, to, type.create({ styleId: id }));
        else tr.removeMark(from, to, type);
      }
    }
    dispatch(tr);
    return true;
  };
}

export function clearRunFormattingIn(tr: Transaction, state: EditorState, from: number, to: number): void {
  for (const name of FORMAT_MARKS) tr.removeMark(from, to, state.schema.marks[name]);
}

/** Removes character formatting, keeping links, comments and tracked changes. */
export const clearRunFormatting: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { tr, selection } = state;
  if (selection.empty) {
    tr.setStoredMarks(activeMarks(state).filter((mark) => !FORMAT_MARKS.includes(mark.type.name)));
    const paragraph = currentParagraph(state);
    if (paragraph?.node.content.size === 0) setAttrs(tr, paragraph.pos, { markRun: null });
  } else {
    for (const { $from, $to } of selection.ranges) clearRunFormattingIn(tr, state, $from.pos, $to.pos);
    for (const { pos } of selectedMarks(state)) setAttrs(tr, pos, { markRun: null });
  }
  dispatch(tr);
  return true;
};

/** Only run properties, for the format painter and style creation. */
export const directRun = (marks: readonly Mark[]): RunProps => marksToRunProps(marks.filter((mark) => isRunKey(mark.type.name)));
