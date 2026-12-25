/** What the interface asks about the document and the selection. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { CellSelection, TableMap, isInTable, selectedRect } from "@tiptap/pm/tables";
import type { ParagraphProps, RunProps } from "@/model/document";
import { commentsAt } from "./commands/comments";
import { linkRange } from "./commands/insert";
import { listKindOf } from "./commands/lists";
import { selectedRuns } from "./commands/run";
import { activeMarks, currentParagraph, resolverOf, selectedParagraphs, tableContextAt } from "./commands/util";
import { getParts } from "./parts";
import { listLabelAt } from "./plugins/structure";
import { charStyleOf, marksToRunProps } from "./props";
import type { ListKind } from "./styles/defaults";
import type { TableContext } from "./styles/resolve";

export { getOutline, listLabelAt, type OutlineItem } from "./plugins/structure";

export interface Formatting {
  /** Effective values. A key listed in `mixedRun` holds the value of the first run. */
  run: RunProps;
  mixedRun: ReadonlySet<keyof RunProps>;
  paragraph: ParagraphProps;
  mixedParagraph: ReadonlySet<keyof ParagraphProps>;
  /** `null` when several styles are selected. */
  paragraphStyle: string | null;
  characterStyle: string | null;
  list: { kind: ListKind; numId: string; level: number } | null;
}

const equal = (a: unknown, b: unknown) => a === b || (typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

/** Folds values into the first one and the set of keys that differ. */
class Folder<T extends object> {
  first: T | null = null;
  readonly mixed = new Set<keyof T>();
  add(value: T) {
    if (!this.first) {
      this.first = value;
      return;
    }
    for (const key of new Set([...Object.keys(this.first), ...Object.keys(value)]) as Set<keyof T>) {
      if (!this.mixed.has(key) && !equal(normal(this.first[key]), normal(value[key]))) this.mixed.add(key);
    }
  }
}
/** "Off" and "not set" look the same. */
const normal = (value: unknown) => (value === false || value === null || value === 0 ? undefined : value);

const formattingCache = new WeakMap<PmNode, { key: unknown[]; value: Formatting }>();

/** Effective formatting of the selection. Constant time at a cursor; proportional to the selection otherwise. */
export function getFormatting(state: EditorState): Formatting {
  const parts = getParts(state);
  const key = [state.selection, state.storedMarks, parts.styles, parts.numbering];
  const cached = formattingCache.get(state.doc);
  if (cached?.key.every((item, index) => item === key[index])) return cached.value;

  const resolver = resolverOf(state);
  const runs = new Folder<RunProps>();
  const paragraphs = new Folder<ParagraphProps>();
  const styles = new Set<string>();
  const characterStyles = new Set<string | null>();
  const lists = new Set<string>();
  let list: Formatting["list"] = null;
  const tables = new Map<PmNode, TableContext | null>();

  for (const { node, pos } of selectedParagraphs(state)) {
    const table = tableContextAt(state, pos + 1, resolver);
    tables.set(node, table);
    paragraphs.add(resolver.resolveParagraph(node.attrs, table));
    styles.add(resolver.paragraphStyleId(node.attrs));
    const item = resolver.numberingOf(node.attrs);
    const kind = listKindOf(parts, item);
    if (item && kind) list = { kind, ...item };
    lists.add(kind ?? "");
  }
  const paragraph = currentParagraph(state) ?? selectedParagraphs(state)[0];
  if (state.selection.empty || !selectedRuns(state).length) {
    if (paragraph) {
      const marks = activeMarks(state);
      const run = paragraph.node.content.size === 0 && !state.storedMarks
        ? { ...marksToRunProps(marks), ...paragraph.node.attrs.markRun } : marksToRunProps(marks);
      runs.add(resolver.resolveRun(paragraph.node.attrs, run, charStyleOf(marks), tables.get(paragraph.node)));
      characterStyles.add(charStyleOf(marks));
    }
  } else {
    // Long selections repeat a few mark sets many times.
    const seen = new Map<PmNode["attrs"], Set<string>>();
    for (const { node, paragraph: owner } of selectedRuns(state)) {
      const fingerprint = node.marks.map((mark) => `${mark.type.name}${JSON.stringify(mark.attrs)}`).join();
      let known = seen.get(owner.node.attrs);
      if (!known) seen.set(owner.node.attrs, (known = new Set()));
      if (known.has(fingerprint)) continue;
      known.add(fingerprint);
      characterStyles.add(charStyleOf(node.marks));
      runs.add(resolver.resolveMarks(owner.node.attrs, node.marks, tables.get(owner.node)));
    }
  }
  const value: Formatting = {
    run: runs.first ?? {},
    mixedRun: runs.mixed,
    paragraph: paragraphs.first ?? {},
    mixedParagraph: paragraphs.mixed,
    paragraphStyle: styles.size === 1 ? [...styles][0] : null,
    characterStyle: characterStyles.size === 1 ? [...characterStyles][0] : null,
    list: lists.size === 1 ? list : null,
  };
  formattingCache.set(state.doc, { key, value });
  return value;
}

export type ContextKind = "text" | "list" | "table" | "image" | "shape" | "math";

export interface EditorContext {
  /** The most specific one, for the contextual bar. */
  kind: ContextKind;
  /** Position of the selected object. */
  object: { pos: number; node: PmNode } | null;
  list: { kind: ListKind; numId: string; level: number; label: string | null } | null;
  table: { pos: number; rows: number; cols: number; row: number; col: number; cellsSelected: number; canMerge: boolean; canSplit: boolean } | null;
  link: { href: string | null; anchor: string | null; tooltip: string | null; from: number; to: number } | null;
  comments: string[];
  change: "insertion" | "deletion" | "format" | null;
  inField: string | null;
}

export function getContext(state: EditorState): EditorContext {
  const { selection } = state;
  const resolver = resolverOf(state);
  const object = selection instanceof NodeSelection && ["image", "shape", "math"].includes(selection.node.type.name)
    ? { pos: selection.from, node: selection.node } : null;

  const paragraph = currentParagraph(state);
  const item = paragraph && resolver.numberingOf(paragraph.node.attrs);
  const listKind = listKindOf(getParts(state), item);
  const list = item && listKind ? { kind: listKind, ...item, label: listLabelAt(state, paragraph.pos) } : null;

  let table: EditorContext["table"] = null;
  if (isInTable(state)) {
    const rect = selectedRect(state);
    const cells = selection instanceof CellSelection ? rect.map.cellsInRect(rect) : [rect.map.map[rect.top * rect.map.width + rect.left]];
    const cell = rect.table.nodeAt(cells[0]);
    table = {
      pos: rect.tableStart - 1, rows: TableMap.get(rect.table).height, cols: rect.map.width, row: rect.top, col: rect.left,
      cellsSelected: cells.length, canMerge: cells.length > 1,
      canSplit: cells.length === 1 && Boolean(cell && (cell.attrs.colspan > 1 || cell.attrs.rowspan > 1)),
    };
  }
  const range = linkRange(state);
  const marks = [...(selection.$from.nodeAfter?.marks ?? []), ...(selection.$from.nodeBefore?.marks ?? [])];
  const track = marks.find((mark) => ["insertion", "deletion", "formatChange"].includes(mark.type.name))?.type.name;
  let inField: string | null = null;
  for (let depth = selection.$from.depth; depth > 0; depth -= 1) {
    if (selection.$from.node(depth).type.name === "field") inField = selection.$from.node(depth).attrs.kind;
  }
  return {
    kind: object ? (object.node.type.name as ContextKind) : table ? "table" : list ? "list" : "text",
    object, list, table, inField,
    link: range && { ...(range.mark.attrs as { href: string | null; anchor: string | null; tooltip: string | null }), from: range.from, to: range.to },
    comments: commentsAt(state),
    change: track ? (track === "formatChange" ? "format" : (track as "insertion" | "deletion")) : null,
  };
}

export interface TextCounts {
  words: number;
  characters: number;
  charactersWithSpaces: number;
  paragraphs: number;
}

const counts = new WeakMap<PmNode, TextCounts>();
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

function countText(text: string): TextCounts {
  const cjk = text.match(CJK)?.length ?? 0;
  const words = (cjk ? text.replace(CJK, " ") : text).match(/\S+/g)?.length ?? 0;
  const characters = [...text.replace(/\s/g, "")].length;
  const charactersWithSpaces = [...text.replace(/[\n\r]/g, "")].length;
  return { words: words + cjk, characters, charactersWithSpaces, paragraphs: characters > 0 ? 1 : 0 };
}

function countNode(node: PmNode): TextCounts {
  let total = counts.get(node);
  if (!total) {
    if (node.isTextblock) {
      let text = "";
      node.descendants((child) => {
        if (child.marks.some((mark) => mark.type.name === "deletion")) return false;
        if (child.isLeaf) text += child.text ?? child.type.spec.leafText?.(child) ?? "";
        return true;
      });
      total = countText(text);
    } else {
      total = { words: 0, characters: 0, charactersWithSpaces: 0, paragraphs: 0 };
      for (let index = 0; index < node.childCount; index += 1) add(total, countNode(node.child(index)));
    }
    counts.set(node, total);
  }
  return total;
}
function add(total: TextCounts, item: TextCounts) {
  total.words += item.words;
  total.characters += item.characters;
  total.charactersWithSpaces += item.charactersWithSpaces;
  total.paragraphs += item.paragraphs;
}

/** Counts of the whole document. Unchanged paragraphs are not read again. */
export const getDocumentCounts = (state: Pick<EditorState, "doc">): TextCounts => countNode(state.doc);

export function getSelectionCounts(state: EditorState): TextCounts | null {
  if (state.selection.empty) return null;
  const total: TextCounts = { words: 0, characters: 0, charactersWithSpaces: 0, paragraphs: 0 };
  let owner: PmNode | null = null;
  let text = "";
  for (const run of selectedRuns(state)) {
    if (run.paragraph.node !== owner) {
      add(total, countText(text));
      text = "";
      owner = run.paragraph.node;
    }
    if (run.node.marks.some((mark) => mark.type.name === "deletion")) continue;
    text += run.node.isText ? state.doc.textBetween(run.from, run.to) : run.node.type.spec.leafText?.(run.node) ?? "";
  }
  add(total, countText(text));
  return total;
}
