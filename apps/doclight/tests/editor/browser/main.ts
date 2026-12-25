/** Page the browser tests drive: the editor exactly as the app creates it, without pages. */
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import * as core from "@/editor/core";
import type { DocumentParts, NodeJson } from "@/model/document";
import * as build from "../helpers";
import { longDocument } from "./content";

const page = {
  core, build, longDocument,
  editor: null as unknown as Editor,
  events: [] as unknown[],
  open(body: NodeJson, parts: DocumentParts = core.createParts(), extra: Partial<core.DoclightOptions> = {}): number {
    page.editor?.destroy();
    page.events = [];
    const mount = document.querySelector("#mount")!;
    mount.replaceChildren();
    const element = document.createElement("div");
    mount.append(element);
    const start = performance.now();
    page.editor = new Editor({
      element,
      ...core.createDoclightEditorOptions(body, {
        parts,
        author: () => "Ana",
        onOpenLink: (link) => page.events.push(link),
        onOpenNote: (note) => page.events.push(note),
        ...extra,
      }),
    });
    void document.body.offsetHeight;
    return performance.now() - start;
  },
  /** Adds the page view, as the app does. */
  async paginate() {
    const { pagination } = await import("@/layout");
    page.editor.registerPlugin(pagination({ scroller: () => document.querySelector<HTMLElement>("#scroller")! }));
  },
  find(text: string, offset = 0): number {
    let found = -1;
    page.editor.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isTextblock) {
        const at = node.textBetween(0, node.content.size, "", "\uFFFC").indexOf(text);
        if (at >= 0) found = pos + 1 + at;
      }
      return found < 0;
    });
    if (found < 0) throw new Error(`"${text}" is not in the document`);
    return found + offset;
  },
  select(from: number, to = from) {
    const { view, state } = page.editor;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)).scrollIntoView());
    view.focus();
  },
  selectNode(name: string) {
    const { view, state } = page.editor;
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === name) at = pos;
    });
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, at)));
    view.focus();
  },
  texts(): string[] {
    const texts: string[] = [];
    page.editor.state.doc.descendants((node) => {
      if (node.isTextblock) texts.push(node.textContent);
      return !node.isTextblock;
    });
    return texts;
  },
};
export type HarnessPage = typeof page;
declare global {
  interface Window { dl: HarnessPage }
}
window.dl = page;
document.documentElement.dataset.ready = "yes";
