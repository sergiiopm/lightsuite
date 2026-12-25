/** Page the browser tests drive. The editor exactly as the app creates it, with the pagination plugin. */
import { Editor, Extension } from "@tiptap/core";
import { redo, undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import * as core from "@/editor/core";
import { getLayout, pagination, printPages, type LayoutEngine, type LayoutInfo, type PaginationConfig } from "@/layout";
import type { DocumentParts, NodeJson } from "@/model/document";
import * as content from "./content";
import { exportLayout, type ExportedLayout } from "./export";

interface Harness {
  core: typeof core;
  editor: Editor;
  view: EditorView;
  /** URL of each media id. */
  media: Record<string, string>;
  /** Draws the objects kept as XML. */
  drawing: core.DrawingResolver | null;
  layout: LayoutEngine;
  infos: LayoutInfo[];
  edits: unknown[];
  noteClicks: unknown[];
  content: typeof content;
  timings: { dom: number; first: number; complete: number };
  open(doc: NodeJson, parts: DocumentParts, config?: PaginationConfig, wait?: boolean): Promise<void>;
  caret(pos: number): void;
  /** Text at the top of each page, and in the last line of it. */
  starts(): string[];
  posOf(text: string): number;
  /** Text on the same line without wide gaps, in pixels from the left of the text area. */
  flowLines(): { left: number; right: number; top: number; text: string }[];
  undo(): void;
  redo(): void;
  /** Resolves with the pictures that are missing. `limit` is the time without news of any. */
  print(limit?: number, resolution?: number): Promise<number>;
  endPrint(): void;
  exportLayout(): ExportedLayout;
}

const scroller = document.querySelector<HTMLElement>("#scroller")!;
const mount = document.querySelector<HTMLElement>("#mount")!;
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const page: Harness = {
  core,
  editor: null as unknown as Editor,
  media: {},
  drawing: null,
  view: null as unknown as EditorView,
  layout: null as unknown as LayoutEngine,
  infos: [],
  edits: [],
  noteClicks: [],
  content,
  timings: { dom: 0, first: 0, complete: 0 },
  async open(json, parts, config = {}, wait = true) {
    harness.editor?.destroy();
    mount.replaceChildren();
    scroller.scrollTop = 0;
    harness.infos = [];
    harness.edits = [];
    harness.noteClicks = [];
    const element = document.createElement("div");
    mount.append(element);
    const started = performance.now();
    const pages = Extension.create({
      name: "pages",
      addProseMirrorPlugins: () => [pagination({
        scroller: () => scroller,
        onChange: (info) => harness.infos.push(info),
        onEditStory: ({ event: _event, ...request }) => harness.edits.push(request),
        onNoteClick: ({ event: _event, ...request }) => harness.noteClicks.push(request),
        ...config,
      })],
    });
    const { extensions, ...rest } = core.createDoclightEditorOptions(json, {
      parts, author: () => "Ana", resolveMedia: (id) => harness.media[id] ?? null, resolveDrawing: (source, host) => harness.drawing?.(source, host) ?? null,
    });
    harness.editor = new Editor({ element, ...rest, extensions: [...extensions, pages] });
    harness.view = harness.editor.view;
    harness.layout = getLayout(harness.view)!;
    harness.timings.dom = performance.now() - started;
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.timings.first = performance.now() - started;
    if (!wait) return;
    await harness.layout.whenComplete();
    harness.timings.complete = performance.now() - started;
    await frame();
    await frame();
  },
  caret(pos) {
    harness.view.focus();
    harness.view.dispatch(harness.view.state.tr.setSelection(TextSelection.create(harness.view.state.doc, pos)));
  },
  starts() {
    const { state } = harness.view;
    return Array.from({ length: harness.layout.info.pageCount }, (_, index) => {
      const info = harness.layout.pageInfo(index + 1)!;
      return info.from < 0 ? "" : state.doc.textBetween(info.from, Math.min(info.from + 40, state.doc.content.size), "|", " ").trim().slice(0, 30);
    });
  },
  flowLines() {
    const { view } = harness;
    const found: { left: number; right: number; top: number; text: string }[] = [];
    const origin = view.dom.querySelector("p")!.getBoundingClientRect().left;
    const range = document.createRange();
    for (const block of view.dom.querySelectorAll("p")) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let last: (typeof found)[number] | undefined;
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        for (let index = 0; index < node.length; index += 1) {
          if (node.data[index] === " ") {
            if (last) last.text += " ";
            continue;
          }
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          const { left, right, top } = range.getBoundingClientRect();
          if (!last || Math.abs(top - last.top) > 3 || left - origin - last.right > 60) found.push((last = { left: left - origin, right: right - origin, top, text: "" }));
          last.right = right - origin;
          last.text += node.data[index];
        }
      }
    }
    return found;
  },
  posOf(value) {
    let found = -1;
    harness.view.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isText && node.text!.includes(value)) found = pos + node.text!.indexOf(value);
      return found < 0;
    });
    return found;
  },
  undo: () => void undo(harness.view.state, harness.view.dispatch),
  redo: () => void redo(harness.view.state, harness.view.dispatch),
  print: (limit, resolution) => printPages(harness.view, () => new Promise<void>((resolve) => {
    harness.endPrint = resolve;
    document.documentElement.dataset.print = "ready";
  }), { limit, resolution }),
  endPrint: () => {},
  exportLayout: () => exportLayout(harness.view, harness.layout),
};

declare global {
  var harness: Harness;
}
globalThis.harness = page;
document.documentElement.dataset.ready = "yes";
