import { Extension, type Editor, type EditorOptions } from "@tiptap/core";
import { dropCursor } from "@tiptap/pm/dropcursor";
import { gapCursor } from "@tiptap/pm/gapcursor";
import { history, redo, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import { NodeSelection, Plugin, type Command } from "@tiptap/pm/state";
import { columnResizing, tableEditing } from "@tiptap/pm/tables";
import type { EditorView, NodeViewConstructor } from "@tiptap/pm/view";
import type { DocumentParts, NodeJson } from "@/model/document";
import { clipboardPlugin, type ClipboardOptions } from "./clipboard/plugin";
import { lockTest } from "./commands/locks";
import { getParts, partsPlugin } from "./parts";
import { clicksPlugin } from "./plugins/clicks";
import { autoCorrectPlugin, type AutoCorrectOption } from "./plugins/autocorrect";
import { doclightKeymap } from "./plugins/keymap";
import { findPlugin } from "./plugins/find";
import { referencesPlugin } from "./plugins/references";
import { sectionsPlugin } from "./plugins/sections";
import { structurePlugin } from "./plugins/structure";
import { stylesheetPlugin } from "./plugins/stylesheet";
import { TabView, tabsPlugin } from "./plugins/tabs";
import { compositionPlugin } from "./plugins/tracking";
import { controlsPlugin } from "./plugins/controls";
import { pairsPlugin } from "./plugins/pairs";
import { columnWidthPlugin, directTextPlugin, homeKey, listShortcuts, paragraphMarkPlugin, wordSelectionPlugin } from "./plugins/typing";
import { schemaExtensions } from "./schema";
import { shouldTrack, trackTransaction } from "./track/rewrite";
import { ImageView, type MediaResolver } from "./views/image";
import { RawView, type DrawingResolver } from "./views/drawing";
import { MathView } from "./views/math";
import { ShapeView } from "./views/shape";
import { shapeFitPlugin } from "./plugins/shape-fit";
import { TableNodeView } from "./views/table";

export interface DoclightOptions extends ClipboardOptions {
  parts: DocumentParts;
  /** Name on comments and tracked changes. Read each time, so it can change. */
  author?: () => string;
  /** URL to show for a media id. */
  resolveMedia?: MediaResolver;
  /** Draws what the document keeps as XML. Without it, or when it gives nothing, a grey box says what it is. */
  resolveDrawing?: DrawingResolver;
  /** What an object is, for its box and for screen readers. Without it, its label. */
  objectName?: (label: string) => string;
  /** A double click in an embedded file, which is only a picture here. */
  onOpenEmbedded?: () => void;
  /** Replaces or adds shortcuts. */
  shortcuts?: Record<string, Command>;
  /** Start lists from "- " and "1. ". Default true. */
  listShortcuts?: boolean;
  /**
   * Corrections while typing. A function is read on every use, so a setting applies at once. False
   * switches all of them off. By default everything but the capitals, see `AUTO_CORRECT`.
   */
  autoCorrect?: AutoCorrectOption;
  /** Ctrl+Shift+K, to ask for the address of a link. Without it the shortcut is free. */
  onEditLink?: () => void;
  /** Double click on an equation, or Enter with it selected. It is already selected, and `pos` is where it starts. */
  onEditEquation?: (equation: { pos: number }) => void;
  /** Ctrl+click on a link. */
  onOpenLink?: (link: { href: string | null; anchor: string | null }) => void;
  /** Click on a note reference. */
  onOpenNote?: (note: { kind: "footnote" | "endnote"; id: string }) => void;
  /** An edit was refused because it touches a locked content control. */
  onLocked?: () => void;
  /** Called after an edit that changed the parts. */
  onPartsChange?: (parts: DocumentParts) => void;
}

const linkShortcut = ({ onEditLink }: DoclightOptions): Record<string, Command> =>
  (onEditLink ? { "Mod-Shift-k": () => (onEditLink(), true) } : {});

/** Selects the equation at `pos` and asks for its editor. Those in a locked control stay closed. */
function editEquation(view: EditorView, pos: number, { onEditEquation, onLocked }: DoclightOptions): boolean {
  if (!onEditEquation || !view.editable || view.state.doc.nodeAt(pos)?.type.name !== "math") return false;
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
  if (lockTest(view.state.doc)(pos, pos + 1)) onLocked?.();
  else onEditEquation({ pos });
  return true;
}
const equationShortcut = (options: DoclightOptions): Command => (state, _dispatch, view) =>
  Boolean(view) && state.selection instanceof NodeSelection && editEquation(view!, state.selection.from, options);

const authorOf = (options: DoclightOptions) => () => options.author?.() || "Doclight";

/** Pictures and drawings, in the text and inside shapes. */
const objectViews = (options: DoclightOptions): Record<string, NodeViewConstructor> => ({
  image: (node, view, getPos) => new ImageView(node, view, getPos, options.resolveMedia ?? (() => null)),
  rawInline: (node) => new RawView(node, options),
});

function interactionPlugin(options: DoclightOptions): Plugin {
  const objects = objectViews(options);
  return new Plugin({
    props: {
      nodeViews: {
        table: (node, view) => new TableNodeView(node, view),
        ...objects,
        math: (node, view) => new MathView(node, view),
        tab: (_node, view) => new TabView(view),
        shape: (node, view, getPos) => new ShapeView(node, view, getPos, {
          author: authorOf(options),
          resolveDrawing: options.resolveDrawing,
          objects,
          plugins: () => nestedPlugins(view, options),
        }),
      },
      handleClick(_view, _pos, event) {
        if (!(event.ctrlKey || event.metaKey)) return false;
        const link = (event.target as HTMLElement).closest?.("a.dl-link");
        if (!link || !options.onOpenLink) return false;
        const [href, anchor] = (link.getAttribute("href") ?? "").split("#");
        event.preventDefault();
        options.onOpenLink({ href: href || null, anchor: anchor || null });
        return true;
      },
      handleClickOn(_view, _pos, node, _nodePos, _event, direct) {
        const kind = node.type.name === "footnoteRef" ? "footnote" : node.type.name === "endnoteRef" ? "endnote" : null;
        if (!direct || !kind || !options.onOpenNote) return false;
        options.onOpenNote({ kind, id: node.attrs.noteId });
        return true;
      },
      handleDoubleClickOn(view, _pos, node, nodePos, _event, direct) {
        if (!direct || node.type.name !== "rawInline" || node.attrs.label !== "ole") return direct && editEquation(view, nodePos, options);
        options.onOpenEmbedded?.();
        return true;
      },
      // Links are edited, not followed, so the browser must not navigate.
      handleDOMEvents: {
        click(_view, event) {
          if ((event.target as HTMLElement).closest?.("a")) event.preventDefault();
          return false;
        },
      },
    },
    view: (view) => {
      let parts = getParts(view.state);
      return {
        update() {
          const next = getParts(view.state);
          if (next === parts) return;
          parts = next;
          options.onPartsChange?.(next);
        },
      };
    },
  });
}

/** For text inside shapes. History stays in the document's editor, so undoing goes there. */
function nestedPlugins(outer: EditorView, options: DoclightOptions): Plugin[] {
  const { "Mod-Alt-f": _note, "Mod-Alt-d": _endnote, ...keys } = { ...doclightKeymap, ...options.shortcuts };
  const outside = (command: Command): Command => () => {
    command(outer.state, outer.dispatch, outer);
    return true;
  };
  return [
    partsPlugin(getParts(outer.state)), structurePlugin(), clipboardPlugin({ ...options, inStory: true }), autoCorrectPlugin(options.autoCorrect),
    keymap({ ...keys, "Mod-z": outside(undo), "Mod-y": outside(redo), "Mod-Shift-z": outside(redo) }), paragraphMarkPlugin(), wordSelectionPlugin(), controlsPlugin(), pairsPlugin(),
  ];
}

/** Plugins without a view of their own, enough to run and test commands on a bare state. */
export function createStatePlugins(parts: DocumentParts): Plugin[] {
  return [
    partsPlugin(parts), referencesPlugin(), structurePlugin(), findPlugin(), history({ newGroupDelay: 500 }), tableEditing(),
    paragraphMarkPlugin(), controlsPlugin(), pairsPlugin(), sectionsPlugin(),
  ];
}

export function createDoclightExtensions(options: DoclightOptions) {
  const behavior = Extension.create({
    name: "doclight",
    // Before Tiptap's own plugins, so these shortcuts win.
    priority: 1000,
    addProseMirrorPlugins() {
      return [
        ...createStatePlugins(options.parts),
        stylesheetPlugin(),
        clipboardPlugin(options),
        compositionPlugin(authorOf(options)),
        ...(options.listShortcuts === false ? [] : [listShortcuts()]),
        autoCorrectPlugin(options.autoCorrect),
        keymap({ Enter: equationShortcut(options) }),
        keymap({ ...doclightKeymap, ...linkShortcut(options), ...options.shortcuts }),
        homeKey(),
        wordSelectionPlugin(),
        clicksPlugin(options.inStory),
        columnWidthPlugin(),
        columnResizing({ View: null, handleWidth: 5, cellMinWidth: 20 }),
        tabsPlugin(),
        dropCursor({ color: "var(--dl-accent,#2563eb)", width: 2 }),
        gapCursor(),
        interactionPlugin(options),
        shapeFitPlugin(objectViews(options)),
        directTextPlugin(),
      ];
    },
    dispatchTransaction({ transaction, next }) {
      const { state } = this.editor;
      next(shouldTrack(state, transaction) ? trackTransaction(state, transaction, authorOf(options)()) : transaction);
      if (transaction.docChanged && this.editor.state === state) options.onLocked?.();
    },
  });
  return [...schemaExtensions, behavior];
}

/** Options for `new Editor()` or `useEditor()`. */
export function createDoclightEditorOptions(
  body: NodeJson, options: DoclightOptions,
): Pick<EditorOptions, "extensions" | "content" | "enableCoreExtensions" | "enableInputRules" | "enablePasteRules" | "coreExtensionOptions"> {
  return {
    extensions: createDoclightExtensions(options),
    content: body,
    // Replaced by the plugins above. `delete` would walk the document after every change.
    enableCoreExtensions: { keymap: false, delete: false, clipboardTextSerializer: false, textDirection: false },
    enableInputRules: false,
    enablePasteRules: false,
    coreExtensionOptions: {},
  };
}

/** Runs a command in an editor. */
export function run(editor: Editor, command: Command): boolean {
  return command(editor.state, (tr) => editor.view.dispatch(tr), editor.view);
}
/** Whether a command would do anything, to enable or disable its button. */
export const can = (editor: Editor, command: Command): boolean => command(editor.state);
