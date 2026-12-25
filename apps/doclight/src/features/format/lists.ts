import {
  BUILT_IN_STYLES, addList, applyList, createListLevels, getParts, getResolver, setPart, type Command,
} from "@/editor/core";
import type { DocumentParts, NumberingLevel, Style } from "@/model/document";

export type Preset = "bullet" | "decimal" | "outline" | "legal";
export function presetLevels(preset: Preset, article: string): NumberingLevel[] {
  if (preset !== "legal") return createListLevels(preset);
  const outline = createListLevels("outline");
  return outline.map((level, index): NumberingLevel => {
    if (index === 0) return { ...level, text: `${article} %1.`, suffix: "space", run: { bold: true }, paragraph: { indentLeft: 0, firstLine: 0 } };
    if (index === 1) return { ...level, text: "%1.%2", paragraph: { indentLeft: 567, firstLine: -567 } };
    const formats = ["lowerLetter", "lowerRoman", "upperLetter"];
    return { ...level, format: formats[(index - 2) % 3], text: `(%${index + 1})`, paragraph: { indentLeft: 567 + 425 * (index - 1), firstLine: -425 } };
  });
}

const headingAt = (parts: DocumentParts, level: number): Style | undefined =>
  Object.values(parts.styles.styles).find((style) => style.type === "paragraph" && style.name.toLowerCase() === `heading ${level + 1}`);

/** The list whose levels number the headings of the document, if there is one. */
export const headingList = (parts: DocumentParts): string | null => headingAt(parts, 0)?.paragraph?.numbering?.numId ?? null;

/** Links "Heading 1" to "Heading 9" to the levels of the list, so every heading gets its number. */
function linkHeadings(numId: string | null): Command {
  return (state, dispatch) => {
    const { tr } = state;
    const parts = getParts(state);
    for (let level = 0; level < 9; level += 1) {
      const style = headingAt(parts, level) ?? (numId && level < 6 ? { ...BUILT_IN_STYLES[`Heading${level + 1}`], basedOn: parts.styles.defaultParagraphStyle, next: parts.styles.defaultParagraphStyle } : null);
      if (!style) continue;
      const { numbering: _old, ...paragraph } = style.paragraph ?? {};
      setPart(state, tr, ["styles", "styles", style.id], { ...style, paragraph: numId ? { ...paragraph, numbering: { numId, level } } : paragraph, dirty: true });
    }
    dispatch?.(tr);
    return true;
  };
}

export interface ListChoice {
  levels: NumberingLevel[];
  /** The list being edited; null for a new one. */
  numId: string | null;
  headings: boolean;
}
/** Commands of one undo step. */
export function saveList({ levels, numId, headings }: ListChoice): Command {
  return (state, dispatch, view) => {
    const linked = headingList(getParts(state));
    if (!headings) {
      if (numId) {
        const { tr } = state;
        const list = getParts(state).numbering.lists[numId];
        setPart(state, tr, ["numbering", "lists", numId], { ...list, levels, dirty: true });
        if (linked === numId) linkHeadings(null)(state, (other) => { for (const step of other.steps) tr.step(step); });
        dispatch?.(tr);
        return true;
      }
      return applyList({ levels })(state, dispatch, view);
    }
    const { tr } = state;
    let id = numId;
    if (id) setPart(state, tr, ["numbering", "lists", id], { ...getParts(state).numbering.lists[id], levels, dirty: true });
    else id = addList(state, tr, levels);
    linkHeadings(id)(state, (other) => { for (const step of other.steps) tr.step(step); });
    dispatch?.(tr);
    return true;
  };
}

export function currentList(state: Parameters<typeof getParts>[0]): { numId: string; level: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "paragraph") return getResolver(getParts(state)).numberingOf($from.node(depth).attrs);
  }
  return null;
}
