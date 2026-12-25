/** Opens documents in the editor exactly as the app creates it, for run.mjs to edit and export. */
import { Editor } from "@tiptap/core";
import * as core from "@/editor/core";
import { parseLatex, toLatex } from "@/features/equation/latex";
import { fromOmml, toOmml } from "@/features/equation/omml";
import type { DocumentParts, NodeJson } from "@/model/document";
import { EQUATIONS } from "./equations";

interface Target { from: number; to: number; text: string }

let editor: Editor;

const page = {
  open(body: NodeJson, parts: DocumentParts) {
    editor?.destroy();
    const element = document.createElement("div");
    document.querySelector("#mount")!.replaceChildren(element);
    editor = new Editor({ element, ...core.createDoclightEditorOptions(body, { parts, author: () => "QA" }) });
    editor.state.doc.check();
  },
  /** What the app would send to the engine. */
  save: () => ({ body: editor.state.doc.toJSON() as NodeJson, parts: core.partsForSaving(editor.state) }),

  /** A word in the middle of a paragraph of the body, or of a table cell. */
  target(where: "body" | "cell"): Target | null {
    const { doc, selection } = editor.state;
    void selection;
    let found: Target | null = null;
    const look = (minimum: number) => doc.descendants((node, pos, parent) => {
      if (found) return false;
      if (!node.isTextblock) return where === "cell" || node.type.name !== "table";
      if ((parent?.type.name === "tableCell") !== (where === "cell")) return false;
      const start = pos + 1;
      node.forEach((child, offset) => {
        if (found || !child.isText || child.marks.some((mark) => /insertion|deletion|link/.test(mark.type.name))) return;
        const words = [...child.text!.matchAll(/[\p{L}\p{N}]{3,}/gu)];
        const word = words[Math.floor(words.length / 2)];
        if (word && child.text!.length >= minimum) {
          const from = start + offset + word.index;
          found = { from, to: from + word[0].length, text: word[0] };
        }
      });
      return false;
    });
    look(where === "body" ? 25 : 3);
    if (!found) look(3);
    return found;
  },
  select(from: number, to = from) {
    editor.commands.setTextSelection({ from, to });
    editor.view.focus();
  },
  selection: () => ({ from: editor.state.selection.from, to: editor.state.selection.to }),
  /** Types `mark` at the end of the text of every paragraph, as one transaction. */
  typeEverywhere(mark: string): number {
    const { state } = editor;
    const places: number[] = [];
    state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      let end = -1;
      node.descendants((child, offset) => {
        if (child.isText) end = pos + 1 + offset + child.nodeSize;
      });
      if (end > 0) places.push(end);
      return false;
    });
    const tr = state.tr.setMeta(core.SKIP_TRACKING, true);
    for (const at of places.reverse()) tr.insert(at, state.schema.text(mark, state.doc.resolve(at).nodeBefore?.marks));
    editor.view.dispatch(tr);
    return places.length;
  },
  isTracking: () => core.getParts(editor.state).settings.trackChanges,

  /** A document with every equation, each after a line with its name. */
  equations(display: boolean): { body: NodeJson; parts: DocumentParts; list: { name: string; latex: string; omml: string; error: unknown }[] } {
    const list = EQUATIONS.map(([name, latex]) => {
      const { row, error } = parseLatex(latex);
      return { name, latex, omml: toOmml(row, display), error };
    });
    const content = list.flatMap(({ name, omml }) => [
      { type: "paragraph", content: [{ type: "text", text: name }] },
      {
        type: "paragraph",
        content: display ? [{ type: "math", attrs: { omml, display } }]
          : [{ type: "text", text: "before " }, { type: "math", attrs: { omml, display } }, { type: "text", text: " after" }],
      },
    ]);
    page.open({ type: "doc", content }, core.createParts());
    return { ...page.save(), list };
  },
  /** What the equation editor shows for an equation as Word wrote it, and for the one it wrote itself. */
  reread: (pairs: { ours: string; words: string }[]) => pairs.map(({ ours, words }) => ({
    ours: toLatex(fromOmml(ours)).latex, words: toLatex(fromOmml(words)).latex,
  })),
};
export type QaPage = typeof page;
declare global {
  interface Window { qa: QaPage }
}
window.qa = page;
document.documentElement.dataset.ready = "yes";
