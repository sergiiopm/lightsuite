/** Runs the features over the real editor and layout, with a minimal shell. */
import { Editor, Extension } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { allCommands, getCommand, runCommand, type CommandContext } from "@/app/commands";
import { setLanguage } from "@/app/i18n";
import { getPanel } from "@/app/panels";
import { matchesShortcut } from "@/app/shortcuts";
import * as core from "@/editor/core";
import * as features from "@/features";
import { getLayout, pagination } from "@/layout";
import type { DocumentParts, NodeJson } from "@/model/document";
import "@/ui/tokens.css";
import "@/ui/ui.css";
import { installTooltips } from "@/ui/tooltip";
import * as content from "../../layout/harness/content";
import "./harness.css";

features.registerFeatures();
installTooltips();
const host = features.createMemoryHost();
features.setFeatureHost(host);

type Open = { name: string; props: unknown } | null;
let openPanel: (panel: Open) => void = () => undefined;
let context: CommandContext;

function Shell({ doc, parts }: { doc: NodeJson; parts: DocumentParts }) {
  const mount = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [panel, setPanel] = useState<Open>(null);
  openPanel = setPanel;
  useEffect(() => {
    const element = document.createElement("div");
    mount.current!.append(element);
    const pages = Extension.create({
      name: "pages",
      addProseMirrorPlugins: () => [pagination({
        scroller: () => mount.current,
        onEditStory: (request) => {
          if (getPanel("headerFooter")) context.open("headerFooter", { request });
        },
      })],
    });
    const { extensions, ...rest } = core.createDoclightEditorOptions(doc, {
      parts, author: () => features.currentAuthor().name, resolveMedia: (id) => host.mediaUrl(harness.editor, id),
      onOpenNote: (note) => { if (getPanel("note")) context.open("note", note); },
    });
    const next = new Editor({ element, ...rest, extensions: [...extensions, pages] });
    harness.editor = next;
    context = { editor: next as never, open: (name, props) => setPanel({ name, props }) };
    setEditor(next);
    return () => {
      next.destroy();
      element.remove();
    };
  }, [doc, parts]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const command = allCommands().find((item) => item.shortcut && matchesShortcut(event, item.shortcut));
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      runCommand(command.id, context);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const found = panel && getPanel(panel.name);
  const Component = found?.component;
  const shown = Component && editor && (
    <Component key={panel!.name} editor={editor as never} props={panel!.props as never} close={() => {
      setPanel(null);
      editor.view.focus();
    }} />
  );
  return (
    <main>
      <div className="canvas">
        <div className="scroll" ref={mount} />
        {editor && <features.MarginNotes editor={editor} />}
        {found?.kind === "inline" && shown}
      </div>
      {found?.kind !== "inline" && shown}
    </main>
  );
}

const root = createRoot(document.querySelector("#root")!);
let version = 0;
const harness = {
  core, features, host, content, editor: null as unknown as Editor,
  setLanguage,
  async open(doc: NodeJson, parts: DocumentParts = core.createParts()) {
    openPanel(null);
    flushSync(() => root.render(<Shell key={(version += 1)} doc={doc} parts={parts} />));
    await getLayout(harness.editor.view)!.whenComplete();
    await new Promise((resolve) => setTimeout(resolve, 60));
  },
  run: (id: string) => getCommand(id) ? runCommand(id, context) : (() => { throw new Error(`No command ${id}`); })(),
  layout: () => getLayout(harness.editor.view)!,
  showPage: (page: number) => harness.layout().scrollToPage(page),
  templates: () => import("@/features/templates/templates"),
  panel: (name: string, props?: unknown) => openPanel({ name, props }),
  theme(theme: "light" | "dark") { document.documentElement.dataset.theme = theme; },
  /** Selects from the start of one text to the end of another. */
  select(text: string, until = text) {
    const { view } = harness.editor;
    const from = harness.posOf(text);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, harness.posOf(until) + until.length)).scrollIntoView());
    view.focus();
  },
  caret(text: string, offset = 0) {
    const { view } = harness.editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, harness.posOf(text) + offset)).scrollIntoView());
    view.focus();
  },
  selectNode(name: string) {
    const { view } = harness.editor;
    let at = -1;
    view.state.doc.descendants((node, pos) => { if (at < 0 && node.type.name === name) at = pos; });
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
    view.focus();
  },
  posOf(text: string) {
    let found = -1;
    harness.editor.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text);
      return found < 0;
    });
    if (found < 0) throw new Error(`"${text}" is not in the document`);
    return found;
  },
  json: () => harness.editor.state.doc.toJSON() as NodeJson,
  parts: () => core.getParts(harness.editor.state),
  undo: () => core.run(harness.editor, core.undo),
};
export type FeatureHarness = typeof harness;
declare global {
  interface Window { h: FeatureHarness }
}
window.h = harness;
document.documentElement.dataset.ready = "yes";
