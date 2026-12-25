/**
 * Edits made with the editor's own commands, for page.ts. Each returns what it did, or
 * null when the document has nowhere to do it.
 */
import type { Editor } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import * as core from "@/editor/core";
import type { DocumentParts, MediaInfo, NodeJson } from "@/model/document";

export type Did = Record<string, unknown> | null;
interface Place { node: PmNode; pos: number }

export const COMMENTER = { name: "QA", initials: "QA" };

export const places = (editor: Editor, wanted: (node: PmNode, parent: PmNode | null) => boolean): Place[] => {
  const found: Place[] = [];
  editor.state.doc.descendants((node, pos, parent) => {
    if (wanted(node, parent)) found.push({ node, pos });
  });
  return found;
};
const isEntry = (node: PmNode) => {
  let found = false;
  node.descendants((child) => { found ||= child.type.name === "field" && /^\s*(TOC|PAGEREF _Toc)/.test(String(child.attrs.instr)); });
  return found;
};
/** Paragraphs of the body, outside tables and tables of contents, with some words. */
export const paragraphs = (editor: Editor) =>
  places(editor, (node, parent) => node.isTextblock && parent?.type.name === "doc" && /\p{L}{3,}.*\s.*\p{L}{3,}/u.test(node.textContent) && !isEntry(node));
export const cursor = (editor: Editor, at: number) => editor.commands.setTextSelection(at);
const did = (editor: Editor, command: Parameters<typeof core.run>[1], report: Record<string, unknown> = {}): Did =>
  (core.run(editor, command) ? report : null);

export function table(editor: Editor): (Place & { map: TableMap; cell: (row: number, col: number) => number }) | null {
  const place = places(editor, (node) => node.type.name === "table")
    .find(({ node }) => TableMap.get(node).width > 1 && TableMap.get(node).height > 1);
  if (!place) return null;
  const map = TableMap.get(place.node);
  return { ...place, map, cell: (row, col) => place.pos + 1 + map.map[row * map.width + col] };
}

/** With the cursor in the second row and column. */
const inTable = (act: (editor: Editor, at: NonNullable<ReturnType<typeof table>>) => Did) => (editor: Editor): Did => {
  const place = table(editor);
  if (!place) return null;
  cursor(editor, place.cell(1, 1) + 2);
  const { width, height } = place.map;
  const result = act(editor, place);
  return result && { rows: height, cols: width, ...result };
};

/** Two neighbours that can be merged: same size on the side they share. */
function pair(place: NonNullable<ReturnType<typeof table>>, down: boolean): [number, number] | null {
  const { map } = place;
  for (let row = 0; row < map.height - (down ? 1 : 0); row += 1) {
    for (let col = 0; col < map.width - (down ? 0 : 1); col += 1) {
      const [a, b] = [map.map[row * map.width + col], map.map[(row + (down ? 1 : 0)) * map.width + col + (down ? 0 : 1)]];
      const single = (pos: number) => {
        const { colspan, rowspan } = place.node.nodeAt(pos)!.attrs;
        return colspan === 1 && rowspan === 1;
      };
      if (a !== b && single(a) && single(b)) return [place.pos + 1 + a, place.pos + 1 + b];
    }
  }
  return null;
}
const merge = (down: boolean) => inTable((editor, place) => {
  const cells = pair(place, down);
  if (!cells) return null;
  editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, ...cells)));
  return did(editor, core.mergeCells);
});

/** Items of numbered lists: their labels have letters or digits. */
const numbered = (editor: Editor) => places(editor, (node) => node.isTextblock)
  .filter(({ pos }) => /[\p{L}\p{N}]/u.test(core.listLabelAt(editor.state, pos) ?? ""));

const threads = (editor: Editor) => core.getCommentThreads(editor.state).filter(({ pos }) => pos !== null);
export const at = (list: Place[], share: number) => list[Math.floor((list.length - 1) * share)];

export const COMMANDS: Record<string, (editor: Editor, media: MediaInfo | null) => Did> = {
  "row-insert": inTable((editor) => did(editor, core.addRow("after"))),
  "row-delete": inTable((editor) => did(editor, core.deleteRow)),
  "col-insert": inTable((editor) => did(editor, core.addColumn("after"))),
  "col-delete": inTable((editor) => did(editor, core.deleteColumn)),
  "merge-across": merge(false),
  "merge-down": merge(true),
  split: (editor) => merge(false)(editor) && did(editor, core.splitCell),
  "col-resize": inTable((editor, { node }) => did(editor, core.setColumnWidth(Math.round(core.columnWidths(node)[1] * 0.7)))),

  "image-insert": (editor, media) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place || !media) return null;
    cursor(editor, place.pos + 1 + place.node.content.size);
    return did(editor, core.insertImage({ media, alt: "QA image" }));
  },
  "image-resize": (editor) => {
    const place = places(editor, (node) => node.type.name === "image")[0];
    if (!place) return null;
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, place.pos)));
    return did(editor, core.resizeObject({ width: Math.round(place.node.attrs.width * 0.8) }));
  },

  /** The paragraph of a chart, a diagram, an embedded object or an image, copied and pasted at the end. */
  "object-copy": (editor) => {
    const holds = (node: PmNode) => node.type.name === "image" || node.type.name === "shape" || /<(c:chart|dgm:relIds|o:OLEObject)\b/.test(String(node.attrs.xml ?? ""));
    const list = places(editor, (node) => {
      let found = false;
      if (node.isTextblock) node.descendants((child) => { found ||= holds(child); });
      return found;
    });
    const target = paragraphs(editor).at(-1);
    if (!list.length || !target) return null;
    const clip = (type: string, clipboardData: DataTransfer) =>
      editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }));
    const rich = list.find(({ node }) => { let xml = false; node.descendants((child) => { xml ||= Boolean(child.attrs.xml); }); return xml; }) ?? list[0];
    const data = new DataTransfer();
    editor.commands.setTextSelection({ from: rich.pos + 1, to: rich.pos + 1 + rich.node.content.size });
    clip("copy", data);
    if (!data.types.length) throw new Error("nothing was copied");
    cursor(editor, target.pos + 1 + target.node.content.size);
    clip("paste", data);
    return {};
  },
  "list-level": (editor) => {
    const place = numbered(editor)[1];
    if (!place) return null;
    cursor(editor, place.pos + 1);
    return did(editor, core.changeListLevel(1));
  },
  "list-restart": (editor) => {
    const place = numbered(editor)[2];
    if (!place) return null;
    cursor(editor, place.pos + 1);
    return did(editor, core.restartNumbering(1));
  },

  "page-break": (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, place.pos + 1 + place.node.content.size);
    return did(editor, core.insertPageBreak);
  },
  "section-break": (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, place.pos + 1 + place.node.content.size);
    return did(editor, core.insertSectionBreak("nextPage"));
  },
  "footnote-new": (editor) => note(editor, "footnote"),
  "endnote-new": (editor) => note(editor, "endnote"),
  /** What the app does when a section has no header yet. */
  "header-new": (editor) => {
    const { state } = editor;
    const parts = core.getParts(state);
    const section = parts.sections[parts.finalSectionId];
    if (Object.keys(parts.stories).length) return null;
    const { tr } = state;
    core.setPart(state, tr, ["stories", "story1"], {
      kind: "header", doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "New header" }] }] },
    });
    core.setPart(state, tr, ["sections", section.id], { ...section, headers: { ...section.headers, default: "story1" }, dirty: true });
    editor.view.dispatch(tr);
    return {};
  },

  "comment-add": (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, place.pos + 3);
    return did(editor, core.addComment("A new comment", COMMENTER));
  },
  "comment-reply": (editor) => {
    const thread = threads(editor)[0];
    return thread ? did(editor, core.replyToComment(thread.comment.id, "A reply", COMMENTER)) : null;
  },
  "comment-resolve": (editor) => {
    const thread = threads(editor).find(({ comment }) => !comment.resolved);
    return thread ? did(editor, core.resolveComment(thread.comment.id), { author: thread.comment.author }) : null;
  },
  "comment-delete": (editor) => {
    const thread = threads(editor)[0];
    return thread ? did(editor, core.deleteComment(thread.comment.id), { removed: 1 + thread.replies.length }) : null;
  },

  "track-align": tracked((editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, place.pos + 1);
    return did(editor, core.setParagraph({ align: "right" }));
  }),
  "track-row-insert": tracked(inTable((editor) => did(editor, core.addRow("after")))),
  "track-row-delete": tracked(inTable((editor) => did(editor, core.deleteRow))),
  /** From the middle of a paragraph to the middle of the next. */
  "track-join": tracked((editor) => {
    const list = paragraphs(editor);
    const first = list.findIndex(({ node, pos }, index) => list[index + 1]?.pos === pos + node.nodeSize);
    if (first < 0) return null;
    const middle = ({ node, pos }: Place) => pos + 1 + Math.floor(node.content.size / 2);
    editor.commands.setTextSelection({ from: middle(list[first]), to: middle(list[first + 1]) });
    return did(editor, (state, dispatch) => (dispatch?.(state.tr.deleteSelection()), true));
  }),
  "accept-all": (editor) => did(editor, core.acceptAllChanges),
  "reject-all": (editor) => did(editor, core.rejectAllChanges),
};

function tracked(act: (editor: Editor, media: MediaInfo | null) => Did) {
  return (editor: Editor, media: MediaInfo | null): Did => {
    core.run(editor, core.setTrackChanges(true));
    return act(editor, media);
  };
}

function note(editor: Editor, kind: "footnote" | "endnote"): Did {
  const place = at(paragraphs(editor), 0.5);
  if (!place) return null;
  cursor(editor, place.pos + 1 + place.node.content.size);
  if (!core.run(editor, core.insertNote(kind))) return null;
  const store = kind === "footnote" ? "footnotes" : "endnotes";
  const parts = core.getParts(editor.state);
  const id = Object.keys(parts[store]).sort((a, b) => Number(b) - Number(a))[0];
  const doc = structuredClone(parts[store][id]);
  doc.content![0].content = [{ type: "text", text: "A new note" }];
  core.run(editor, core.setStory(store, id, doc));
  return { id };
}

/** Labels of the list items as the editor draws them, bullets left out. */
export const labels = (editor: Editor): string[] => numbered(editor).map(({ pos }) => core.listLabelAt(editor.state, pos)!);

export type Store = "header" | "footer" | "footnote" | "endnote";
/** The first header, footer or note with a word to edit, as a path in the parts. */
export function storyPath(parts: DocumentParts, kind: Store): string[] | null {
  const words = (doc: NodeJson) => /\p{L}{3,}/u.test(textOf(doc));
  if (kind === "header" || kind === "footer") {
    const id = Object.keys(parts.stories).find((key) => parts.stories[key].kind === kind && words(parts.stories[key].doc));
    return id ? ["stories", id, "doc"] : null;
  }
  const store = `${kind}s` as "footnotes" | "endnotes";
  const id = Object.keys(parts[store]).find((key) => words(parts[store][key]));
  return id ? [store, id] : null;
}
export const allStories = (parts: DocumentParts): string[][] => [
  ...Object.keys(parts.stories).map((id) => ["stories", id, "doc"]),
  ...(["footnotes", "endnotes"] as const).flatMap((store) => Object.keys(parts[store]).map((id) => [store, id])),
];
const textOf = (node: NodeJson): string => node.text ?? (node.content ?? []).map(textOf).join("");

// What a reader would miss, to compare pasted content with its source ---------------
const EMPHASIS = ["bold", "italic", "underline", "strike", "link", "vertAlign"];

/** One line per paragraph, with its emphasis, heading level, list label and place in a table. */
export function outline(editor: Editor, from: number, to: number): string[] {
  const { state } = editor;
  const resolver = core.getResolver(core.getParts(state));
  const lines: string[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "table") {
      const map = TableMap.get(node);
      lines.push(`table ${map.height}x${map.width}, ${new Set(map.map).size} cells`);
    }
    if (!node.isTextblock) return !node.isInline;
    const style = resolver.style(resolver.paragraphStyleId(node.attrs));
    const level = node.attrs.outlineLevel ?? style.paragraph.outlineLevel;
    const label = core.listLabelAt(state, pos);
    const pieces: { names: string; text: string }[] = [];
    node.descendants((child) => {
      const marks = child.marks.map((mark) => mark.type.name);
      // HTML has no character styles nor double strike, so what they look like is what counts.
      const styleId = child.marks.find((mark) => mark.type.name === "charStyle")?.attrs.styleId as string | undefined;
      if (styleId) marks.push(...Object.entries(resolver.style(styleId).run).flatMap(([name, value]) => (value ? [name] : [])));
      const names = [...new Set(marks.map((name) => (name === "doubleStrike" ? "strike" : name)))]
        .filter((name) => EMPHASIS.includes(name)).sort().join(" ");
      const text = child.isText ? child.text! : /image|math|footnoteRef|endnoteRef|shape|break|tab/i.test(child.type.name) ? `[${child.type.name}]` : "";
      if (text && pieces.at(-1)?.names === names) pieces.at(-1)!.text += text;
      else if (text) pieces.push({ names, text });
    });
    const text = pieces.map((piece) => (piece.names && piece.text.trim() ? `<${piece.names}>${piece.text}</>` : piece.text)).join("");
    if (text.trim()) lines.push([level !== undefined && level !== null && level < 9 ? `h${Number(level) + 1}` : "", label ? `(${/[\p{L}\p{N}]/u.test(label) ? label : "*"})` : "", text.trim()].filter(Boolean).join(" "));
    return false;
  });
  return lines;
}
