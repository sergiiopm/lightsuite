/**
 * Clipboard. Copying writes clean HTML and text for other programs, plus the exact
 * content in a private format so nothing is lost between Doclight documents.
 */
import { Fragment, Slice, type Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection, handlePaste as pasteCells, isInTable } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import type { Comment, DocumentParts, MediaInfo, NodeJson, NumberingList, Section, Story, Style } from "@/model/document";
import { clearSelection, pasteInControl, separateSelection } from "../commands/controls";
import { currentParagraph, cursorNear, setAttrs, withoutContentMarks } from "../commands/util";
import { PartsBuilder, SOURCE_MEDIA, type Converted } from "../convert/builder";
import { blocksToHtml } from "../convert/html-export";
import { htmlToBlocks } from "../convert/html-import";
import { withLastParagraph, withRtfPictures } from "../convert/word-html";
import { markdownToDocument } from "../convert/markdown";
import { blocksToText, textToBlocks } from "../convert/text";
import { getParts, nextId, setPart } from "../parts";
import { maxObjectWidth } from "../commands/insert";
import { isWhole, mapParts, moveParts, partsOf } from "../media";
import { sectionsOf, withInherited } from "../plugins/sections";
import { EMU_PER_PX } from "../units";

export const SLICE_MIME = "application/x-doclight+json";
/** Pasting many images at once is limited so a page cannot fill the disk. */
const MAX_IMAGES = 200;

export type PasteMode = "source" | "merge" | "text";

export interface ClipboardOptions {
  /** Identifies this document, so content pasted in another one brings its lists and styles. */
  documentId?: string;
  /** For the text of a header, a note or a shape, which has no sections. */
  inStory?: boolean;
  /** `merge` (default) keeps structure and emphasis; `source` also fonts, sizes and colors. */
  pasteMode?: () => PasteMode;
  /** Stores a pasted image, normally with `docx_add_media`. Without it images are not pasted. */
  addMedia?: (image: Blob) => Promise<MediaInfo>;
  /** Brings images, charts and other parts of another document, with all they need. Null for what cannot come. */
  copyParts?: (ids: string[], fromDocument: string) => Promise<(MediaInfo | null)[]>;
  /** Something of this document is now in the clipboard. */
  onCopied?: () => void;
  /** Pieces that stayed out because they only work in the document they come from. */
  onNotPasted?: (count: number) => void;
  /** Comments that stayed out because, as in Word, only the text of the document can have them. */
  onCommentsNotPasted?: (count: number) => void;
  /** Address to use in copied HTML, usually a data URL already in memory. */
  copyMediaUrl?: (mediaId: string) => string | null;
}

interface Payload {
  documentId: string | null;
  content: NodeJson[];
  openStart: number;
  openEnd: number;
  styles: Record<string, Style>;
  lists: Record<string, NumberingList>;
  notes: Record<"footnotes" | "endnotes", Record<string, NodeJson>>;
  /** The sections whose end was copied, in order. As in Word, what follows the last end takes the section it is pasted in. */
  sections?: Section[];
  stories?: Record<string, Story>;
  comments?: Record<string, Comment>;
}

const AREAS = ["headers", "footers"] as const;
function walk(nodes: NodeJson[], visit: (node: NodeJson) => void) {
  for (const node of nodes) {
    visit(node);
    if (node.attrs?.textDoc) walk([node.attrs.textDoc as NodeJson], visit);
    if (node.content) walk(node.content, visit);
  }
}

/** Ids of the comments in some content and how much text each one covers. */
function commented(content: Fragment): Map<string, number> {
  const found = new Map<string, number>();
  content.descendants((node) => {
    if (node.isLeaf) for (const { type, attrs } of node.marks) if (type.name === "comment") found.set(attrs.id, (found.get(attrs.id) ?? 0) + node.nodeSize);
  });
  return found;
}
/** As in Word, a comment is copied with all of the text it is about, and not with a part of it. */
function commentsOf(slice: Slice, doc: PmNode, all: Record<string, Comment>): Record<string, Comment> {
  const copied = commented(slice.content);
  if (!copied.size) return {};
  const whole = commented(doc.content);
  const isCopied = (id: string | undefined) => id !== undefined && copied.has(id) && copied.get(id) === whole.get(id);
  // A reply goes with its comment.
  return Object.fromEntries(Object.entries(all).filter(([id, { parentId }]) => (parentId && all[parentId] ? isCopied(parentId) : isCopied(id))));
}

/** Closed blocks for the exporters, whatever the slice was cut from. */
function closedBlocks(slice: Slice): NodeJson[] {
  const blocks: NodeJson[] = [];
  slice.content.forEach((node) => {
    if (node.isInline) {
      const last = blocks.at(-1);
      if (last?.type === "paragraph" && last.attrs === undefined) last.content!.push(node.toJSON());
      else blocks.push({ type: "paragraph", content: [node.toJSON()] });
    } else if (node.type.name === "tableRow" || node.type.name === "tableCell") {
      const row = node.type.name === "tableRow" ? node.toJSON() : { type: "tableRow", content: [node.toJSON()] };
      if (blocks.at(-1)?.type !== "table") blocks.push({ type: "table", content: [] });
      blocks.at(-1)!.content!.push(row);
    } else blocks.push(node.toJSON());
  });
  return blocks;
}

function createPayload(slice: Slice, parts: DocumentParts, { documentId, inStory }: ClipboardOptions, doc?: PmNode): Payload {
  const payload: Payload = {
    documentId: documentId ?? null, content: slice.content.toJSON() ?? [], openStart: slice.openStart, openEnd: slice.openEnd,
    styles: {}, lists: {}, notes: { footnotes: {}, endnotes: {} }, comments: doc ? commentsOf(slice, doc, parts.comments) : {},
  };
  const addStyle = (id: unknown) => {
    for (let style = parts.styles.styles[String(id)]; style && !payload.styles[style.id]; style = parts.styles.styles[style.basedOn ?? ""]) {
      payload.styles[style.id] = style;
      addList(style.paragraph?.numbering?.numId);
    }
  };
  const addList = (id: string | undefined) => {
    if (id && parts.numbering.lists[id]) payload.lists[id] = parts.numbering.lists[id];
  };
  // The end of the last paragraph is only copied when it is whole.
  const ends = payload.content.slice(0, slice.openEnd ? -1 : undefined).flatMap(({ attrs }) => parts.sections[String(attrs?.sectionId)] ?? []);
  if (ends.length && doc && !inStory) {
    const all = sectionsOf(doc, parts);
    payload.sections = [withInherited(ends[0], all.slice(0, all.indexOf(ends[0]))), ...ends.slice(1)];
    payload.stories = {};
    for (const section of payload.sections) {
      for (const id of AREAS.flatMap((area) => Object.values(section[area]))) if (parts.stories[id]) payload.stories[id] = parts.stories[id];
    }
  }
  const look = (node: NodeJson) => {
    addStyle(node.attrs?.styleId);
    addList((node.attrs?.numbering as { numId: string } | null | undefined)?.numId);
    for (const mark of node.marks ?? []) if (mark.type === "charStyle") addStyle(mark.attrs?.styleId);
    const store = node.type === "footnoteRef" ? "footnotes" : node.type === "endnoteRef" ? "endnotes" : null;
    const id = String(node.attrs?.noteId);
    if (store && parts[store][id] && !payload.notes[store][id]) {
      payload.notes[store][id] = parts[store][id];
      walk([parts[store][id]], look);
    }
  };
  walk([...payload.content, ...Object.values(payload.stories ?? {}).map((story) => story.doc)], look);
  walk(Object.values(payload.comments!).map((comment) => comment.doc), look);
  return payload;
}

/** What goes to the clipboard for a slice. */
export function serializeSlice(slice: Slice, parts: DocumentParts, options: ClipboardOptions = {}, doc?: PmNode) {
  const blocks = closedBlocks(slice);
  return {
    html: blocksToHtml(blocks, parts, { mediaUrl: options.copyMediaUrl }),
    text: blocksToText(blocks, parts),
    data: JSON.stringify(createPayload(slice, parts, options, doc)),
  };
}

function writeSelection(view: EditorView, event: ClipboardEvent, options: ClipboardOptions): boolean {
  const { selection } = view.state;
  if (selection.empty || !event.clipboardData) return false;
  writeCopied(event, serializeSlice(selection.content(), getParts(view.state), options, view.state.doc), options);
  return true;
}

/** Content copied from Doclight, adapted to the document it is pasted in. */
function adoptPayload(payload: Payload, state: EditorState, options: ClipboardOptions): { slice: Slice; patches: Converted["patches"]; content: NodeJson[] } {
  const parts = getParts(state);
  const builder = new PartsBuilder(parts);
  const sameDocument = Boolean(payload.documentId) && payload.documentId === options.documentId;
  const lists = new Map<string, string>();
  const listId = (id: string) => {
    if (sameDocument && parts.numbering.lists[id]) return id;
    let mapped = lists.get(id);
    if (!mapped && payload.lists[id]) lists.set(id, (mapped = builder.list(payload.lists[id].levels)));
    return mapped ?? "0";
  };
  // The same style has another id in a document made in another language: Word looks at the name.
  const known = new Map(Object.values(parts.styles.styles).map((style) => [`${style.type} ${style.name.toLowerCase()}`, style.id]));
  const styleId = <T,>(id: T): T | string => {
    const style = payload.styles[String(id)];
    return (style && !parts.styles.styles[style.id] && known.get(`${style.type} ${style.name.toLowerCase()}`)) || id;
  };
  for (const [id, style] of Object.entries(payload.styles)) {
    if (builder.parts.styles.styles[id] || styleId(id) !== id) continue;
    const numbering = style.paragraph?.numbering;
    builder.set(["styles", "styles", id], {
      ...style, dirty: true, ...(style.basedOn && { basedOn: styleId(style.basedOn) }), ...(style.next && { next: styleId(style.next) }),
      ...(numbering && { paragraph: { ...style.paragraph, numbering: { ...numbering, numId: listId(numbering.numId) } } }),
    });
  }
  const bookmarks = new Set<string>();
  const comments = new Set<string>();
  state.doc.descendants((node) => {
    if (node.type.name === "bookmarkStart") bookmarks.add(node.attrs.name);
    for (const mark of node.marks) if (mark.type.name === "comment") comments.add(mark.attrs.id);
  });
  const comment = new Map<string, string>();
  /** The comment itself when it was cut and is pasted back, and a new one with its author and date otherwise. */
  const commentId = (id: string): string | null => {
    const source = payload.comments?.[id];
    if (options.inStory || !source) return null;
    const done = comment.get(id);
    if (done !== undefined) return done;
    const parent = source.parentId ? payload.comments?.[source.parentId] : undefined;
    const wasCut = sameDocument && Boolean(parts.comments[id]) && !comments.has(id) && !(parent && comments.has(parent.id));
    const own = wasCut ? id : nextId([...Object.keys(builder.parts.comments), ...comments], 0);
    comment.set(id, own);
    if (!wasCut) {
      const { parentId: _, ...rest } = source;
      builder.set(["comments", own], { ...rest, id: own, ...(parent && { parentId: commentId(parent.id) }) });
      builder.set(["comments", own, "doc"], adopt([source.doc])[0]);
    }
    return own;
  };
  const dropped = new Set<unknown>();
  const sections = new Map<string, string>();
  const adopt = (nodes: NodeJson[]): NodeJson[] => nodes.flatMap((node): NodeJson[] => {
    const attrs = { ...node.attrs };
    if (node.type === "bookmarkStart" && bookmarks.has(String(attrs.name))) {
      dropped.add(attrs.id);
      return [];
    }
    if (node.type === "bookmarkEnd" && dropped.has(attrs.id)) return [];
    // A pasted reference is a new note with the same text.
    const store = node.type === "footnoteRef" ? "footnotes" : node.type === "endnoteRef" ? "endnotes" : null;
    if (store) {
      const source = payload.notes[store][String(attrs.noteId)];
      if (!source) return [];
      const ids = Object.keys(builder.parts[store]).map(Number).filter(Number.isFinite);
      attrs.noteId = String(Math.max(0, ...ids) + 1);
      builder.set([store, String(attrs.noteId)], source);
      builder.set([store, String(attrs.noteId)], adopt([source])[0]);
    }
    const numbering = attrs.numbering as { numId: string; level: number } | null | undefined;
    if (numbering && numbering.numId !== "0") attrs.numbering = { ...numbering, numId: listId(numbering.numId) };
    if (attrs.styleId) attrs.styleId = styleId(attrs.styleId);
    if ("sectionId" in attrs) attrs.sectionId = sections.get(String(attrs.sectionId)) ?? null;
    if (attrs.textDoc) attrs.textDoc = adopt([attrs.textDoc as NodeJson])[0];
    if ("change" in attrs) attrs.change = null;
    // What is around rows and cells stays where it was copied from.
    if ("lock" in attrs) Object.assign(attrs, { lock: null, controls: null });
    if (node.marks?.some((mark) => mark.type === "deletion")) return [];
    const marks = node.marks?.flatMap((mark) => {
      if (["insertion", "formatChange"].includes(mark.type)) return [];
      if (mark.type === "charStyle") return { ...mark, attrs: { ...mark.attrs, styleId: styleId(mark.attrs?.styleId) } };
      if (mark.type !== "comment") return mark;
      const id = commentId(String(mark.attrs?.id));
      return id === null ? [] : { ...mark, attrs: { ...mark.attrs, id } };
    });
    return [{ ...node, ...(node.attrs && { attrs }), ...(node.marks && { marks }), ...(node.content && { content: adopt(node.content) }) }];
  });
  if (state.selection.$from.depth <= 1 && !options.inStory && payload.sections) {
    const stories = new Map<string, string>();
    for (const [id, story] of Object.entries(payload.stories ?? {})) {
      const own = `pasted${nextId(Object.keys(builder.parts.stories).map((key) => key.replace(/\D/g, "")))}`;
      stories.set(id, own);
      builder.set(["stories", own], { ...story, doc: { ...story.doc, content: adopt(story.doc.content ?? []) } });
    }
    for (const section of payload.sections) {
      const own = `pasted${nextId(Object.keys(builder.parts.sections).map((key) => key.replace(/\D/g, "")))}`;
      sections.set(section.id, own);
      const [headers, footers] = AREAS.map((area) => Object.fromEntries(Object.entries(section[area]).flatMap(([kind, id]) => {
        const story = stories.get(id);
        return story ? [[kind, story]] : [];
      })));
      // The printer of the other document and the pictures of its borders stay there.
      const raw = section.raw?.replace(/<w:printerSettings\b[^>]*?(?:\/>|>.*?<\/w:printerSettings>)/gs, "")
        .replace(/<w:(?:top|left|bottom|right)\b[^>]*\sr:\w+=[^>]*\/>/g, "");
      builder.set(["sections", own], { ...section, id: own, headers, footers, ...(raw && { raw }), dirty: true });
    }
  }
  const content = adopt(payload.content);
  // Replies without a mark of their own.
  for (const id of comment.size ? Object.keys(payload.comments ?? {}) : []) if (comment.has(payload.comments![id].parentId ?? "")) commentId(id);
  const fragment = Fragment.fromJSON(state.schema, content);
  const probe = Slice.maxOpen(fragment);
  const slice = new Slice(fragment, Math.min(payload.openStart, probe.openStart), Math.min(payload.openEnd, probe.openEnd));
  return { slice, patches: builder.patches, content };
}

function applyPatches(state: EditorState, tr: Transaction, patches: Converted["patches"]) {
  for (const { path, value } of patches) setPart(state, tr, path, value);
}

const childrenOf = (fragment: Fragment): PmNode[] => Array.from({ length: fragment.childCount }, (_, index) => fragment.child(index));
const isPlain = (node: PmNode) => node.isTextblock && !node.attrs.styleId && !node.attrs.numbering && !node.attrs.sectionId;

/**
 * A paragraph's formatting travels with its end, as in Word: the first pasted paragraph
 * brings its style and list if it has any, and the text after the cursor keeps the one it had. A section ends
 * where it did.
 */
function replaceWithBlocks(tr: Transaction, slice: Slice): Transaction {
  const line = pasteInControl(separateSelection(tr), childrenOf(slice.content), withoutContentMarks(tr.selection.$from.marks()));
  if (line) return tr.replaceSelection(new Slice(line, 0, 0));
  const { $from, $to } = tr.selection;
  const start = $from.parent.isTextblock ? $from.before() : -1;
  const first = slice.content.firstChild;
  const target = $to.parent;
  const { sectionId } = target.attrs;
  const hasTail = $to.parentOffset < target.content.size;
  const steps = tr.mapping.maps.length;
  const after = target.isTextblock ? $to.after() : -1;
  tr.replaceSelection(slice);
  if (start < 0 || after < 0 || slice.content.childCount < 2) return tr;
  if (slice.openStart && first!.isTextblock && !isPlain(first!) && tr.doc.nodeAt(start)?.isTextblock) {
    tr.setNodeMarkup(start, undefined, first!.attrs, first!.marks);
  }
  const { $from: $end } = tr.selection;
  if (slice.openEnd && hasTail && $end.parent.isTextblock && $end.before() !== start) {
    setAttrs(tr, $end.before(), target.attrs);
  }
  if (sectionId) {
    let last = -1;
    tr.doc.nodesBetween(start, tr.mapping.slice(steps).map(after), (node, pos) => {
      if (!node.isTextblock) return false;
      if (node.attrs.sectionId === sectionId) setAttrs(tr, pos, { sectionId: null });
      last = pos;
      return false;
    });
    if (last >= 0) setAttrs(tr, last, { sectionId });
  }
  return tr;
}

/** Inserts closed blocks: inside the line when it is just text, as paragraphs of their own otherwise. */
export function insertBlocks(state: EditorState, tr: Transaction, content: NodeJson[]): Transaction {
  const nodes = content.map((block) => state.schema.nodeFromJSON(block));
  const line = pasteInControl(separateSelection(tr), nodes, withoutContentMarks(state.storedMarks ?? tr.selection.$from.marks()));
  if (line) return tr.replaceSelection(new Slice(line, 0, 0)).scrollIntoView();
  if (nodes.length === 1 && isPlain(nodes[0])) {
    const marks = (state.storedMarks ?? state.selection.$from.marks()).filter((mark) => !["link", "comment"].includes(mark.type.name));
    const inline: PmNode[] = [];
    // Pasted text takes the formatting at the cursor where it has none of its own.
    nodes[0].forEach((node) => inline.push(node.mark(marks.reduce((set, mark) => (mark.type.isInSet(set) ? set : mark.addToSet(set)), node.marks))));
    tr.replaceSelection(new Slice(Fragment.from(inline), 0, 0));
    return tr.scrollIntoView();
  }
  if (!tr.selection.empty) tr.deleteSelection();
  const paragraph = currentParagraph(tr);
  if (!paragraph) return tr.replaceSelection(new Slice(Fragment.from(nodes), 0, 0)).scrollIntoView();
  const last = nodes[nodes.length - 1];
  if (paragraph.node.content.size === 0) {
    const from = paragraph.pos;
    const $pos = tr.doc.resolve(from);
    const needsEnd = last.type.name === "table" && $pos.index() === $pos.parent.childCount - 1;
    // The section end stays where it was.
    const keepsSection = paragraph.node.attrs.sectionId && !last.isTextblock;
    if (needsEnd || keepsSection) nodes.push(state.schema.nodes.paragraph.create({ sectionId: paragraph.node.attrs.sectionId }));
    tr.replaceWith(from, from + paragraph.node.nodeSize, nodes);
    const end = from + nodes.reduce((sum, node) => sum + node.nodeSize, 0);
    if (paragraph.node.attrs.sectionId && last.isTextblock) setAttrs(tr, end - last.nodeSize, { sectionId: paragraph.node.attrs.sectionId });
    return cursorNear(tr, end - 1, -1).scrollIntoView();
  }
  const { $to } = tr.selection;
  const joinsTail = last.isTextblock && (isPlain(last) || $to.parentOffset === $to.parent.content.size);
  return replaceWithBlocks(tr, new Slice(Fragment.from(nodes), isPlain(nodes[0]) ? 1 : 0, joinsTail ? 1 : 0)).scrollIntoView();
}

const MARKDOWN = [/^#{1,6} \S/m, /^\s*[-*+] \S/m, /^\s*\d+[.)] \S/m, /\*\*[^*\n]+\*\*/, /\[[^\]\n]+\]\([^)\s]+\)/, /^```/m, /^\|.+\|\s*\n\|[\s:|-]+\|/m, /^> \S/m];
/** Needs two different signs, or one that is hard to write by accident. */
export function looksLikeMarkdown(text: string): boolean {
  const signs = MARKDOWN.filter((pattern) => pattern.test(text)).length;
  return signs >= 2 || /^```/m.test(text) || MARKDOWN[6].test(text) || /^(?:\s*[-*+] \S.*\n){2,}/m.test(`${text}\n`) || /^#{1,6} \S.*\n\s*\n/.test(text);
}

async function storeImages(converted: Converted, options: ClipboardOptions): Promise<{ content: NodeJson[]; media: MediaInfo[] }> {
  const stored = new Map<string, MediaInfo | null>();
  const ids: string[] = [];
  walk(converted.content, (node) => {
    if (node.type === "image" && String(node.attrs?.mediaId).startsWith(SOURCE_MEDIA)) ids.push(String(node.attrs!.mediaId));
  });
  for (const id of new Set(ids.slice(0, MAX_IMAGES))) {
    const url = id.slice(SOURCE_MEDIA.length);
    // Only images already in the clipboard: fetching the others would tell the site about the paste.
    if (!options.addMedia || !/^(data:image\/|blob:)/i.test(url)) continue;
    try {
      stored.set(id, await options.addMedia(await (await fetch(url)).blob()));
    } catch {
      stored.set(id, null);
    }
  }
  const replace = (nodes: NodeJson[]): NodeJson[] => nodes.flatMap((node): NodeJson[] => {
    if (node.type === "image" && String(node.attrs?.mediaId).startsWith(SOURCE_MEDIA)) {
      const media = stored.get(String(node.attrs!.mediaId));
      if (media) return [{ ...node, attrs: { ...node.attrs, mediaId: media.id } }];
      return node.attrs?.alt ? [{ type: "text", text: String(node.attrs.alt) }] : [];
    }
    return [node.content ? { ...node, content: replace(node.content) } : node];
  });
  const media = [...stored.values()].filter((item): item is MediaInfo => item !== null);
  return { content: replace(converted.content), media };
}

function dispatchConverted(view: EditorView, converted: Converted, extra: MediaInfo[] = []) {
  const { state } = view;
  if (view.isDestroyed) return;
  const { tr } = state;
  applyPatches(state, tr, converted.patches.filter(({ path }) => !(path[0] === "media" && path[1].startsWith(SOURCE_MEDIA))));
  for (const media of extra) setPart(state, tr, ["media", media.id], media);
  const tables = converted.content.filter((block) => block.type === "table");
  if (isInTable(state) && tables.length === 1 && converted.content.every((block) => block.type === "table" || !block.content?.length)) {
    const slice = new Slice(Fragment.from(state.schema.nodeFromJSON(tables[0])), 0, 0);
    if (tr.docChanged) view.dispatch(tr.setMeta("addToHistory", false));
    if (pasteCells(view, new Event("paste") as ClipboardEvent, slice)) return;
  }
  view.dispatch(insertBlocks(view.state, view.state === state ? tr : view.state.tr, converted.content)
    .setMeta("paste", true).setMeta("uiEvent", "paste"));
}

export function pasteHtml(view: EditorView, html: string, options: ClipboardOptions = {}, mode: PasteMode = "merge") {
  const parts = getParts(view.state);
  const converted = htmlToBlocks(html, parts, { formatting: mode === "source" ? "source" : "merge" });
  finishPaste(view, converted, options);
}

function finishPaste(view: EditorView, converted: Converted, options: ClipboardOptions) {
  const hasImages = converted.patches.some(({ path }) => path[0] === "media");
  if (!hasImages) {
    dispatchConverted(view, converted);
    return;
  }
  void storeImages(converted, options).then(({ content, media }) => dispatchConverted(view, { ...converted, content }, media));
}

export function pasteText(view: EditorView, text: string, options: ClipboardOptions = {}, markdown = false) {
  if (markdown) finishPaste(view, markdownToDocument(text, getParts(view.state)), options);
  else {
    // The last line break of a copied line would leave an empty paragraph.
    const blocks = textToBlocks(text.replace(/\r?\n$/, ""));
    view.dispatch(insertBlocks(view.state, view.state.tr, blocks).setMeta("paste", true).setMeta("uiEvent", "paste"));
  }
}

function pasteImages(view: EditorView, files: File[], options: ClipboardOptions) {
  void Promise.all(files.map((file) => options.addMedia!(file))).then((items) => {
    const { state } = view;
    const { tr } = state;
    const available = maxObjectWidth(state);
    const content = items.map((media): NodeJson => {
      setPart(state, tr, ["media", media.id], media);
      const width = (media.width ?? 320) * EMU_PER_PX;
      const scale = Math.min(1, available / width);
      return { type: "image", attrs: { mediaId: media.id, width: Math.round(width * scale), height: Math.round((media.height ?? 240) * EMU_PER_PX * scale) } };
    });
    view.dispatch(insertBlocks(state, tr, [{ type: "paragraph", content }]).setMeta("paste", true));
  });
}

/** What goes in the place of something that cannot come. */
function instead(node: NodeJson): NodeJson | null {
  const text = String(node.attrs?.text ?? "");
  const line = text ? [{ type: "text", text }] : [];
  return node.type === "rawBlock" ? { type: "paragraph", content: line } : line[0] ?? null;
}

function pastePayload(view: EditorView, payload: Payload, options: ClipboardOptions) {
  const isForeign = Boolean(options.copyParts) && payload.documentId !== (options.documentId ?? null);
  const apply = (parts: Map<string, MediaInfo> = new Map()) => {
    if (view.isDestroyed) return;
    const { state } = view;
    let lost = 0;
    const came = (id: string) => parts.has(id);
    const bring = (node: NodeJson): NodeJson | null => {
      if (isWhole(node, came) && (!node.attrs?.mediaId || came(String(node.attrs.mediaId)))) return moveParts(node, (id) => parts.get(id)?.id);
      // A picture or a box can be made again without the rest of what it had.
      if (node.type === "shape" || (node.type === "image" && came(String(node.attrs?.mediaId)))) {
        return moveParts({ ...node, attrs: { ...node.attrs, raw: null, links: null } }, (id) => parts.get(id)?.id);
      }
      lost += 1;
      return instead(node);
    };
    const swap = (nodes: NodeJson[]): NodeJson[] => (isForeign ? nodes.flatMap((node) => mapParts(node, bring) ?? []) : nodes);
    const stories = payload.stories && Object.fromEntries(Object.entries(payload.stories).map(([id, story]) => [id, { ...story, doc: swap([story.doc])[0] }]));
    const notes = Object.fromEntries(Object.entries(payload.notes).map(([kind, all]) =>
      [kind, Object.fromEntries(Object.entries(all).map(([id, note]) => [id, swap([note])[0]]))])) as Payload["notes"];
    const comments = Object.fromEntries(Object.entries(payload.comments ?? {}).map(([id, comment]) => [id, { ...comment, doc: swap([comment.doc])[0] }]));
    const { slice, patches } = adoptPayload({ ...payload, content: swap(payload.content), notes, comments, ...(stories && { stories }) }, state, options);
    if (lost) options.onNotPasted?.(lost);
    const left = options.inStory ? Object.keys(comments).length : 0;
    if (left) options.onCommentsNotPasted?.(left);
    const images = [...parts.values()].filter(({ mime }) => mime.startsWith("image/"));
    if (state.selection instanceof CellSelection || (isInTable(state) && /table/.test(slice.content.firstChild?.type.name ?? ""))) {
      const { tr } = state;
      applyPatches(state, tr, patches);
      for (const info of images) setPart(state, tr, ["media", info.id], info);
      if (tr.docChanged || tr.steps.length) view.dispatch(tr.setMeta("addToHistory", false));
      if (pasteCells(view, new Event("paste") as ClipboardEvent, slice)) return;
      return void place(view, view.state.tr, slice);
    }
    const { tr } = state;
    applyPatches(state, tr, patches);
    for (const info of images) setPart(state, tr, ["media", info.id], info);
    place(view, tr, slice);
  };
  const foreign = new Set<string>();
  if (isForeign) {
    const all = [...payload.content, ...Object.values(payload.stories ?? {}).map((story) => story.doc), ...Object.values(payload.notes).flatMap((notes) => Object.values(notes)),
      ...Object.values(payload.comments ?? {}).map((comment) => comment.doc)];
    for (const node of all) mapParts(node, (one) => (partsOf(one).forEach((id) => foreign.add(id)), one));
  }
  if (!foreign.size) return apply();
  const ids = [...foreign];
  void options.copyParts!(ids, payload.documentId ?? "").catch(() => []).then((infos: (MediaInfo | null)[]) =>
    apply(new Map(ids.flatMap((id, index) => (infos[index] ? [[id, infos[index]]] : [])))));
}

function place(view: EditorView, tr: Transaction, slice: Slice) {
  const first = slice.content.firstChild;
  if (first && !first.isInline && slice.openStart === 0 && slice.openEnd === 0) insertBlocks(view.state, tr, slice.content.toJSON());
  else replaceWithBlocks(tr, slice).scrollIntoView();
  view.dispatch(tr.setMeta("paste", true).setMeta("uiEvent", "paste"));
}

/** The last copy, for a paste that starts in a menu: the browser does not give our format there. */
let copied: { text: string; data: string } | null = null;
const sameLines = (text: string) => text.replace(/\r\n?/g, "\n");
export function pasteCopied(view: EditorView, html: string, text: string): boolean {
  const options = clipboardKey.get(view.state)?.spec.options as ClipboardOptions | undefined;
  if (!copied || !options || !html || sameLines(text) !== copied.text || (!text && /<img\b/i.test(html))) return false;
  if (options.pasteMode?.() === "text") return false;
  pastePayload(view, JSON.parse(copied.data) as Payload, options);
  return true;
}
/** Leaves a copy in the clipboard event. */
export function writeCopied(event: ClipboardEvent, { html, text, data }: { html: string; text: string; data: string }, options: Pick<ClipboardOptions, "onCopied">) {
  event.preventDefault();
  event.clipboardData!.clearData();
  event.clipboardData!.setData("text/html", html);
  event.clipboardData!.setData("text/plain", text.replace(/\n/g, "\r\n"));
  event.clipboardData!.setData(SLICE_MIME, data);
  copied = { text: sameLines(text), data };
  options.onCopied?.();
}

function handlePaste(view: EditorView, event: ClipboardEvent, options: ClipboardOptions, plain: boolean): boolean {
  const data = event.clipboardData;
  if (!data || !view.editable) return false;
  event.preventDefault();
  const mode = plain ? "text" : (options.pasteMode?.() ?? "merge");
  const own = data.getData(SLICE_MIME);
  const html = data.getData("text/html");
  const text = data.getData("text/plain") || data.getData("text/uri-list");
  if (mode !== "text") {
    if (own) {
      try {
        pastePayload(view, JSON.parse(own) as Payload, options);
        return true;
      } catch {
        // Not ours after all: the HTML has the same content.
      }
    }
    const images = Array.from(data.files).filter((file) => file.type.startsWith("image/"));
    if (images.length && options.addMedia && !text) {
      pasteImages(view, images, options);
      return true;
    }
    if (html) {
      const rtf = () => data.getData("text/rtf");
      const whole = withLastParagraph(html, rtf);
      pasteHtml(view, options.addMedia ? withRtfPictures(whole, rtf) : whole, options, mode);
      return true;
    }
  }
  if (text) pasteText(view, text, options, mode !== "text" && looksLikeMarkdown(text));
  return true;
}

const clipboardKey = new PluginKey("clipboard");
export function clipboardPlugin(options: ClipboardOptions): Plugin {
  let shift = false;
  return new Plugin({
    key: clipboardKey,
    options,
    props: {
      handleDOMEvents: {
        keydown(_view, event) {
          shift = event.shiftKey;
          return false;
        },
        copy: (view, event) => writeSelection(view, event, options),
        cut(view, event) {
          if (!view.editable || !writeSelection(view, event, options)) return false;
          view.dispatch(clearSelection(view.state.tr).scrollIntoView().setMeta("uiEvent", "cut"));
          return true;
        },
        // Ctrl+Shift+V pastes only text.
        paste: (view, event) => handlePaste(view, event, options, shift),
      },
    },
  });
}
