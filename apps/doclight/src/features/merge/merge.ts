/** Builds the documents of a mailing from the open one. Works on the JSON, so nothing on the screen changes. */
import { NO_NUMBERING, getResolver, isNumbered } from "@/editor/core";
import type { DocumentParts, MarkJson, NodeJson, NumberingList, Section } from "@/model/document";
import { parseField } from "../insert/fields";
import { mergeText, type Lookup } from "./data";

export interface Letter { body: NodeJson; parts: DocumentParts }

const isMerge = (node: NodeJson) => node.type === "field" && /^\s*MERGEFIELD\b/i.test(String(node.attrs?.instr ?? ""));
function walk(node: NodeJson | null | undefined, visit: (node: NodeJson) => void): void {
  if (!node) return;
  visit(node);
  node.content?.forEach((child) => walk(child, visit));
  if (node.type === "shape") walk(node.attrs?.textDoc as NodeJson | null, visit);
}
const hasMerge = (node: NodeJson): boolean => {
  let found = false;
  walk(node, (child) => { found ||= isMerge(child); });
  return found;
};
/** Names of the merge fields of the body, the headers, the notes and the text boxes. */
export function mergeFields(body: NodeJson, parts: DocumentParts): string[] {
  const names = new Set<string>();
  const visit = (node: NodeJson) => { if (isMerge(node)) names.add(parseField(String(node.attrs!.instr)).argument); };
  for (const root of [body, ...Object.values(parts.stories).map((story) => story.doc), ...Object.values(parts.footnotes), ...Object.values(parts.endnotes)]) walk(root, visit);
  return [...names];
}

interface Rename {
  find: Lookup;
  language: string;
  note?(kind: "footnote" | "endnote", id: string): string;
  section?(id: string): string;
  list?(numId: string): string;
  /** List a paragraph gets from its style. */
  inherited?(attrs: Record<string, unknown>): { numId: string; level: number } | null;
  bookmarkId?(id: string): string;
  bookmark?(name: string): string;
  /** Code of the next caption number of a label. */
  sequence?(label: string, instr: string): string;
}
const EMPTY = Symbol("empty");
function convert(node: NodeJson, rename: Rename): NodeJson | typeof EMPTY {
  if (isMerge(node)) {
    const text = mergeText(String(node.attrs!.instr), rename.find, rename.language);
    if (text === null) return node;
    const marks = (node.content?.[0]?.marks ?? node.marks)?.filter((mark) => mark.type !== "comment");
    return text ? { type: "text", text, ...(marks?.length && { marks }) } : EMPTY;
  }
  let { attrs } = node;
  if (attrs) {
    const patch: Record<string, unknown> = {};
    if (node.type === "footnoteRef" || node.type === "endnoteRef") patch.noteId = rename.note?.(node.type === "footnoteRef" ? "footnote" : "endnote", String(attrs.noteId)) ?? attrs.noteId;
    if (attrs.sectionId) patch.sectionId = rename.section?.(String(attrs.sectionId)) ?? attrs.sectionId;
    if (node.type === "bookmarkStart" || node.type === "bookmarkEnd") {
      patch.id = rename.bookmarkId?.(String(attrs.id)) ?? attrs.id;
      if (attrs.name) patch.name = rename.bookmark?.(String(attrs.name)) ?? attrs.name;
    }
    if (node.type === "field" && (rename.bookmark || rename.sequence)) {
      const instr = String(attrs.instr);
      const { name, argument } = parseField(instr);
      if (name === "SEQ") patch.instr = rename.sequence?.(argument.toLowerCase(), instr) ?? instr;
      else if (rename.bookmark) {
        patch.instr = instr.replace(/^(\s*(?:REF|PAGEREF|NOTEREF)\s+|\s*HYPERLINK\s.*?\\l\s+)("?)([^\s\\"]+)/i, (_whole, code: string, quote: string, target: string) => code + quote + rename.bookmark!(target));
      }
    }
    if (node.type === "paragraph" && rename.list) {
      const own = attrs.numbering as { numId: string; level: number } | null | undefined;
      const item = own ? (own.numId === NO_NUMBERING ? null : own) : rename.inherited?.(attrs) ?? null;
      if (item) patch.numbering = { ...item, numId: rename.list(item.numId) };
    }
    if (node.type === "shape" && attrs.textDoc) patch.textDoc = convert(attrs.textDoc as NodeJson, rename);
    if (Object.keys(patch).length) attrs = { ...attrs, ...patch };
  }
  const marks = cleanMarks(node.marks, rename);
  if (!node.content) return attrs === node.attrs && marks === node.marks ? node : { ...node, ...(attrs && { attrs }), ...(marks && { marks }) };
  const content: NodeJson[] = [];
  let dropped = false;
  for (const child of node.content) {
    const next = convert(child, rename);
    if (next === EMPTY) dropped = true;
    else content.push(next);
  }
  // A line of the address that has no data disappears, unless it closes a section.
  if (node.type === "paragraph" && dropped && !attrs?.sectionId && content.every((child) => child.type === "text" && !child.text!.trim())) return EMPTY;
  if (!content.length && (node.type === "tableCell" || node.type === "doc" || node.type === "sdtBlock")) content.push({ type: "paragraph" });
  return { ...node, ...(attrs && { attrs }), ...(marks && { marks }), content };
}
function cleanMarks(marks: MarkJson[] | undefined, rename: Rename): MarkJson[] | undefined {
  if (!marks?.some((mark) => mark.type === "comment" || (mark.type === "link" && mark.attrs?.anchor && rename.bookmark))) return marks;
  return marks.filter((mark) => mark.type !== "comment")
    .map((mark) => (mark.type === "link" && mark.attrs?.anchor && rename.bookmark ? { ...mark, attrs: { ...mark.attrs, anchor: rename.bookmark(String(mark.attrs.anchor)) } } : mark));
}
const convertDoc = (doc: NodeJson, rename: Rename): NodeJson => {
  const next = convert(doc, rename);
  return next === EMPTY ? { type: "doc", content: [{ type: "paragraph" }] } : next;
};
const mapValues = <T>(record: Record<string, T>, change: (value: T, key: string) => T): Record<string, T> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value, key)]));

/** One letter, as a document of its own. */
export function mergeOne({ body, parts }: Letter, find: Lookup, language: string): Letter {
  const rename: Rename = { find, language };
  return {
    body: convertDoc(body, rename),
    parts: {
      ...parts, comments: {}, stories: mapValues(parts.stories, (story) => ({ ...story, doc: convertDoc(story.doc, rename) })),
      footnotes: mapValues(parts.footnotes, (doc) => convertDoc(doc, rename)), endnotes: mapValues(parts.endnotes, (doc) => convertDoc(doc, rename)),
    },
  };
}

type SectionNotes = Pick<Section, "footnotes" | "endnotes">;

/**
 * Numbers of the notes for each section of a letter. Word can only start again at a section, so the
 * second section of a letter starts where the first one ended. As in `layout/note-numbers.ts`, Word ignores
 * the numbers of the settings and counts the notes of every section, also of those that start again.
 */
function noteNumbers(body: NodeJson, { sections, finalSectionId }: DocumentParts): Map<string, SectionNotes> {
  const result = new Map<string, SectionNotes>();
  const inside = { footnotes: 0, endnotes: 0 };
  const before = { footnotes: 0, endnotes: 0 };
  const count = (node: NodeJson) => {
    // A note with its own mark takes no number.
    if ((node.type === "footnoteRef" || node.type === "endnoteRef") && node.attrs?.customMark == null) inside[node.type === "footnoteRef" ? "footnotes" : "endnotes"] += 1;
    node.content?.forEach(count);
  };
  const close = (id: string) => {
    const own: SectionNotes = {};
    for (const kind of ["footnotes", "endnotes"] as const) {
      const given = sections[id][kind];
      // Endnotes cannot start again in each page.
      const isOwn = given?.restart === "eachSect" || (given?.restart === "eachPage" && kind === "footnotes");
      if (!isOwn) own[kind] = { ...given, restart: "eachSect", start: (given?.start ?? 1) + before[kind] };
      before[kind] += inside[kind];
      inside[kind] = 0;
    }
    result.set(id, own);
  };
  body.content?.forEach((node) => {
    count(node);
    if (node.attrs?.sectionId) close(String(node.attrs.sectionId));
  });
  close(finalSectionId);
  return result;
}

/** All the letters one after another. Each starts on a new page and counts its pages, notes and lists from one. */
export function mergeAll({ body, parts }: Letter, finds: readonly Lookup[], language: string): Letter {
  const resolver = getResolver(parts);
  const result: DocumentParts = { ...parts, comments: {},
    // The endnotes of a letter go with it, not after the last one.
    settings: { ...parts.settings, endnotes: { ...parts.settings.endnotes, position: "sectEnd" } },
    sections: {}, stories: { ...parts.stories }, footnotes: {}, endnotes: {}, numbering: { lists: { ...parts.numbering.lists } } };
  const content: NodeJson[] = [];
  const order: string[] = [];
  body.content?.forEach((node) => { if (node.attrs?.sectionId) order.push(String(node.attrs.sectionId)); });
  order.push(parts.finalSectionId);
  const personal = new Set(Object.entries(parts.stories).filter(([, story]) => hasMerge(story.doc)).map(([id]) => id));
  let nextList = Math.max(0, ...Object.keys(parts.numbering.lists).map(Number).filter(Number.isFinite));
  const numbers = noteNumbers(body, parts);
  let nextNote = 0;
  let nextMark = 0;
  let last = "";
  finds.forEach((find, index) => {
    const sections = new Map(order.map((id) => [id, index === finds.length - 1 && id === parts.finalSectionId ? id : `m${index}_${id}`]));
    const lists = new Map<string, string>();
    const marks = new Map<string, string>();
    const started = new Set<string>();
    const rename: Rename = {
      find, language,
      section: (id) => sections.get(id) ?? id,
      note(kind, id) {
        const store = kind === "footnote" ? "footnotes" : "endnotes";
        const own = String((nextNote += 1));
        const doc = parts[store][id];
        if (doc) result[store][own] = convertDoc(doc, { find, language });
        return own;
      },
      bookmarkId(id) {
        if (!marks.has(id)) marks.set(id, String(nextMark++));
        return marks.get(id)!;
      },
      // Names have forty characters at most.
      ...(index > 0 && {
        bookmark: (name: string) => `${name.slice(0, 39 - String(index + 1).length)}_${index + 1}`,
        // Word counts captions along the whole document, so the first of each label starts again.
        sequence(label: string, instr: string) {
          if (started.has(label) || /\\c\b/i.test(instr)) return instr;
          started.add(label);
          return /\\r\s*\d/i.test(instr) ? instr : `${instr.trimEnd()} \\r 1 `;
        },
        inherited: (attrs: Record<string, unknown>) => { const item = resolver.numberingOf(attrs); return isNumbered(item) ? item : null; },
        list(numId: string) {
          const list = parts.numbering.lists[numId];
          if (!list || list.levels.every((level) => level.format === "bullet")) return numId;
          if (!lists.has(numId)) {
            const own = String((nextList += 1));
            result.numbering.lists[own] = { ...list, levels: list.levels.map((level) => ({ ...level, startOverride: level.startOverride ?? level.start })), dirty: true } satisfies NumberingList;
            lists.set(numId, own);
          }
          return lists.get(numId)!;
        },
      }),
    };
    const letter = convertDoc(body, rename);
    const stories = new Map<string, string>();
    const storyFor = (id: string) => {
      if (!personal.has(id)) return id;
      if (!stories.has(id)) {
        const own = `m${index}_${id}`;
        result.stories[own] = { ...parts.stories[id], doc: convertDoc(parts.stories[id].doc, { find, language }) };
        stories.set(id, own);
      }
      return stories.get(id)!;
    };
    order.forEach((id, at) => {
      const section = parts.sections[id];
      const own = sections.get(id)!;
      result.sections[own] = {
        ...section, ...numbers.get(id), id: own, headers: mapValues(section.headers as Record<string, string>, storyFor), footers: mapValues(section.footers as Record<string, string>, storyFor), dirty: true,
        ...(at === 0 && index > 0 && { type: section.type === "oddPage" || section.type === "evenPage" ? section.type : "nextPage" as const }),
        ...(at === 0 && { pageNumbers: { ...section.pageNumbers, start: section.pageNumbers?.start ?? 1 } }),
      };
    });
    const blocks = [...(letter.content ?? [])];
    last = sections.get(parts.finalSectionId)!;
    if (index < finds.length - 1) {
      const end = blocks.at(-1);
      if (end?.type === "paragraph" && !end.attrs?.sectionId) blocks[blocks.length - 1] = { ...end, attrs: { ...end.attrs, sectionId: last } };
      else blocks.push({ type: "paragraph", attrs: { sectionId: last, spaceBefore: 0, spaceAfter: 0 } });
    }
    for (const block of blocks) content.push(block);
  });
  for (const id of personal) delete result.stories[id];
  result.finalSectionId = last;
  return { body: { ...body, content }, parts: result };
}
