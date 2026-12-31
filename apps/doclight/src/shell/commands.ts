/** The commands of the shell. The ones of the panels are in `src/features`. */
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { copyWithoutColors } from "@/app/copy";
import { backend } from "@/app/backend";
import { registerCommands, type AppCommand, type CommandContext } from "@/app/commands";
import { closeDocument, insertImageFiles, newDocument, openWithDialog, pickImage, save, saveAs } from "@/app/files";
import { exportPdf, print } from "@/app/output";
import { getLanguage, setLanguage, t, type MessageKey } from "@/app/i18n";
import "@/app/locales/shell";
import { notify } from "@/app/messages";
import { prefs, setPrefs, stepZoom } from "@/app/prefs";
import { activate, activeDocument, activeEditor, documentOf, documents, pasting, type OpenDocument } from "@/app/session";
import { formatShortcut } from "@/app/shortcuts";
import { createStore } from "@/app/store";
import { editNote, editStoryOf, toggleVariant, unlinkStory } from "@/app/story";
import { toggleTheme } from "@/app/theme";
import { otherWindows } from "@/app/window-list";
import { sendDocument } from "@/app/windows";
import {
  addColumn, addRow, can, changeCase, changeListLevel, clearFormatting, continueNumbering, copyFormat, deleteColumn, deleteRow, deleteTable,
  distributeColumns, getContext, getFormatting, getParts, insertColumnBreak, insertField, insertNote, insertPageBreak, insertSectionBreak, insertShape, insertTable,
  mergeCells, pasteCopied, pasteFormat, pasteHtml, pasteText, redo, removeLink, removeList, restartNumbering, run, selectAll, setCells, setOrientation, setParagraph,
  setWrap, splitCell, stepFontSize, stepIndent, toggleHeaderRow, toggleList, toggleRun, toggleTableRegion, toggleVertAlign, undo, type Command,
  type CopiedFormat, type Formatting, type WrapMode,
} from "@/editor/core";
import type { IconName } from "@/ui/icons";
import { moveArea } from "./areas";

export const paletteOpen = createStore(false);
/** Whether there is a copied format to paste. */
const copied = createStore<CopiedFormat | null>(null);

type Key = MessageKey & `shell.${string}`;
type Extra = Partial<Omit<AppCommand, "id" | "label" | "run">>;

/** A command of the editor core. It gives the focus back to the text. */
function edit(id: string, label: Key, command: Command, extra: Extra = {}): AppCommand {
  return {
    id, label, enabled: ({ editor }) => can(editor, command),
    run: ({ editor }) => {
      run(editor, command);
      editor.view.focus();
    },
    ...extra,
  };
}
const app = (id: string, label: Key, action: (context: CommandContext) => unknown, extra: Extra = {}): AppCommand =>
  ({ id, label, run: (context) => void action(context), ...extra });

const formatting = (editor: Editor): Formatting => getFormatting(editor.state);
const toggled = (key: "bold" | "italic" | "strike" | "caps" | "smallCaps" | "hidden" | "underline") => ({ editor }: CommandContext) => {
  const { run: value, mixedRun } = formatting(editor);
  if (mixedRun.has(key)) return "mixed" as const;
  return key === "underline" ? Boolean(value.underline && value.underline.style !== "none") : Boolean(value[key]);
};
const vert = (value: "superscript" | "subscript") => ({ editor }: CommandContext) => formatting(editor).run.vertAlign === value;
const aligned = (value: string) => ({ editor }: CommandContext) => {
  const { paragraph, mixedParagraph } = formatting(editor);
  return !mixedParagraph.has("align") && (paragraph.align ?? "left") === value;
};
const listed = (kind: string) => ({ editor }: CommandContext) => formatting(editor).list?.kind === kind;
const target = (editor: Editor): OpenDocument => documentOf(editor) ?? activeDocument()!;
/** Pages, sections and notes belong to the document, never to a header. */
const inBody = ({ editor }: CommandContext) => !target(editor)?.story;
const inTable = ({ editor }: CommandContext) => getContext(editor.state).table !== null;
const selectedObject = (editor: Editor) => {
  const { selection } = editor.state;
  return selection instanceof NodeSelection ? selection.node : null;
};
const wrapOf = (editor: Editor): WrapMode | null => {
  const node = selectedObject(editor);
  if (!node || !["image", "shape"].includes(node.type.name)) return null;
  const { anchor } = node.attrs as { anchor: { wrap: string; behind?: boolean } | null };
  if (!anchor) return "inline";
  if (anchor.wrap === "none") return anchor.behind ? "behind" : "front";
  return anchor.wrap === "topAndBottom" ? "topAndBottom" : "square";
};

/** Word uses other letters in Spanish. Those of save, new and bold stay as everywhere, and there Ctrl+G saves too. */
const local = (es: string, en: string) => ({ get shortcut() { return getLanguage() === "es" ? es : en; } });

function clipboard(action: "cut" | "copy") {
  return ({ editor }: CommandContext) => {
    editor.view.focus();
    document.execCommand(action);
  };
}
async function paste(editor: Editor, plain: boolean): Promise<void> {
  editor.view.focus();
  try {
    const items = await navigator.clipboard.read();
    const find = (type: string) => items.find((item) => item.types.includes(type))?.getType(type);
    const html = plain ? undefined : await find("text/html");
    const text = await find("text/plain");
    const image = plain ? undefined : items.find((item) => item.types.some((type) => type.startsWith("image/")));
    const document = target(editor);
    const page = html && await html.text();
    if (page && pasteCopied(editor.view, page, (await text?.text()) ?? "")) return;
    if (page) pasteHtml(editor.view, page, { addMedia: async (blob) => backend.addMedia(document.id, new Uint8Array(await blob.arrayBuffer())) });
    else if (text) pasteText(editor.view, await text.text());
    else if (image) {
      const blob = await image.getType(image.types.find((type) => type.startsWith("image/"))!);
      await insertImageFiles(editor, [{ name: "", bytes: new Uint8Array(await blob.arrayBuffer()) }]);
    }
  } catch {
    notify({ text: t("shell.pasteBlocked", { key: formatShortcut(plain ? "Mod+Shift+V" : "Mod+V") }) });
  }
}

const step = (direction: 1 | -1) => () => {
  const { list, active } = documents.get();
  const at = list.findIndex((view) => view.key === active);
  activate(list[(at + direction + list.length) % list.length].key);
};

const file: AppCommand[] = [
  app("file.new", "shell.new", newDocument, { shortcut: "Mod+N" }),
  app("file.open", "shell.open", openWithDialog, { shortcut: "Mod+O" }),
  app("file.save", "shell.save", () => save(), { shortcut: "Mod+S", get alias() { return getLanguage() === "es" ? "Mod+G" : undefined; } }),
  app("file.saveAs", "shell.saveAs", () => saveAs(), { shortcut: "Mod+Shift+S" }),
  app("file.pdf", "shell.exportPdf", () => exportPdf()),
  app("file.pdfOriginal", "shell.exportPdfOriginal", () => exportPdf(undefined, "original")),
  app("file.print", "shell.print", () => print(), { shortcut: "Mod+P" }),
  app("file.close", "shell.close", () => closeDocument(), { shortcut: "Mod+W" }),
  app("file.reveal", "shell.showInFolder", () => backend.showInFolder(activeDocument()!.view.path!), { enabled: () => Boolean(activeDocument()?.view.path) }),
  app("window.new", "shell.toNewWindow", () => sendDocument(documents.get().active), { enabled: () => documents.get().list.length > 1 }),
  app("window.other", "shell.toOtherWindow", () => sendDocument(documents.get().active, { window: otherWindows.get()[0].label }), { enabled: () => otherWindows.get().length === 1 }),
  app("tab.next", "shell.nextTab", step(1), { shortcut: "Mod+Tab", enabled: () => documents.get().list.length > 1 }),
  app("tab.previous", "shell.previousTab", step(-1), { shortcut: "Mod+Shift+Tab", enabled: () => documents.get().list.length > 1 }),
];

/** In a list it changes the level, as Tab does. */
const indent = (direction: 1 | -1): Command => (state, dispatch, view) =>
  (getFormatting(state).list ? changeListLevel(direction) : stepIndent(direction))(state, dispatch, view);

const text: AppCommand[] = [
  edit("edit.undo", "shell.undo", undo, { icon: "undo", shortcut: "Mod+Z" }),
  edit("edit.redo", "shell.redo", redo, { icon: "redo", shortcut: "Mod+Y" }),
  app("edit.cut", "shell.cut", clipboard("cut"), { enabled: ({ editor }) => !editor.state.selection.empty, hidden: true }),
  app("edit.copy", "shell.copy", clipboard("copy"), { enabled: ({ editor }) => !editor.state.selection.empty, hidden: true }),
  app("edit.copyPlain", "shell.copyPlain", ({ editor }) => void copyWithoutColors(editor, { documentId: target(editor).id, onCopied: pasting(target(editor)).onCopied }), { enabled: ({ editor }) => !editor.state.selection.empty, shortcut: "Mod+Shift+C" }),
  app("edit.paste", "shell.paste", ({ editor }) => paste(editor, false), { hidden: true }),
  app("edit.pastePlain", "shell.pastePlain", ({ editor }) => paste(editor, true)),
  app("edit.selectAll", "shell.selectAll", ({ editor }) => {
    editor.view.focus();
    run(editor, selectAll);
  }, local("Mod+E", "Mod+A")),
  edit("format.bold", "shell.bold", toggleRun("bold"), { shortcut: "Mod+B", active: toggled("bold") }),
  edit("format.italic", "shell.italic", toggleRun("italic"), { shortcut: "Mod+I", active: toggled("italic") }),
  edit("format.underline", "shell.underline", toggleRun("underline"), { shortcut: "Mod+U", active: toggled("underline") }),
  edit("format.strike", "shell.strike", toggleRun("strike"), { active: toggled("strike") }),
  edit("format.superscript", "shell.superscript", toggleVertAlign("superscript"), { active: vert("superscript") }),
  edit("format.subscript", "shell.subscript", toggleVertAlign("subscript"), { active: vert("subscript") }),
  edit("format.smallCaps", "shell.smallCaps", toggleRun("smallCaps"), { active: toggled("smallCaps") }),
  edit("format.caps", "shell.caps", toggleRun("caps"), { active: toggled("caps") }),
  edit("format.hidden", "shell.hiddenText", toggleRun("hidden"), { active: toggled("hidden") }),
  edit("format.larger", "shell.larger", stepFontSize(1), { icon: "plus", shortcut: "Mod+Shift+." }),
  edit("format.smaller", "shell.smaller", stepFontSize(-1), { icon: "minus", shortcut: "Mod+Shift+," }),
  edit("format.upper", "shell.upper", changeCase("upper")),
  edit("format.lower", "shell.lower", changeCase("lower")),
  edit("format.title", "shell.title", changeCase("title")),
  edit("format.sentence", "shell.sentence", changeCase("sentence")),
  edit("format.clear", "shell.clear", clearFormatting),
  app("format.copy", "shell.copyFormat", ({ editor }) => copied.set(copyFormat(editor.state)), { shortcut: "Mod+Alt+C" }),
  app("format.paste", "shell.pasteFormat", ({ editor }) => {
    run(editor, pasteFormat(copied.get()!));
    editor.view.focus();
  }, { enabled: () => copied.get() !== null, shortcut: "Mod+Alt+V" }),
  edit("paragraph.left", "shell.left", setParagraph({ align: "left" }), Object.assign(local("Mod+Q", "Mod+L"), { icon: "left" as IconName, active: aligned("left") })),
  edit("paragraph.center", "shell.center", setParagraph({ align: "center" }), Object.assign(local("Mod+T", "Mod+E"), { icon: "center" as IconName, active: aligned("center") })),
  edit("paragraph.right", "shell.right", setParagraph({ align: "right" }), Object.assign(local("Mod+D", "Mod+R"), { icon: "right" as IconName, active: aligned("right") })),
  edit("paragraph.justify", "shell.justify", setParagraph({ align: "justify" }), { icon: "just", shortcut: "Mod+J", active: aligned("justify") }),
  edit("paragraph.indent", "shell.indentMore", indent(1), { shortcut: "Mod+M" }),
  edit("paragraph.outdent", "shell.indentLess", indent(-1), { shortcut: "Mod+Shift+M" }),
  edit("list.bullets", "shell.bullets", toggleList("bullet"), { icon: "bullets", shortcut: "Mod+Shift+L", active: listed("bullet") }),
  edit("list.numbers", "shell.numbers", toggleList("decimal"), { icon: "numbers", active: listed("decimal") }),
  edit("list.multilevel", "shell.multilevel", toggleList("outline"), { active: listed("outline") }),
  edit("list.restart", "shell.restart", restartNumbering(1)),
  edit("list.continue", "shell.continue", continueNumbering),
  edit("list.remove", "shell.removeList", removeList),
];

/** Inserts a note and opens it to write in it. */
const note = (kind: "footnote" | "endnote") => ({ editor }: CommandContext) => {
  if (!run(editor, insertNote(kind))) return;
  const ref = editor.state.selection.$from.nodeBefore;
  if (ref?.attrs.noteId) editNote(target(editor), { kind, id: ref.attrs.noteId as string });
};
const pageNumber = ({ editor }: CommandContext) => {
  const document = target(editor);
  if (!document.story) editStoryOf(document, "footer");
  const { story } = document;
  if (!story) return;
  run(story.editor, insertField("PAGE", "page", "1"));
  story.editor.view.focus();
};
const story = () => activeDocument()?.story ?? null;

const insert: AppCommand[] = [
  app("insert.image", "shell.image", ({ editor }) => pickImage(editor), { icon: "image" }),
  edit("insert.table", "shell.table", insertTable({ rows: 3, cols: 3 }), { icon: "table" }),
  edit("insert.textBox", "shell.shapeBox", insertShape({ fill: null }), { icon: "shape" }),
  edit("insert.rectangle", "shell.rectangle", insertShape({ textDoc: null })),
  edit("insert.ellipse", "shell.ellipse", insertShape({ geometry: "ellipse", width: 1_080_000, height: 1_080_000, textDoc: null })),
  edit("insert.line", "shell.lineShape", insertShape({ geometry: "line", height: 0, fill: null, textDoc: null, stroke: { color: "000000", width: 12700 } })),
  edit("insert.arrow", "shell.arrow", insertShape({ geometry: "rightArrow", height: 720_000, textDoc: null })),
  edit("insert.pageBreak", "shell.pageBreak", insertPageBreak, { icon: "break", shortcut: "Mod+Enter" }),
  edit("insert.columnBreak", "shell.columnBreak", insertColumnBreak, { shortcut: "Mod+Shift+Enter" }),
  edit("insert.section", "shell.section", insertSectionBreak("nextPage")),
  app("insert.footnote", "shell.footnote", note("footnote"), { icon: "foot", ...local("Mod+Alt+O", "Mod+Alt+F"), enabled: inBody }),
  app("insert.endnote", "shell.endnote", note("endnote"), { ...local("Mod+Alt+L", "Mod+Alt+D"), enabled: inBody }),
  app("insert.header", "shell.header", ({ editor }) => editStoryOf(target(editor), "header"), { icon: "hf" }),
  app("insert.footer", "shell.footer", ({ editor }) => editStoryOf(target(editor), "footer")),
  app("insert.pageNumber", "shell.pageNumber", pageNumber),
  app("story.first", "shell.firstPage", ({ editor }) => toggleVariant(target(editor), "first"), {
    hidden: true, active: ({ editor }) => {
      const id = story()?.request?.sectionId;
      return Boolean(id && getParts(target(editor).editor.state).sections[id]?.titlePage);
    },
  }),
  app("story.even", "shell.evenPages", ({ editor }) => toggleVariant(target(editor), "even"), {
    hidden: true, active: ({ editor }) => getParts(target(editor).editor.state).settings.evenAndOddHeaders,
  }),
  app("story.unlink", "shell.unlink", ({ editor }) => unlinkStory(target(editor)), { hidden: true, enabled: () => story()?.request?.inherited ?? false }),
  edit("story.pageCount", "shell.pageCount", insertField("NUMPAGES", "numPages", "1"), { hidden: true }),
  app("story.close", "shell.done", () => {
    story()?.close();
    activeEditor()?.view.focus();
  }, { hidden: true }),
];

const cellAlign = (value: "top" | "center" | "bottom") => ({ editor }: CommandContext) => {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "tableCell") return ($from.node(depth).attrs.vAlign ?? "top") === value;
  }
  return false;
};
const table: AppCommand[] = [
  edit("table.rowAbove", "shell.rowAbove", addRow("before"), { icon: "rowAbove" }),
  edit("table.rowBelow", "shell.rowBelow", addRow("after"), { icon: "rowBelow" }),
  edit("table.columnLeft", "shell.columnLeft", addColumn("before"), { icon: "colLeft" }),
  edit("table.columnRight", "shell.columnRight", addColumn("after"), { icon: "colRight" }),
  edit("table.deleteRow", "shell.deleteRow", deleteRow),
  edit("table.deleteColumn", "shell.deleteColumn", deleteColumn),
  edit("table.delete", "shell.deleteTable", deleteTable),
  edit("table.merge", "shell.mergeCells", mergeCells, { icon: "merge", enabled: ({ editor }) => getContext(editor.state).table?.canMerge ?? false }),
  edit("table.split", "shell.splitCell", splitCell, { icon: "split", enabled: ({ editor }) => getContext(editor.state).table?.canSplit ?? false }),
  edit("table.header", "shell.headerRow", toggleHeaderRow, {
    icon: "header", active: ({ editor }) => {
      const { $from } = editor.state.selection;
      for (let depth = $from.depth; depth > 0; depth -= 1) if ($from.node(depth).type.name === "tableRow") return Boolean($from.node(depth).attrs.header);
      return false;
    },
  }),
  edit("table.distribute", "shell.distribute", distributeColumns, { enabled: inTable }),
  edit("table.banded", "shell.bandedRows", toggleTableRegion("band1Horz")),
  edit("table.top", "shell.cellTop", setCells({ vAlign: "top" }), { enabled: inTable, active: cellAlign("top") }),
  edit("table.middle", "shell.cellMiddle", setCells({ vAlign: "center" }), { enabled: inTable, active: cellAlign("center") }),
  edit("table.bottom", "shell.cellBottom", setCells({ vAlign: "bottom" }), { enabled: inTable, active: cellAlign("bottom") }),
];

const wrap = (mode: WrapMode, label: Key, icon: IconName): AppCommand =>
  edit(`image.wrap.${mode}`, label, setWrap(mode), { icon, active: ({ editor }) => wrapOf(editor) === mode });
const object: AppCommand[] = [
  wrap("inline", "shell.wrapInline", "wInline"), wrap("square", "shell.wrapSquare", "wSquare"), wrap("topAndBottom", "shell.wrapTop", "wTop"),
  wrap("behind", "shell.wrapBehind", "wBehind"), wrap("front", "shell.wrapFront", "wFront"),
  app("image.change", "shell.changeImage", ({ editor }) => pickImage(editor, true), { icon: "image", enabled: ({ editor }) => selectedObject(editor)?.type.name === "image" }),
  edit("object.delete", "shell.removeObject", (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    dispatch?.(state.tr.deleteSelection());
    return true;
  }, { hidden: true }),
  edit("link.remove", "shell.removeLink", removeLink),
  edit("page.portrait", "shell.portrait", setOrientation("portrait")),
  edit("page.landscape", "shell.landscape", setOrientation("landscape")),
];

const view: AppCommand[] = [
  app("view.palette", "shell.palette", () => paletteOpen.set((open) => !open), { icon: "search", shortcut: "Mod+K", hidden: true }),
  app("view.nextArea", "shell.nextArea", () => moveArea(1), { shortcut: "F6", hidden: true }),
  app("view.previousArea", "shell.previousArea", () => moveArea(-1), { shortcut: "Shift+F6", hidden: true }),
  app("view.outline", "shell.toggleOutline", () => setPrefs({ outline: !outlineShown() }), { icon: "toc", active: outlineShown }),
  app("view.theme", "shell.theme", toggleTheme),
  app("view.web", "shell.webView", () => setPrefs({ view: prefs.get().view === "web" ? "pages" : "web" })),
  app("view.zoomIn", "shell.zoomIn", () => stepZoom(1), { shortcut: "Mod+Alt++" }),
  app("view.zoomOut", "shell.zoomOut", () => stepZoom(-1), { shortcut: "Mod+Alt+-" }),
  app("view.zoomReset", "shell.zoomReset", () => setPrefs({ zoom: 1 }), { shortcut: "Mod+0" }),
  app("view.spanish", "shell.uiSpanish", () => setLanguage("es"), { enabled: () => getLanguage() !== "es" }),
  app("view.english", "shell.uiEnglish", () => setLanguage("en"), { enabled: () => getLanguage() !== "en" }),
];

/** Below this width the outline starts closed, because the page needs the room. */
export const OUTLINE_ROOM = 1100;
export function outlineShown(): boolean {
  return prefs.get().outline ?? innerWidth >= OUTLINE_ROOM;
}

export function registerShellCommands(): void {
  registerCommands([...file, ...text, ...insert, ...table, ...object, ...view]);
}
/** These also work while typing in a field outside the document. */
export const WORKS_IN_FIELDS = /^(file|tab|view|window|find)\b/;
