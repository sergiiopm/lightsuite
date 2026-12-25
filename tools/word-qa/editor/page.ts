/** Opens documents in the editor exactly as the app creates it, for run.mjs to edit and export. */
import { Editor, Extension } from "@tiptap/core";
import * as core from "@/editor/core";
import { parseLatex, toLatex } from "@/features/equation/latex";
import { fromOmml, toOmml } from "@/features/equation/omml";
import { getLayout, pagination } from "@/layout";
import type { DocumentParts, MediaInfo, NodeJson } from "@/model/document";
import { COMMANDS, allStories, labels, outline, storyPath, type Did, type Store } from "./edits";
import { EQUATIONS } from "./equations";
import { FEATURES, merge } from "./features";

interface Target { from: number; to: number; text: string }

/** The document, and the header or note open over it, edited as app/story.ts does. */
let editor: Editor;
let story: { editor: Editor; path: string[] } | null = null;
let media: MediaInfo | null = null;
let given: Blob[] = [];
let pasteMode: core.PasteMode = "merge";

function create(body: NodeJson, parts: DocumentParts, paged = false): Editor {
  const element = document.querySelector("#mount")!.appendChild(document.createElement("div"));
  const { extensions, ...rest } = core.createDoclightEditorOptions(body, {
    parts, author: () => "QA", documentId: "qa", pasteMode: () => pasteMode,
    addMedia: async (image) => {
      given.push(image);
      if (!media) throw new Error("no image to give");
      return media;
    },
  });
  const pages = Extension.create({ name: "pages", addProseMirrorPlugins: () => [pagination({ scroller: () => document.documentElement, zoom: 1, mode: "pages", pageGap: 22 })] });
  return new Editor({ element, ...rest, extensions: paged ? [...extensions, pages] : extensions });
}
const active = () => story?.editor ?? editor;

const page = {
  /** `paged` breaks it into pages, which only what asks for page numbers needs. */
  open(body: NodeJson, parts: DocumentParts, paged = false) {
    story?.editor.destroy();
    story = null;
    editor?.destroy();
    document.querySelector("#mount")!.replaceChildren();
    editor = create(body, parts, paged);
    editor.state.doc.check();
  },
  /** What the app would send to the engine. */
  save: () => ({ body: editor.state.doc.toJSON() as NodeJson, parts: core.partsForSaving(editor.state) }),

  /**
   * A word in the middle of a paragraph of the body, or of a table cell. "split" is a body
   * paragraph without content controls, and "control" the text of a plain-text control.
   */
  target(where: "body" | "cell" | "split" | "control"): Target | null {
    const { doc } = active().state;
    let found: Target | null = null;
    const look = (minimum: number) => doc.descendants((node, pos, parent) => {
      if (found) return false;
      if (!node.isTextblock) return where === "cell" || node.type.name !== "table";
      if ((parent?.type.name === "tableCell") !== (where === "cell")) return false;
      const start = pos + 1;
      const controls: unknown[] = [];
      node.descendants((child) => {
        if (child.attrs.label === "wrapStart") controls.push(child.attrs.xml);
      });
      if (where === "split" && controls.length) return false;
      if (where === "control" && !/<w:text\/>/.test(String(controls[0]))) return false;
      let inside = false;
      node.forEach((child, offset) => {
        if (child.attrs.label === "wrapStart") inside = true;
        if (child.attrs.label === "wrapEnd") inside = false;
        if (found || (where === "control" && !inside) || !child.isText || child.marks.some((mark) => /insertion|deletion|link/.test(mark.type.name))) return;
        const words = [...child.text!.matchAll(/[\p{L}\p{N}]{3,}/gu)];
        const word = words[Math.floor(words.length / 2)];
        if (word && child.text!.length >= minimum) {
          const from = start + offset + word.index;
          found = { from, to: from + word[0].length, text: word[0] };
        }
      });
      return false;
    });
    look(where === "body" || where === "split" ? 25 : 3);
    if (!found) look(3);
    return found;
  },
  select(from: number, to = from) {
    active().commands.setTextSelection({ from, to });
    active().view.focus();
  },
  async command(name: string, image: MediaInfo | null): Promise<Did> {
    media = image;
    await getLayout(editor.view)?.whenComplete();
    return (FEATURES[name] ?? COMMANDS[name])(editor, image);
  },
  /** The merged document goes through the editor, which opens it; one file per record goes straight to the engine. */
  merge() {
    const made = merge(editor);
    if (!made) return null;
    page.open(made.all.body, made.all.parts);
    return { template: made.template, ones: made.ones, fields: made.fields };
  },
  setTracking(on: boolean) {
    core.run(editor, core.setTrackChanges(on));
  },
  labels: () => labels(editor),

  openStory(kind: Store): boolean {
    const path = storyPath(core.getParts(editor.state), kind);
    if (path) page.openPath(path);
    return Boolean(path);
  },
  openPath(path: string[]) {
    const parts = core.getParts(editor.state);
    story = { path, editor: create(core.getAt(parts, path) as NodeJson, parts) };
  },
  closeStory() {
    const { state } = editor;
    const tr = state.tr;
    core.setPart(state, tr, story!.path, story!.editor.state.doc.toJSON());
    editor.view.dispatch(tr.setMeta(core.SKIP_TRACKING, true));
    story!.editor.destroy();
    story = null;
  },
  typeInStories(mark: string): number {
    let count = 0;
    for (const path of allStories(core.getParts(editor.state))) {
      page.openPath(path);
      const typed = page.typeEverywhere(mark);
      count += typed;
      if (typed) page.closeStory();
      else {
        story!.editor.destroy();
        story = null;
      }
    }
    return count;
  },
  /** Where to click to write in the first text box with text. */
  textBox(): { x: number; y: number } | null {
    for (const box of document.querySelectorAll(".dl-textbox")) {
      if (!/\p{L}{3,}/u.test(box.textContent ?? "")) continue;
      box.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.selectNodeContents(box.querySelector("p") ?? box);
      const { left, top, height } = range.getClientRects()[0];
      return { x: left + 8, y: top + height / 2 };
    }
    return null;
  },
  isInTextBox: () => Boolean(document.activeElement?.closest(".dl-textbox")),
  /** The right edge of the first cell of a table. */
  columnEdge(): { x: number; y: number } | null {
    const row = [...document.querySelectorAll("#mount table tr")].find((item) => item.children.length > 1);
    if (!row) return null;
    row.scrollIntoView({ block: "center" });
    const { right, top, height } = row.children[0].getBoundingClientRect();
    return { x: right, y: top + height / 2 };
  },
  size: () => editor.state.doc.content.size,
  outline: (from = 0, to = editor.state.doc.content.size) => outline(editor, from, to),
  async paste(html: string, mode: core.PasteMode, rtf: string, image: MediaInfo) {
    media = image;
    given = [];
    pasteMode = mode;
    const { from } = editor.state.selection;
    const before = editor.state.doc.content.size;
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", html);
    if (rtf) clipboardData.setData("text/rtf", rtf);
    clipboardData.setData("text/plain", "plain text");
    editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, rtf ? 1500 : 200));
    const { doc } = editor.state;
    doc.check();
    const pictures = await Promise.all(given.map(async (picture) => {
      const drawn = await createImageBitmap(picture).catch(() => null);
      return { type: picture.type, bytes: picture.size, width: drawn?.width ?? 0, height: drawn?.height ?? 0 };
    }));
    return { from, to: from + doc.content.size - before, pictures };
  },
  async pastePicture(base64: string, image: MediaInfo) {
    media = image;
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], "image.png", { type: "image/png" }));
    editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 400));
  },
  selectParagraphEnd(at: number) {
    page.select(editor.state.doc.resolve(at).end());
  },
  /** Types `mark` at the end of the text of every paragraph, as one transaction. */
  typeEverywhere(mark: string): number {
    const { state, view } = active();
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
    view.dispatch(tr);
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
