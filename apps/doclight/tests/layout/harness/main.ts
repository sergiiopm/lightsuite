/** Page the browser tests drive. Mounts the real schema, styles and structure with the pagination plugin. */
import { baseKeymap } from "@tiptap/pm/commands";
import { history, redo, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import { Node as PmNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { partsPlugin } from "@/editor/core/parts";
import { structurePlugin } from "@/editor/core/plugins/structure";
import { stylesheetPlugin } from "@/editor/core/plugins/stylesheet";
import { TabView, tabsPlugin } from "@/editor/core/plugins/tabs";
import { doclightSchema } from "@/editor/core/schema";
import { TableNodeView } from "@/editor/core/views/table";
import { getLayout, pagination, printPages, type LayoutEngine, type LayoutInfo, type PaginationConfig } from "@/layout";
import type { DocumentParts, NodeJson } from "@/model/document";
import * as content from "./content";

interface Harness {
  view: EditorView;
  layout: LayoutEngine;
  infos: LayoutInfo[];
  edits: unknown[];
  content: typeof content;
  timings: { dom: number; first: number; complete: number };
  open(doc: NodeJson, parts: DocumentParts, config?: PaginationConfig, wait?: boolean): Promise<void>;
  caret(pos: number): void;
  /** Text at the top of each page, and in the last line of it. */
  starts(): string[];
  posOf(text: string): number;
  undo(): void;
  redo(): void;
  print(): Promise<void>;
  endPrint(): void;
}

const scroller = document.querySelector<HTMLElement>("#scroller")!;
const mount = document.querySelector<HTMLElement>("#mount")!;
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const harness: Harness = {
  view: null as unknown as EditorView,
  layout: null as unknown as LayoutEngine,
  infos: [],
  edits: [],
  content,
  timings: { dom: 0, first: 0, complete: 0 },
  async open(json, parts, config = {}, wait = true) {
    harness.view?.destroy();
    mount.replaceChildren();
    scroller.scrollTop = 0;
    harness.infos = [];
    harness.edits = [];
    const schema = doclightSchema();
    for (const [name, role] of [["table", "table"], ["tableRow", "row"], ["tableCell", "cell"]]) {
      schema.nodes[name].spec.tableRole = role;
    }
    const doc = PmNode.fromJSON(schema, json);
    const holder = document.createElement("div");
    mount.append(holder);
    const started = performance.now();
    const state = EditorState.create({
      doc,
      plugins: [
        partsPlugin(parts), stylesheetPlugin(), structurePlugin(), tabsPlugin(), history(), keymap(baseKeymap),
        pagination({
          scroller: () => scroller,
          onChange: (info) => harness.infos.push(info),
          onEditStory: ({ event: _event, ...request }) => harness.edits.push(request),
          ...config,
        }),
      ],
    });
    harness.view = new EditorView({ mount: holder }, {
      state,
      nodeViews: {
        table: (node, view) => new TableNodeView(node, view),
        tab: (_node, view) => new TabView(view),
      },
    });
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
  print: () => printPages(harness.view, () => new Promise<void>((resolve) => {
    harness.endPrint = resolve;
    document.documentElement.dataset.print = "ready";
  })),
  endPrint: () => {},
};

declare global {
  interface Window { harness: Harness }
}
window.harness = harness;
document.documentElement.dataset.ready = "yes";
