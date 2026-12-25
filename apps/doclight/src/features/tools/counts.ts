import type { EditorState } from "@tiptap/pm/state";
import { doclightSchema, getDocumentCounts, getParts, usedNotes, type TextCounts } from "@/editor/core";
import type { NodeJson } from "@/model/document";

const add = (total: TextCounts, json: NodeJson | null | undefined) => {
  if (!json) return;
  const counts = getDocumentCounts({ doc: doclightSchema().nodeFromJSON(json) });
  for (const key of Object.keys(total) as (keyof TextCounts)[]) total[key] += counts[key];
};
/** Text outside the body: footnotes, endnotes and text boxes. */
export function countExtras(state: EditorState): TextCounts {
  const total: TextCounts = { words: 0, characters: 0, charactersWithSpaces: 0, paragraphs: 0 };
  const { footnotes, endnotes } = getParts(state);
  const used = usedNotes(state.doc);
  for (const id of used.footnotes) add(total, footnotes[id]);
  for (const id of used.endnotes) add(total, endnotes[id]);
  state.doc.descendants((node) => { if (node.type.name === "shape") add(total, node.attrs.textDoc as NodeJson | null); });
  return total;
}
/** Minutes at a usual silent reading speed. */
export const readingMinutes = (words: number): number => (words ? Math.max(1, Math.round(words / 230)) : 0);
