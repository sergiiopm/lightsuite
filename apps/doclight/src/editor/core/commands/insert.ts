/** Objects, references and sections. */
import type { Mark, Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { MediaInfo, NodeJson, Section } from "@/model/document";
import { getParts, nextId, partsAfter, setPart } from "../parts";
import { getOutline } from "../plugins/structure";
import { wordAt } from "./paragraph";
import type { Anchor, FieldKind, ImageAttrs, ShapeAttrs } from "../schema/shapes";
import { EMU_PER_PX } from "../units";
import { clearSelection } from "./controls";
import { formatOnly } from "../track/change";
import { SKIP_LOCKS, lockTest } from "./locks";
import { activeMarks, currentParagraph, ensureStyle, insertInline, resolverOf, setAttrs, withoutContentMarks } from "./util";

/** Width available for an object at the end of the document, in EMU. */
export function maxObjectWidth(state: EditorState): number {
  const section = currentSection(state);
  if (!section) return 5_400_000;
  const { page, margins } = section;
  return (page.width - margins.left - margins.right) * 635;
}

export interface InsertImageOptions {
  /** From `docx_add_media`, or any id the media resolver knows. */
  media: MediaInfo;
  alt?: string;
  /** EMU. By default the pixel size at 96 dpi, reduced to fit the column. */
  width?: number;
  height?: number;
}

export function imageAttrs(state: EditorState, { media, alt, width, height }: InsertImageOptions): Partial<ImageAttrs> {
  let w = width ?? (media.width ?? 320) * EMU_PER_PX;
  let h = height ?? (media.height ?? 240) * EMU_PER_PX;
  const available = maxObjectWidth(state);
  if (!width && w > available) {
    h = Math.round((h * available) / w);
    w = available;
  }
  return { mediaId: media.id, width: w, height: h, alt: alt ?? null };
}

export function insertImage(options: InsertImageOptions): Command {
  return (state, dispatch) => {
    if (!currentParagraph(state)) return false;
    if (dispatch) {
      const { tr } = state;
      setPart(state, tr, ["media", options.media.id], options.media);
      dispatch(insertInline(state, tr, state.schema.nodes.image.create(imageAttrs(state, options))));
    }
    return true;
  };
}

const selectedObject = (state: EditorState, ...names: string[]) =>
  state.selection instanceof NodeSelection && names.includes(state.selection.node.type.name)
    ? { node: state.selection.node, pos: state.selection.from }
    : null;

/** Changes the selected image or shape and keeps it selected. */
export function setObject(patch: Partial<ImageAttrs> | Partial<ShapeAttrs>): Command {
  return (state, dispatch) => {
    const object = selectedObject(state, "image", "shape");
    if (!object) return false;
    if (dispatch) {
      const tr = setAttrs(state.tr, object.pos, patch);
      dispatch(tr.setSelection(NodeSelection.create(tr.doc, object.pos)));
    }
    return true;
  };
}

/** Sizes in EMU. With one side given, the other keeps the proportion. */
export function resizeObject(size: { width?: number; height?: number }): Command {
  return (state, dispatch, view) => {
    const object = selectedObject(state, "image", "shape");
    if (!object) return false;
    const { width, height } = object.node.attrs as ImageAttrs;
    const w = size.width ?? Math.round((width * (size.height ?? height)) / height);
    const h = size.height ?? Math.round((height * (size.width ?? width)) / width);
    return setObject({ width: Math.max(1, w), height: Math.max(1, h) })(state, dispatch, view);
  };
}

export type WrapMode = "inline" | "square" | "topAndBottom" | "behind" | "front";
export function setWrap(mode: WrapMode, position: Partial<Anchor> = {}): Command {
  return (state, dispatch, view) => {
    const object = selectedObject(state, "image", "shape");
    if (!object) return false;
    const current = object.node.attrs.anchor as Anchor | null;
    const anchor: Anchor | null = mode === "inline" ? null : {
      hRel: "column", hAlign: "left", vRel: "paragraph", vOffset: 0, dist: { t: 0, r: 114300, b: 0, l: 114300 },
      ...current, ...position,
      wrap: mode === "behind" || mode === "front" ? "none" : mode,
      behind: mode === "behind",
    };
    return setObject({ anchor })(state, dispatch, view);
  };
}

export function insertShape(attrs: Partial<ShapeAttrs> = {}): Command {
  return (state, dispatch) => {
    if (!currentParagraph(state)) return false;
    const node = state.schema.nodes.shape.create({
      geometry: "rect", width: 1_800_000, height: 900_000, fill: "FFFFFF", stroke: { color: "000000", width: 9525 },
      textDoc: { type: "doc", content: [{ type: "paragraph" }] }, ...attrs,
    });
    dispatch?.(insertInline(state, state.tr, node));
    return true;
  };
}

export function insertMath(omml: string, display = false): Command {
  return (state, dispatch) => {
    if (!currentParagraph(state)) return false;
    dispatch?.(insertInline(state, state.tr, state.schema.nodes.math.create({ omml, display })));
    return true;
  };
}

export function insertField(instr: string, kind: FieldKind, text: string): Command {
  return (state, dispatch) => {
    if (!currentParagraph(state)) return false;
    dispatch?.(insertInline(state, state.tr, createField(state, instr, kind, text)));
    return true;
  };
}
const createField = (state: EditorState, instr: string, kind: FieldKind, text: string) =>
  state.schema.nodes.field.create({ instr, kind }, text ? state.schema.text(text) : null);

/**
 * Recomputes the text of fields. `resolve` returns the new text, or null to leave a field
 * as it is; page numbers come from pagination and merge fields from the mailing.
 */
export function updateFields(resolve: (field: { instr: string; kind: FieldKind; pos: number; text: string }) => string | null): Command {
  return (state, dispatch) => {
    const { tr } = state;
    const isLocked = lockTest(state.doc);
    state.doc.descendants((node, pos) => {
      if (node.type.name !== "field") return true;
      const text = resolve({ instr: node.attrs.instr, kind: node.attrs.kind, pos, text: node.textContent });
      if (text !== null && text !== node.textContent && !node.attrs.locked && !isLocked(pos + 1, pos + 1 + node.content.size)) {
        const marks = node.firstChild?.marks ?? node.marks;
        const from = tr.mapping.map(pos + 1);
        tr.replaceWith(from, from + node.content.size, text ? state.schema.text(text, marks) : []);
      }
      return false;
    });
    if (!tr.docChanged) return false;
    dispatch?.(tr.setMeta("skipTracking", true));
    return true;
  };
}

/** Text a REF field shows for a bookmark, or null if it does not exist. */
export function bookmarkText(doc: PmNode, name: string): string | null {
  const range = findBookmark(doc, name);
  return range && doc.textBetween(range.from, range.to, " ");
}

export function insertNote(kind: "footnote" | "endnote", content?: NodeJson): Command {
  return (state, dispatch) => {
    if (!currentParagraph(state)) return false;
    if (!dispatch) return true;
    const { tr, schema } = state;
    const isFootnote = kind === "footnote";
    const store = isFootnote ? "footnotes" : "endnotes";
    // Ids 0 and -1 are the separators in Word.
    const noteId = nextId(Object.keys(partsAfter(state, tr)[store]));
    const textStyle = ensureStyle(state, tr, isFootnote ? "FootnoteText" : "EndnoteText");
    const refStyle = ensureStyle(state, tr, isFootnote ? "FootnoteReference" : "EndnoteReference");
    setPart(state, tr, [store, noteId], content ?? { type: "doc", content: [{ type: "paragraph", attrs: { styleId: textStyle } }] });
    if (!state.selection.empty) tr.setSelection(TextSelection.create(tr.doc, state.selection.to));
    const ref = schema.nodes[isFootnote ? "footnoteRef" : "endnoteRef"].create({ noteId });
    const at = tr.selection.from;
    tr.insert(at, ref.mark([schema.marks.charStyle.create({ styleId: refStyle })]));
    tr.setSelection(TextSelection.create(tr.doc, at + 1));
    // What is typed next goes on with the text before, not with the style of the mark.
    tr.setStoredMarks(withoutContentMarks(activeMarks(state)));
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Saves the text of a note, header, footer or comment edited in its own small editor. */
export function setStory(store: "footnotes" | "endnotes" | "stories" | "comments", id: string, doc: NodeJson): Command {
  return (state, dispatch) => {
    if (!getParts(state)[store][id]) return false;
    const path = store === "footnotes" || store === "endnotes" ? [store, id] : [store, id, "doc"];
    dispatch?.(setPart(state, state.tr, path, doc));
    return true;
  };
}

/** Notes referenced in the text. Deleting a reference leaves its text in `parts` so that undo can bring it back. */
export function usedNotes(doc: PmNode): { footnotes: string[]; endnotes: string[] } {
  const used = { footnotes: [] as string[], endnotes: [] as string[] };
  doc.descendants((node) => {
    if (node.type.name === "footnoteRef") used.footnotes.push(node.attrs.noteId);
    if (node.type.name === "endnoteRef") used.endnotes.push(node.attrs.noteId);
  });
  return used;
}

interface BookmarkRange { id: string; name: string; from: number; to: number }

export function getBookmarks(doc: PmNode): BookmarkRange[] {
  const open = new Map<string, BookmarkRange>();
  const all: BookmarkRange[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "bookmarkStart") {
      const range = { id: node.attrs.id, name: node.attrs.name ?? "", from: pos + 1, to: pos + 1 };
      open.set(node.attrs.id, range);
      all.push(range);
    } else if (node.type.name === "bookmarkEnd") {
      const range = open.get(node.attrs.id);
      if (range) range.to = pos;
    }
  });
  return all;
}
export const findBookmark = (doc: PmNode, name: string) => getBookmarks(doc).find((bookmark) => bookmark.name === name) ?? null;

/** Puts a bookmark around a range, inside one paragraph or across several. Returns its id. */
export function wrapBookmark(tr: Transaction, name: string, from: number, to: number, id?: string): string {
  const { bookmarkStart, bookmarkEnd } = tr.doc.type.schema.nodes;
  const own = id ?? nextId(getBookmarks(tr.doc).map((bookmark) => bookmark.id), 0);
  tr.insert(to, bookmarkEnd.create({ id: own }));
  tr.insert(from, bookmarkStart.create({ id: own, name }));
  return own;
}

/** Names follow Word's rule: a letter first, then letters, digits and underscores, 40 at most. */
export function insertBookmark(name: string): Command {
  return (state, dispatch) => {
    if (!/^[\p{L}_][\p{L}\p{N}_]{0,39}$/u.test(name) || !currentParagraph(state)) return false;
    if (dispatch) {
      const { tr } = state;
      removeBookmarkNodes(tr, name);
      wrapBookmark(tr, name, tr.selection.from, tr.selection.to);
      dispatch(tr);
    }
    return true;
  };
}

function removeBookmarkNodes(tr: Transaction, name: string) {
  const ids = new Set(getBookmarks(tr.doc).filter((bookmark) => bookmark.name === name).map((bookmark) => bookmark.id));
  const positions: number[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.type.name.startsWith("bookmark") && ids.has(node.attrs.id)) positions.push(pos);
  });
  for (const pos of positions.reverse()) tr.delete(pos, pos + 1);
  return positions.length > 0;
}

export const deleteBookmark = (name: string): Command => (state, dispatch) => {
  const { tr } = state;
  if (!removeBookmarkNodes(tr, name)) return false;
  dispatch?.(tr);
  return true;
};

export const goToBookmark = (name: string): Command => (state, dispatch) => {
  const range = findBookmark(state.doc, name);
  if (!range) return false;
  dispatch?.(state.tr.setSelection(TextSelection.between(state.doc.resolve(range.from), state.doc.resolve(range.to))).scrollIntoView());
  return true;
};

export interface LinkTarget { href?: string | null; anchor?: string | null; tooltip?: string | null }

/** Extent of the link around a position. */
export function linkRange(state: EditorState, pos = state.selection.from): { from: number; to: number; mark: Mark } | null {
  const $pos = state.doc.resolve(pos);
  const type = state.schema.marks.link;
  const at = $pos.parent.childAfter($pos.parentOffset);
  const mark = (at.node && type.isInSet(at.node.marks)) || ($pos.nodeBefore && type.isInSet($pos.nodeBefore.marks));
  if (!mark) return null;
  let index = at.node && type.isInSet(at.node.marks) === mark ? at.index : $pos.index() - ($pos.textOffset ? 0 : 1);
  let from = $pos.start();
  for (let child = 0; child < index; child += 1) from += $pos.parent.child(child).nodeSize;
  let to = from + $pos.parent.child(index).nodeSize;
  for (let end = index + 1; end < $pos.parent.childCount && mark.isInSet($pos.parent.child(end).marks); end += 1) {
    to += $pos.parent.child(end).nodeSize;
  }
  while (index > 0 && mark.isInSet($pos.parent.child(index - 1).marks)) {
    index -= 1;
    from -= $pos.parent.child(index).nodeSize;
  }
  return { from, to, mark };
}

const UNSAFE = /^\s*(javascript|data|vbscript):/i;

/** Links the selection, the word or link at the cursor, or inserts `text`. */
export function setLink(target: LinkTarget, text?: string): Command {
  return (state, dispatch) => {
    if ((!target.href && !target.anchor) || UNSAFE.test(target.href ?? "") || !currentParagraph(state)) return false;
    if (!dispatch) return true;
    const { tr, schema } = state;
    const link = schema.marks.link.create(target);
    const existing = state.selection.empty ? linkRange(state) : null;
    let { from, to } = existing ?? (state.selection.empty ? wordAt(state) : state.selection);
    if (text !== undefined && text !== state.doc.textBetween(from, to)) {
      tr.replaceWith(from, to, schema.text(text, state.doc.resolve(from).marksAcross(state.doc.resolve(to)) ?? []));
      to = from + text.length;
    } else if (from === to) {
      const shown = target.href ?? target.anchor!;
      tr.insertText(shown, from);
      to = from + shown.length;
    }
    const styleId = ensureStyle(state, tr, "Hyperlink");
    tr.removeMark(from, to, schema.marks.link).addMark(from, to, link).addMark(from, to, schema.marks.charStyle.create({ styleId }));
    tr.setSelection(TextSelection.create(tr.doc, to));
    dispatch(tr.scrollIntoView());
    return true;
  };
}

export const removeLink: Command = (state, dispatch) => {
  const { schema, selection, tr } = state;
  const range = selection.empty ? linkRange(state) : { from: selection.from, to: selection.to };
  if (!range) return false;
  tr.removeMark(range.from, range.to, schema.marks.link);
  const hyperlink = resolverOf(state).byName("hyperlink", "character");
  if (hyperlink) tr.removeMark(range.from, range.to, schema.marks.charStyle.create({ styleId: hyperlink.id }));
  if (!tr.docChanged) return false;
  dispatch?.(tr);
  return true;
};

/** Id of the section at a position: the next paragraph that ends one, or the final section. */
export function sectionIdAt(state: EditorState, pos = state.selection.from): string {
  const { doc } = state;
  for (let index = doc.resolve(pos).index(0); index < doc.childCount; index += 1) {
    const id = doc.child(index).attrs.sectionId as string | null | undefined;
    if (id) return id;
  }
  return getParts(state).finalSectionId;
}
export const currentSection = (state: EditorState): Section | undefined => getParts(state).sections[sectionIdAt(state)];

/** Splits the current section. What follows starts as `type` says and keeps the page setup. */
export function insertSectionBreak(type: Section["type"] = "nextPage"): Command {
  return (state, dispatch) => {
    const paragraph = currentParagraph(state);
    if (!paragraph || state.selection.$from.depth !== 1) return false;
    if (!dispatch) return true;
    const { tr } = state;
    const parts = partsAfter(state, tr);
    // Replacing text across paragraphs would put the break on an old paragraph mark, which cannot be rejected.
    if (parts.settings.trackChanges) tr.setSelection(TextSelection.create(tr.doc, tr.selection.to));
    else clearSelection(tr);
    if (tr.selection.$from.depth !== 1) return false;
    const followingId = sectionIdAt(state);
    const following = parts.sections[followingId];
    if (!following) return false;
    let count = Object.keys(parts.sections).length;
    while (parts.sections[`new${count}`]) count += 1;
    const id = `new${count}`;
    const at = tr.selection.$from.before(1);
    const isWhole = tr.selection.$from.parentOffset === 0;
    tr.split(tr.selection.from);
    if (!isWhole) setAttrs(tr, tr.selection.$from.before(1), { pageBreakBefore: null });
    setAttrs(tr, at, { sectionId: id, change: formatOnly(tr.doc.nodeAt(at)!.attrs.change) });
    setPart(state, tr, ["sections", id], { ...following, id, dirty: true });
    // Without its own headers the new section inherits the ones before it.
    setPart(state, tr, ["sections", followingId], { ...following, type, headers: {}, footers: {}, pageNumbers: undefined, dirty: true });
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Page size, margins, orientation, columns… of one section or of all. */
export function setSection(patch: Partial<Omit<Section, "id">>, scope: "current" | "all" = "current"): Command {
  return (state, dispatch) => {
    const { tr } = state;
    const { sections } = getParts(state);
    const ids = scope === "all" ? Object.keys(sections) : [sectionIdAt(state)];
    for (const id of ids) if (sections[id]) setPart(state, tr, ["sections", id], { ...sections[id], ...patch, dirty: true });
    if (!tr.docChanged) return false;
    dispatch?.(tr);
    return true;
  };
}

export const setOrientation = (orientation: "portrait" | "landscape"): Command => (state, dispatch, view) => {
  const section = currentSection(state);
  if (!section) return false;
  const { page, margins } = section;
  if (page.orientation === orientation) return false;
  return setSection({
    page: { width: page.height, height: page.width, orientation },
    // Margins turn with the sheet, as in Word.
    margins: orientation === "landscape"
      ? { ...margins, top: margins.left, right: margins.top, bottom: margins.right, left: margins.bottom }
      : { ...margins, top: margins.right, right: margins.bottom, bottom: margins.left, left: margins.top },
  })(state, dispatch, view);
};

export interface TocOptions {
  /** Highest outline level to include, 1-9. */
  levels?: number;
  title?: string;
  /** Page of a heading, from pagination. */
  pageOf?: (pos: number) => string | number | null;
}

/** Inserts a table of contents, or rebuilds the existing one, from the outline levels. */
export function insertToc(options: TocOptions = {}): Command {
  return (state, dispatch) => {
    const paragraph = currentParagraph(state);
    const { levels = 3, title, pageOf } = options;
    const headings = getOutline(state).filter((item) => item.level < levels);
    if (!headings.length) return false;
    const existing = findToc(state.doc);
    if (!existing && (!paragraph || state.selection.$from.depth !== 1)) return false;
    if (!dispatch) return true;

    const { tr, schema } = state;
    const names = new Map<number, string>();
    const bookmarks = getBookmarks(state.doc);
    let nextBookmark = Number(nextId(bookmarks.map((bookmark) => bookmark.id), 0));
    let stamp = 0;
    for (const { name } of bookmarks) stamp = Math.max(stamp, Number(/^_Toc(\d+)$/.exec(name)?.[1] ?? 0));
    if (!stamp) stamp = 100000000;
    for (const heading of [...headings].reverse()) {
      const node = state.doc.nodeAt(heading.pos)!;
      const inside = bookmarks.find(({ name, from }) =>
        name.startsWith("_Toc") && from > heading.pos && from < heading.pos + node.nodeSize);
      const name = inside?.name ?? `_Toc${(stamp += 1)}`;
      names.set(heading.pos, name);
      if (!inside) {
        wrapBookmark(tr, name, heading.pos + 1, heading.pos + 1 + node.content.size, String(nextBookmark));
        nextBookmark += 1;
      }
    }
    const section = currentSection(state);
    const width = section ? section.page.width - section.margins.left - section.margins.right : 8500;
    const entries = headings.map((heading) => {
      const anchor = names.get(heading.pos)!;
      const link = schema.marks.link.create({ anchor });
      const page = String(pageOf?.(heading.pos) ?? "");
      const content: PmNode[] = [];
      if (heading.label) content.push(schema.text(heading.label, [link]), schema.nodes.tab.create(null, null, [link]));
      content.push(schema.text(heading.text, [link]), schema.nodes.tab.create(null, null, [link]));
      content.push(schema.nodes.field.create(
        { instr: `PAGEREF ${anchor} \\h`, kind: "ref" }, page ? schema.text(page, [link]) : null, [link],
      ));
      return schema.nodes.paragraph.create({
        styleId: ensureStyle(state, tr, `TOC${heading.level + 1}`),
        tabs: [
          ...(heading.label ? [{ pos: 440 + 440 * heading.level, align: "left" }] : []),
          { pos: width, align: "right", leader: "dot" },
        ],
      }, content);
    });
    const isLoose = existing !== null && state.doc.nodeAt(existing.pos)?.type.name !== "sdtBlock";
    const kept = isLoose ? null : existing?.node.firstChild;
    const isHeading = kept && resolverOf(state).sheet.styles[kept.attrs.styleId]?.name.toLowerCase() === "toc heading";
    const heading = title
      ? schema.nodes.paragraph.create({ styleId: ensureStyle(state, tr, "TOCHeading") }, schema.text(title))
      : isHeading ? kept : null;
    const toc = schema.nodes.sdtBlock.create(
      { ...existing?.node.attrs, kind: "toc", instr: existing?.node.attrs.instr ?? `TOC \\o "1-${levels}" \\h \\z \\u` },
      heading ? [heading, ...entries] : entries,
    );
    if (existing) {
      tr.replaceWith(tr.mapping.map(existing.pos), tr.mapping.map(existing.end, -1), toc);
    } else {
      const at = tr.mapping.map(paragraph!.pos, -1);
      tr.insert(at, toc);
    }
    dispatch(tr.setMeta("skipTracking", true).setMeta(SKIP_LOCKS, true).scrollIntoView());
    return true;
  };
}

/**
 * The table of contents. Outside a content control it is a field across paragraphs, given
 * here as if it were in one: `pos` and `end` are around what it takes up in the document.
 */
export function findToc(doc: PmNode): { node: PmNode; pos: number; end: number } | null {
  let pos = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    if (node.type.name === "sdtBlock" && node.attrs.kind === "toc") return { node, pos, end: pos + node.nodeSize };
    const instr = node.isTextblock ? tocInstruction(node) : null;
    const last = instr ? fieldEnd(doc, index) : -1;
    if (last >= 0) {
      const paragraphs = Array.from({ length: last - index + 1 }, (_, offset) => doc.child(index + offset));
      return {
        node: doc.type.schema.nodes.sdtBlock.create({ kind: "toc", instr }, paragraphs), pos,
        end: pos + paragraphs.reduce((sum, paragraph) => sum + paragraph.nodeSize, 0),
      };
    }
    pos += node.nodeSize;
  }
  return null;
}

const edgeOf = (node: PmNode) => (node.type.name === "rawInline" && /^field(?:Start|End)$/.test(node.attrs.label) ? (node.attrs.label as string) : null);

/** The instruction of a table of contents that starts with the paragraph. `\\c` is for tables of figures. */
function tocInstruction(paragraph: PmNode): string | null {
  const first = paragraph.firstChild;
  if (!first || edgeOf(first) !== "fieldStart") return null;
  const instr = [...String(first.attrs.xml).matchAll(/<w:instrText\b[^>]*>([^<]*)</g)].map((match) => match[1]).join("").replace(/&quot;/g, '"').trim();
  return /^TOC(?:\s|$)/i.test(instr) && !/\\c\b/i.test(instr) ? instr : null;
}

/** Index of the paragraph where the field that starts the one at `index` ends, or -1 when it cannot be replaced whole. */
function fieldEnd(doc: PmNode, index: number): number {
  let depth = 0;
  for (let at = index; at < doc.childCount; at += 1) {
    const node = doc.child(at);
    if (!node.isTextblock || (at > index && node.attrs.sectionId)) return -1;
    let after: PmNode[] | null = null;
    node.forEach((child) => {
      if (after) after.push(child);
      const edge = edgeOf(child);
      if (edge) depth += edge === "fieldStart" ? 1 : -1;
      if (depth === 0 && !after) after = [];
    });
    if (after) return (after as PmNode[]).some((child) => child.textContent.trim() || child.type.name === "image") || node.attrs.sectionId ? -1 : at;
  }
  return -1;
}

/** Rewrites the numbers of the captions with a label in document order. */
function renumberCaptions(tr: Transaction, label: string) {
  let count = 0;
  const isLocked = lockTest(tr.doc);
  const fields: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
  tr.doc.descendants((node, pos) => {
    const instr = node.type.name === "field" ? String(node.attrs.instr).trim() : "";
    if (!instr.startsWith(`SEQ ${label} `)) return;
    // `\\r5` restarts at 5 and `\\c` repeats the last one.
    const restart = /\\r\s*(\d+)/.exec(instr);
    count = restart ? Number(restart[1]) : /\\c\b/.test(instr) ? count : count + 1;
    if (/^\d*$/.test(node.textContent) && node.textContent !== String(count) && !node.attrs.locked && !isLocked(pos + 1, pos + 1 + node.content.size)) {
      fields.push({ from: pos + 1, to: pos + 1 + node.content.size, text: String(count), marks: node.firstChild?.marks ?? [] });
    }
  });
  for (const { from, to, text, marks } of fields.reverse()) tr.replaceWith(from, to, tr.doc.type.schema.text(text, marks));
}

/**
 * Paragraph with an automatic number: "Figure 1". In a table it goes outside, above it
 * unless `position` says otherwise; anywhere else, below the paragraph with the object.
 */
export function insertCaption(label: string, text = "", position?: "above" | "below"): Command {
  return (state, dispatch) => {
    const { selection, schema } = state;
    let target = currentParagraph(state);
    let isTable = false;
    for (let depth = 1; depth <= selection.$from.depth && !isTable; depth += 1) {
      const node = selection.$from.node(depth);
      isTable = node.type.name === "table";
      if (isTable) target = { node, pos: selection.$from.before(depth) };
    }
    if (selection instanceof NodeSelection && selection.node.type.name === "table") {
      target = { node: selection.node, pos: selection.from };
      isTable = true;
    }
    if (!target) return false;
    if (dispatch) {
      const { tr } = state;
      const above = (position ?? (isTable ? "above" : "below")) === "above";
      const styleId = ensureStyle(state, tr, "Caption");
      const caption = schema.nodes.paragraph.create({ styleId, keepNext: above || null }, [
        schema.text(`${label} `), createField(state, `SEQ ${label} \\* ARABIC`, "other", "0"),
        ...(text ? [schema.text(`. ${text}`)] : []),
      ]);
      const at = above ? target.pos : target.pos + target.node.nodeSize;
      tr.insert(at, caption);
      const steps = tr.mapping.maps.length;
      renumberCaptions(tr, label);
      const start = tr.mapping.slice(steps).map(at);
      tr.setSelection(TextSelection.create(tr.doc, start + tr.doc.nodeAt(start)!.nodeSize - 1));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
