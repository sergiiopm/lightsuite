/** Paragraph formatting, styles and the format painter. */
import type { Mark, Node as PmNode } from "@tiptap/pm/model";
import type { Command, EditorState, Transaction } from "@tiptap/pm/state";
import type { ParagraphProps, RunProps, Style } from "@/model/document";
import { partsAfter, setPart } from "../parts";
import { CLEARED_PARAGRAPH, activeMarks, ensureStyle, resolverOf, selectedParagraphs, setAttrs, type ParagraphPatch } from "./util";
import { FORMAT_MARKS, attrsToParagraphProps, charStyleOf, marksToRunProps, runPropsToMarks } from "../props";
import { clearRunFormatting, directRun, selectedRuns, setCharacterStyle } from "./run";

/** `null` removes the direct formatting, leaving what the style says. */
export function setParagraph(patch: ParagraphPatch): Command {
  return (state, dispatch) => {
    const paragraphs = selectedParagraphs(state);
    if (!paragraphs.length) return false;
    if (dispatch) {
      const { tr } = state;
      for (const { node, pos } of paragraphs) {
        const next: Record<string, unknown> = { ...patch };
        if (patch.borders && node.attrs.borders) next.borders = { ...node.attrs.borders, ...patch.borders };
        setAttrs(tr, pos, next);
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Increase or decrease the left indent by one default tab stop. */
export function stepIndent(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const paragraphs = selectedParagraphs(state);
    if (!paragraphs.length) return false;
    const resolver = resolverOf(state);
    const step = partsAfter(state, state.tr).settings.defaultTabStop || 720;
    const { tr } = state;
    for (const { node, pos } of paragraphs) {
      const current = resolver.resolveParagraph(node.attrs).indentLeft ?? 0;
      const next = direction > 0 ? (Math.floor(current / step) + 1) * step : Math.max(0, (Math.ceil(current / step) - 1) * step);
      if (next !== current) setAttrs(tr, pos, { indentLeft: next });
    }
    if (!tr.docChanged) return false;
    dispatch?.(tr);
    return true;
  };
}

/** Direct character formatting that covers most of a paragraph goes away with a new style, as in Word. */
function clearDominantRuns(tr: Transaction, node: PmNode, pos: number) {
  const totals = new Map<string, number>();
  let length = 0;
  node.descendants((child) => {
    if (!child.isText) return;
    length += child.nodeSize;
    for (const mark of child.marks) {
      if (FORMAT_MARKS.includes(mark.type.name)) totals.set(mark.type.name, (totals.get(mark.type.name) ?? 0) + child.nodeSize);
    }
  });
  for (const [name, count] of totals) {
    if (count * 2 > length) tr.removeMark(pos + 1, pos + 1 + node.content.size, node.type.schema.marks[name]);
  }
}

/** Applies a paragraph style and drops the direct formatting it replaces. */
export function setParagraphStyle(styleId: string | null): Command {
  return (state, dispatch) => {
    const paragraphs = selectedParagraphs(state);
    if (!paragraphs.length) return false;
    if (dispatch) {
      const { tr } = state;
      const id = styleId && ensureStyle(state, tr, styleId);
      for (const { node, pos } of paragraphs) {
        clearDominantRuns(tr, node, pos);
        setAttrs(tr, pos, { ...CLEARED_PARAGRAPH, styleId: id, markRun: null });
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Applies a style of any type to the selection. */
export const applyStyle = (styleId: string): Command => (state, dispatch, view) => {
  const { tr } = state;
  const style = partsAfter(state, tr).styles.styles[ensureStyle(state, tr, styleId)];
  if (!style) return false;
  if (style.type === "character") return setCharacterStyle(style.id)(state, dispatch, view);
  return style.type === "paragraph" && setParagraphStyle(style.id)(state, dispatch, view);
};

export const clearParagraphFormatting: Command = (state, dispatch) => {
  const paragraphs = selectedParagraphs(state);
  if (!paragraphs.length) return false;
  if (dispatch) {
    const { tr } = state;
    for (const { pos } of paragraphs) setAttrs(tr, pos, CLEARED_PARAGRAPH);
    dispatch(tr);
  }
  return true;
};

/** Back to plain body text: style, paragraph and character formatting. */
export const clearFormatting: Command = (state, dispatch, view) =>
  clearRunFormatting(state, dispatch && ((tr) => {
    if (selectionCoversParagraph(state)) {
      for (const { pos } of selectedParagraphs(state)) setAttrs(tr, pos, { ...CLEARED_PARAGRAPH, styleId: null });
    }
    dispatch(tr);
  }), view);

function selectionCoversParagraph(state: EditorState): boolean {
  const { from, to, empty } = state.selection;
  return empty || selectedParagraphs(state).some(({ node, pos }) => from <= pos + 1 && to >= pos + 1 + node.content.size);
}

export type StyleInput = Pick<Style, "name"> & Partial<Omit<Style, "id" | "dirty">>;

function styleId(existing: Record<string, Style>, name: string): string {
  const base = name.normalize("NFD").replace(/[^A-Za-z0-9]/g, "") || "Style";
  let id = base;
  for (let count = 1; existing[id]; count += 1) id = `${base}${count}`;
  return id;
}

/** Adds a style, by default from the formatting at the selection, and applies it. */
export function createStyle(input: StyleInput, options: { apply?: boolean; fromSelection?: boolean } = {}): Command {
  return (state, dispatch, view) => {
    const { tr } = state;
    const { styles } = partsAfter(state, tr);
    if (Object.values(styles.styles).some((style) => style.name.toLowerCase() === input.name.trim().toLowerCase())) return false;
    if (!input.name.trim()) return false;
    if (!dispatch) return true;
    const type = input.type ?? "paragraph";
    const taken: Partial<Style> = options.fromSelection ? formattingAsStyle(state, type) : {};
    const id = styleId(styles.styles, input.name);
    setPart(state, tr, ["styles", "styles", id], {
      quick: true,
      ...(type === "paragraph" && { basedOn: styles.defaultParagraphStyle, next: id }),
      ...taken, ...input, name: input.name.trim(), id, type, dirty: true,
    } satisfies Style);
    if (options.apply !== false && (type === "paragraph" || type === "character")) {
      const next = state.apply(tr);
      applyStyle(id)(next, (applied) => {
        for (const step of applied.steps) tr.step(step);
        if (applied.storedMarksSet) tr.setStoredMarks(applied.storedMarks);
      }, view);
    }
    dispatch(tr);
    return true;
  };
}

function formattingAsStyle(state: EditorState, type: Style["type"]): Partial<Style> {
  const marks = selectedRuns(state)[0]?.node.marks ?? activeMarks(state);
  const run = directRun(marks);
  if (type === "character") return { run };
  const attrs = selectedParagraphs(state)[0]?.node.attrs;
  return {
    run,
    paragraph: attrs ? attrsToParagraphProps(attrs) : {},
    ...(attrs?.styleId && { basedOn: attrs.styleId as string }),
  };
}

/** Drops cleared keys, so an inherited value shows through again. */
function patchProps<T extends object>(base: T | undefined, patch: object | undefined): T | undefined {
  if (!patch) return base;
  const next = Object.entries({ ...base, ...patch }).filter(([key, value]) =>
    value !== undefined && (value !== null || key === "numbering"));
  return Object.fromEntries(next) as T;
}

export interface StylePatch extends Partial<Omit<Style, "id" | "type" | "run" | "paragraph">> {
  run?: { [K in keyof RunProps]?: RunProps[K] | null };
  paragraph?: ParagraphPatch;
}

/** Changes a style. The document nodes are not touched: only the generated stylesheet changes. */
export function modifyStyle(id: string, patch: StylePatch): Command {
  return (state, dispatch) => {
    const { tr } = state;
    const style = partsAfter(state, tr).styles.styles[id];
    if (!style) return false;
    if (patch.basedOn && resolverOf(state).chain(patch.basedOn).some((ancestor) => ancestor.id === id)) return false;
    if (dispatch) {
      const { run, paragraph, ...rest } = patch;
      setPart(state, tr, ["styles", "styles", id], {
        ...style, ...rest,
        run: patchProps<RunProps>(style.run, run),
        paragraph: patchProps<ParagraphProps>(style.paragraph, paragraph),
        dirty: true,
      });
      dispatch(tr);
    }
    return true;
  };
}

/** "Update style to match selection". */
export const updateStyleToSelection: Command = (state, dispatch) => {
  const paragraph = selectedParagraphs(state)[0];
  if (!paragraph) return false;
  const id = resolverOf(state).paragraphStyleId(paragraph.node.attrs);
  const { run, paragraph: props } = formattingAsStyle(state, "paragraph");
  const { numbering: _numbering, ...rest } = props ?? {};
  return modifyStyle(id, { run, paragraph: rest })(state, dispatch && ((tr) => {
    const from = paragraph.pos + 1;
    for (const key of Object.keys(run ?? {})) tr.removeMark(from, from + paragraph.node.content.size, state.schema.marks[key]);
    setAttrs(tr, paragraph.pos, Object.fromEntries(Object.keys(rest).map((key) => [key, null])));
    dispatch(tr);
  }));
};

export interface CopiedFormat {
  run: RunProps;
  charStyle: string | null;
  /** Present when a whole paragraph, or just the cursor, was copied from. */
  paragraph: (ParagraphProps & { styleId: string | null }) | null;
}

/** First half of the format painter. */
export function copyFormat(state: EditorState): CopiedFormat | null {
  const paragraph = selectedParagraphs(state)[0]?.node;
  if (!paragraph) return null;
  const marks: readonly Mark[] = selectedRuns(state)[0]?.node.marks ?? activeMarks(state);
  return {
    run: marksToRunProps(marks),
    charStyle: charStyleOf(marks),
    paragraph: selectionCoversParagraph(state)
      ? { ...attrsToParagraphProps(paragraph.attrs), styleId: paragraph.attrs.styleId }
      : null,
  };
}

/** Second half: paints the selection, or the word at the cursor. */
export function pasteFormat(format: CopiedFormat): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const { tr, schema } = state;
    const marks = runPropsToMarks(schema, format.run);
    if (format.charStyle) marks.push(schema.marks.charStyle.create({ styleId: format.charStyle }));
    const ranges = state.selection.empty ? [wordAt(state)] : state.selection.ranges.map(({ $from, $to }) => ({ from: $from.pos, to: $to.pos }));
    for (const { from, to } of ranges) {
      if (from === to) continue;
      for (const name of FORMAT_MARKS) tr.removeMark(from, to, schema.marks[name]);
      for (const mark of marks) tr.addMark(from, to, mark);
    }
    if (format.paragraph && selectionCoversParagraph(state) && !state.selection.empty) {
      for (const { pos } of selectedParagraphs(state)) setAttrs(tr, pos, { ...CLEARED_PARAGRAPH, ...format.paragraph });
    }
    dispatch(tr);
    return true;
  };
}

export function wordAt(state: EditorState): { from: number; to: number } {
  const { $from } = state.selection;
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, "\uFFFC");
  if (text.length !== $from.parent.content.size) return { from: $from.pos, to: $from.pos };
  const isWord = (index: number) => /[\p{L}\p{N}_'’]/u.test(text[index] ?? "");
  let start = $from.parentOffset;
  let end = start;
  while (start > 0 && isWord(start - 1)) start -= 1;
  while (end < text.length && isWord(end)) end += 1;
  return { from: $from.start() + start, to: $from.start() + end };
}
