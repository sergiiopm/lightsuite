/** Small readings of the editor that the style manager needs. */
import type { EditorState } from "@tiptap/pm/state";
import { attrsToParagraphProps, directRun, selectedRuns } from "@/editor/core";
import { selectedParagraphs } from "@/editor/core/commands/util";
import { mergeParagraph, mergeRun } from "@/editor/core/styles/resolve";
import type { ParagraphProps, RunProps, Style, StyleSheet } from "@/model/document";

export { getFormatting, getParts, getResolver, run } from "@/editor/core";

export const mergeStyle = (defaults: StyleSheet["defaults"], style: { run: RunProps; paragraph: ParagraphProps }) => ({
  run: mergeRun(defaults.run, style.run), paragraph: mergeParagraph(defaults.paragraph, style.paragraph),
});

/** Direct formatting of the selection, as the properties of a style based on the one it has. */
export function selectionStyle(state: EditorState): Partial<Style> {
  const attrs = selectedParagraphs(state)[0]?.node.attrs;
  const run = directRun(selectedRuns(state)[0]?.node.marks ?? state.storedMarks ?? state.selection.$from.marks());
  const { numbering: _numbering, ...paragraph } = attrs ? attrsToParagraphProps(attrs) : {};
  return { run, paragraph, ...(attrs?.styleId && { basedOn: attrs.styleId as string }) };
}
