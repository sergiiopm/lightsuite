/**
 * Derived structure of the document: list labels, note numbers, table regions and the
 * rules that depend on neighbouring paragraphs. It is drawn with decorations, so none
 * of it is ever part of the text.
 *
 * The state keeps one entry per top-level block, cached by node identity. Typing
 * re-examines only the block that changed; labels are recounted only when a change
 * alters the structure, and from that point on.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { ParagraphProps, RunProps, TableRegion } from "@/model/document";
import { ListCounter, type ListItem } from "../numbering/counter";
import { getParts } from "../parts";
import { charStyleOf, marksToRunProps } from "../props";
import type { TableAttrs } from "../schema/shapes";
import { listLabelClass } from "../styles/classes";
import { inkCss } from "../styles/colors";
import { borderCss, decorationCss } from "../styles/declarations";
import { fontFamilyCss, fontRatioCss } from "../styles/fonts";
import { defaultRun, getResolver, type StyleResolver, type TableContext } from "../styles/resolve";
import { pt } from "../units";
import { BlockDecorations } from "./block-decorations";

interface Spec {
  /** Offset from the start of the top-level block. */
  rel: number;
  size: number;
  attrs: Record<string, string>;
  inline?: boolean;
}

interface ParagraphInfo {
  rel: number;
  size: number;
  list: ListItem | null;
  /** Everything drawn on the paragraph that does not depend on counting. */
  classes: string;
  style: string;
  inline: Spec[];
  /** What the neighbours need to know. */
  styleId: string;
  contextual: boolean;
  borders: string;
  between: string;
  outline: number;
}

interface NoteInfo {
  rel: number;
  kind: "footnoteRef" | "endnoteRef";
  noteId: string;
  customMark: string | null;
}

interface BlockInfo {
  paragraphs: ParagraphInfo[];
  notes: NoteInfo[];
  cells: Spec[];
  /** Top-level paragraph, whose neighbours are other blocks. */
  lone: boolean;
  signature: string;
}

interface Entry {
  node: PmNode;
  info: BlockInfo;
  specs: Spec[];
  key: string;
  outer: Decoration | null;
  inner: DecorationSet;
}

export interface StructureState {
  resolver: StyleResolver;
  entries: Entry[];
  decorations: DecorationSet;
  /** Counters as they were before the block at `index`. */
  checkpoints: { index: number; lists: ListCounter; footnotes: number; endnotes: number }[];
}

export const structureKey = new PluginKey<StructureState>("doclight-structure");

const CHECKPOINT_EVERY = 256;

const bordersKey = (borders: ParagraphProps["borders"]): string => {
  if (!borders) return "";
  const sides = [borders.top, borders.bottom, borders.left, borders.right];
  return sides.some((side) => side && side.style !== "none" && side.style !== "nil") ? JSON.stringify(sides) : "";
};

/**
 * Word takes the height of a line from its text. CSS also counts the paragraph's own
 * font, so it is replaced where no visible text uses it.
 */
function strutStyle(node: PmNode, resolver: StyleResolver): string {
  if (node.childCount === 0) {
    const mark = node.attrs.markRun as RunProps | null;
    return strutCss(mark?.size, mark?.font);
  }
  let size: number | undefined = 0;
  let font: string | undefined;
  let hasFont = true;
  for (const child of node.children) {
    if (child.type.name.startsWith("bookmark")) continue;
    const value = (name: string, key: string) => child.marks.find((mark) => mark.type.name === name)?.attrs[key] as unknown;
    const ownSize = value("size", "value") as number | undefined;
    const ownFont = value("font", "name") as string | undefined;
    size = ownSize && size !== undefined ? Math.max(size, ownSize) : undefined;
    // Two fonts on one line share the baseline and make it higher, in Word too. The style's must not be a third one.
    hasFont &&= Boolean(ownFont) && (!font || font === ownFont);
    font = ownFont;
    if (!size && !hasFont) return "";
  }
  const base = resolver.style(resolver.paragraphStyleId(node.attrs)).run.size ?? defaultRun(resolver.sheet).size!;
  return strutCss(size && size < base ? size : undefined, hasFont ? font : undefined);
}
const strutCss = (size: number | undefined, font: string | undefined): string =>
  (size ? `font-size:${pt(size / 2)};` : "") + (font ? `font-family:${fontFamilyCss(font)};--dl-fr:${fontRatioCss(font)};` : "");

/** Label formatting that comes from the paragraph mark. */
function labelStyle(markRun: RunProps | null, styleFont: string): string {
  // Not the one of the text, which the paragraph may have taken in `strutStyle`.
  let css = `--dl-ln:${fontFamilyCss(markRun?.font ?? styleFont)};`;
  if (!markRun) return css;
  if (markRun.bold !== undefined) css += `--dl-lw:${markRun.bold ? "bold" : "normal"};`;
  if (markRun.italic !== undefined) css += `--dl-li:${markRun.italic ? "italic" : "normal"};`;
  if (markRun.color) css += `--dl-lc:${inkCss(markRun.color, "var(--dl-auto-color,#000)")};`;
  if (markRun.size) css += `--dl-ls:${pt(markRun.size / 2)};`;
  return css;
}

/**
 * CSS cannot cancel an inherited underline or strike. When a run switches off what the
 * style draws, the paragraph stops drawing it and the remaining runs draw their own.
 */
function decorationOverrides(node: PmNode, resolver: StyleResolver, inline: Spec[], rel: number): boolean {
  const styleRun = resolver.style(resolver.paragraphStyleId(node.attrs)).run;
  if (!decorationCss(styleRun)) return false;
  let cancels = false;
  node.forEach((child) => {
    cancels ||= child.marks.some((mark) => {
      const { name } = mark.type;
      return ((name === "strike" || name === "doubleStrike") && !mark.attrs.on) ||
        (name === "underline" && mark.attrs.style === "none");
    });
  });
  if (!cancels) return false;
  node.forEach((child, offset) => {
    const css = decorationCss(resolver.resolveRun(node.attrs, marksToRunProps(child.marks), charStyleOf(child.marks)));
    if (css) inline.push({ rel: rel + 1 + offset, size: child.nodeSize, attrs: { style: css }, inline: true });
  });
  return true;
}

function paragraphInfo(node: PmNode, rel: number, resolver: StyleResolver): ParagraphInfo {
  const { attrs } = node;
  const styleId = resolver.paragraphStyleId(attrs);
  const style = resolver.style(styleId).paragraph;
  const inline: Spec[] = [];
  const list = resolver.numberingOf(attrs);
  const borders: ParagraphProps["borders"] = attrs.borders ? { ...style.borders, ...attrs.borders } : style.borders;
  const between = borders?.between;
  return {
    rel,
    size: node.nodeSize,
    list,
    classes: decorationOverrides(node, resolver, inline, rel) ? "dl-nodeco" : "",
    style: strutStyle(node, resolver) + (list ? labelStyle(attrs.markRun, resolver.style(styleId).run.font ?? defaultRun(resolver.sheet).font!) : ""),
    inline,
    styleId,
    contextual: (attrs.contextualSpacing ?? style.contextualSpacing ?? resolver.sheet.defaults.paragraph.contextualSpacing) === true,
    borders: bordersKey(borders),
    between: between ? borderCss(between) : "",
    outline: attrs.outlineLevel ?? style.outlineLevel ?? 9,
  };
}

/** Regions of the table style that apply to a cell. */
function cellRegions(
  map: TableMap, rect: { left: number; top: number; right: number; bottom: number },
  look: ReadonlySet<TableRegion>, band: { rows: number; cols: number },
): TableRegion[] {
  const regions: TableRegion[] = [];
  const firstRow = look.has("firstRow") && rect.top === 0;
  const lastRow = look.has("lastRow") && rect.bottom === map.height && map.height > 1;
  const firstCol = look.has("firstCol") && rect.left === 0;
  const lastCol = look.has("lastCol") && rect.right === map.width && map.width > 1;
  if (look.has("band1Vert") && !firstCol && !lastCol) {
    const col = rect.left - (look.has("firstCol") ? 1 : 0);
    regions.push(Math.floor(col / band.cols) % 2 === 0 ? "band1Vert" : "band2Vert");
  }
  if (look.has("band1Horz") && !firstRow && !lastRow) {
    const row = rect.top - (look.has("firstRow") ? 1 : 0);
    regions.push(Math.floor(row / band.rows) % 2 === 0 ? "band1Horz" : "band2Horz");
  }
  if (firstRow) regions.push("firstRow");
  if (lastRow) regions.push("lastRow");
  if (firstCol) regions.push("firstCol");
  if (lastCol) regions.push("lastCol");
  if (firstRow && firstCol) regions.push("nwCell");
  if (firstRow && lastCol) regions.push("neCell");
  if (lastRow && firstCol) regions.push("swCell");
  if (lastRow && lastCol) regions.push("seCell");
  return regions;
}

export const DEFAULT_LOOK: readonly TableRegion[] = ["firstRow", "firstCol", "band1Horz"];

export function tableContext(table: PmNode, cellRel: number, resolver: StyleResolver): TableContext {
  const map = TableMap.get(table);
  const { styleId, look } = table.attrs as TableAttrs;
  const band = resolver.tableStyle(styleId).table.bandSize ?? { rows: 1, cols: 1 };
  return { styleId, regions: cellRegions(map, map.findCell(cellRel), new Set(look ?? DEFAULT_LOOK), band) };
}

function tableCells(table: PmNode, rel: number, resolver: StyleResolver): Spec[] {
  const map = TableMap.get(table);
  const { styleId, look } = table.attrs as TableAttrs;
  const enabled = new Set(look ?? DEFAULT_LOOK);
  const band = resolver.tableStyle(styleId).table.bandSize ?? { rows: 1, cols: 1 };
  const cells: Spec[] = [];
  const seen = new Set<number>();
  for (let index = 0; index < map.map.length; index += 1) {
    const pos = map.map[index];
    if (seen.has(pos)) continue;
    seen.add(pos);
    const cell = table.nodeAt(pos);
    if (!cell) continue;
    const left = index % map.width;
    const top = Math.floor(index / map.width);
    const rect = { left, top, right: left + cell.attrs.colspan, bottom: top + cell.attrs.rowspan };
    const classes: string[] = cellRegions(map, rect, enabled, band).map((region) => `tr-${region}`);
    if (rect.left === 0) classes.push("e-l");
    if (rect.top === 0) classes.push("e-t");
    if (rect.right >= map.width) classes.push("e-r");
    if (rect.bottom >= map.height) classes.push("e-b");
    if (classes.length) cells.push({ rel: rel + 1 + pos, size: cell.nodeSize, attrs: { class: classes.join(" ") } });
  }
  return cells;
}

/** Classes and styles a paragraph gets from the paragraphs around it. */
function neighbourAttrs(previous: ParagraphInfo | null, current: ParagraphInfo, next: ParagraphInfo | null) {
  let { classes, style } = current;
  if (current.contextual) {
    if (previous?.styleId === current.styleId) classes += " dl-tight-before";
    if (next?.styleId === current.styleId) classes += " dl-tight-after";
  }
  if (current.borders) {
    if (previous?.borders === current.borders) {
      classes += " dl-join-before";
      if (current.between) style += `--dl-between:${current.between};`;
    }
    if (next?.borders === current.borders) classes += " dl-join-after";
  }
  return { classes, style };
}

const paragraphAt = (entry: Entry | undefined) => (entry?.info.lone ? entry.info.paragraphs[0] : null);

class Analyzer {
  private readonly blocks = new WeakMap<PmNode, BlockInfo>();
  private readonly containers = new WeakMap<PmNode, BlockInfo>();

  constructor(private readonly resolver: StyleResolver) {}

  block(node: PmNode): BlockInfo {
    let info = this.blocks.get(node);
    if (!info) {
      info = node.isTextblock ? this.textblock(node) : this.container(node);
      this.blocks.set(node, info);
    }
    return info;
  }

  private textblock(node: PmNode): BlockInfo {
    const paragraph = paragraphInfo(node, 0, this.resolver);
    const info: BlockInfo = { paragraphs: [paragraph], notes: this.notes(node), cells: [], lone: true, signature: "" };
    const { size: _size, rel: _rel, ...drawn } = paragraph;
    // Runs drawn one by one move with every edit, so they are never considered unchanged.
    info.signature = paragraph.inline.length ? `!${Math.random()}` : JSON.stringify([drawn, info.notes.map((note) => note.noteId)]);
    return info;
  }

  private notes(node: PmNode): NoteInfo[] {
    const notes: NoteInfo[] = [];
    for (let index = 0, offset = 1; index < node.childCount; index += 1) {
      const child = node.child(index);
      const kind = child.type.name;
      if (kind === "footnoteRef" || kind === "endnoteRef") {
        notes.push({ rel: offset, kind, noteId: child.attrs.noteId, customMark: child.attrs.customMark });
      } else if (kind === "field") {
        for (const note of this.notes(child)) notes.push({ ...note, rel: note.rel + offset });
      }
      offset += child.nodeSize;
    }
    return notes;
  }

  /** Tables, cells and content controls, merged from their children's cached analysis. */
  private container(node: PmNode): BlockInfo {
    const cached = this.containers.get(node);
    if (cached) return cached;
    const merged: BlockInfo = { paragraphs: [], notes: [], cells: [], lone: false, signature: "" };
    const signatures: string[] = [];
    const children: { info: BlockInfo; offset: number }[] = [];
    node.forEach((child, offset) => {
      if (child.isTextblock || child.childCount > 0) children.push({ info: this.block(child), offset: offset + 1 });
    });
    children.forEach(({ info, offset }, index) => {
      const at = <T extends { rel: number }>(item: T): T => ({ ...item, rel: item.rel + offset });
      const lone = (other: BlockInfo | undefined) => (other?.lone ? other.paragraphs[0] : null);
      for (const paragraph of info.paragraphs) {
        const placed = { ...at(paragraph), inline: paragraph.inline.map(at) };
        if (info.lone) {
          Object.assign(placed, neighbourAttrs(lone(children[index - 1]?.info), paragraph, lone(children[index + 1]?.info)));
        }
        merged.paragraphs.push(placed);
        signatures.push(`${placed.classes}|${placed.style}`);
      }
      for (const note of info.notes) merged.notes.push(at(note));
      for (const cell of info.cells) merged.cells.push(at(cell));
      signatures.push(info.signature);
    });
    if (node.type.name === "table") {
      merged.cells.push(...tableCells(node, 0, this.resolver));
      for (const cell of merged.cells) signatures.push(cell.attrs.class);
    }
    merged.signature = signatures.join("\n");
    this.containers.set(node, merged);
    return merged;
  }
}

const analyzers = new WeakMap<StyleResolver, Analyzer>();
function analyzerFor(resolver: StyleResolver): Analyzer {
  let analyzer = analyzers.get(resolver);
  if (!analyzer) analyzers.set(resolver, (analyzer = new Analyzer(resolver)));
  return analyzer;
}

function buildSpecs(
  entry: Pick<Entry, "info">, previous: ParagraphInfo | null, next: ParagraphInfo | null,
  counters: { lists: ListCounter; footnotes: number; endnotes: number },
): Spec[] {
  const { info } = entry;
  const specs: Spec[] = [...info.cells];
  for (const paragraph of info.paragraphs) {
    const { classes, style } = info.lone ? neighbourAttrs(previous, paragraph, next) : paragraph;
    const attrs: Record<string, string> = {};
    let className = classes.trim();
    if (paragraph.list) {
      const label = counters.lists.next(paragraph.list);
      className += ` dl-num ${listLabelClass(paragraph.list.numId, paragraph.list.level)}`;
      attrs["data-num"] = label;
    }
    if (className) attrs.class = className.trim();
    if (style) attrs.style = style;
    if (className || style) specs.push({ rel: paragraph.rel, size: paragraph.size, attrs });
    specs.push(...paragraph.inline);
  }
  for (const note of info.notes) {
    let label = note.customMark ?? "";
    if (!note.customMark) {
      label = String(note.kind === "footnoteRef" ? (counters.footnotes += 1) : (counters.endnotes += 1));
      if (note.kind === "endnoteRef") label = toLowerRoman(Number(label));
    }
    specs.push({ rel: note.rel, size: 1, attrs: { "data-mark": label } });
  }
  return specs;
}

const toLowerRoman = (value: number) => {
  let rest = value;
  let text = "";
  for (const [amount, digits] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"],
    [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) {
    for (; rest >= amount; rest -= amount) text += digits;
  }
  return text;
};

/** Identity of what is drawn, without the position. */
const specsKey = (specs: Spec[]) =>
  specs.length ? specs.map((spec) => `${spec.rel},${spec.size},${JSON.stringify(spec.attrs)}`).join(";") : "";

function createEntry(node: PmNode, info: BlockInfo, specs: Spec[], key: string): Entry {
  let outer: Decoration | null = null;
  const inside: Decoration[] = [];
  for (const { rel, size, attrs, inline } of specs) {
    if (rel === 0) outer = Decoration.node(0, node.nodeSize, attrs);
    else inside.push(inline ? Decoration.inline(rel - 1, rel - 1 + size, attrs) : Decoration.node(rel - 1, rel - 1 + size, attrs));
  }
  return { node, info, specs, key, outer, inner: inside.length ? DecorationSet.create(node, inside) : DecorationSet.empty };
}

const draw = (doc: PmNode, entries: Entry[]) => new BlockDecorations(doc, (index) => entries[index]);

function compute(
  doc: PmNode, resolver: StyleResolver, old: StructureState | null,
  firstChanged: number, suffix: number,
): StructureState {
  const analyzer = analyzerFor(resolver);
  const count = doc.childCount;
  const reuseSuffixFrom = count - suffix;
  const oldOffset = old ? old.entries.length - count : 0;
  const start = Math.max(0, firstChanged - 1);

  const checkpoints = old ? old.checkpoints.filter((checkpoint) => checkpoint.index <= start) : [];
  const from = checkpoints.at(-1) ?? { index: 0, lists: new ListCounter(resolver.numbering), footnotes: 0, endnotes: 0 };
  if (!checkpoints.length) checkpoints.push({ ...from, lists: from.lists.clone() });
  const counters = { lists: from.lists.clone(), footnotes: from.footnotes, endnotes: from.endnotes };

  const entries: Entry[] = old ? old.entries.slice(0, from.index) : [];
  const infos: BlockInfo[] = [];
  for (let index = from.index; index < count; index += 1) {
    const reused = old && (index < firstChanged || index >= reuseSuffixFrom)
      ? old.entries[index < firstChanged ? index : index + oldOffset].info
      : analyzer.block(doc.child(index));
    infos.push(reused);
  }
  const lone = (info: BlockInfo | undefined) => (info?.lone ? info.paragraphs[0] : null);

  for (let index = from.index; index < count; index += 1) {
    if (index % CHECKPOINT_EVERY === 0 && index > (checkpoints.at(-1)?.index ?? -1)) {
      checkpoints.push({ index, lists: counters.lists.clone(), footnotes: counters.footnotes, endnotes: counters.endnotes });
    }
    const node = doc.child(index);
    const info = infos[index - from.index];
    const isOld = old && (index < firstChanged || index >= reuseSuffixFrom);
    const previousEntry = isOld ? old.entries[index < firstChanged ? index : index + oldOffset] : undefined;
    const nearChange = index >= start && index <= reuseSuffixFrom;
    const counts = info.notes.length > 0 || info.paragraphs.some((paragraph) => paragraph.list);
    if (previousEntry && !nearChange && !counts) {
      entries.push(previousEntry);
    } else {
      const at = index - from.index;
      const before = at > 0 ? lone(infos[at - 1]) : paragraphAt(entries[index - 1]);
      const specs = buildSpecs({ info }, before, lone(infos[at + 1]), counters);
      const key = specsKey(specs);
      entries.push(previousEntry && previousEntry.key === key ? previousEntry : createEntry(node, info, specs, key));
    }
  }
  return { resolver, entries, decorations: draw(doc, entries), checkpoints };
}

/** Whether every change happened inside the text of a paragraph, leaving block positions in place. */
function isTextEdit(tr: Transaction): boolean {
  return tr.steps.every((_step, index) => {
    let inside = true;
    tr.mapping.maps[index].forEach((oldStart, oldEnd, newStart, newEnd) => {
      const before = tr.docs[index].resolve(oldStart);
      const after = (tr.docs[index + 1] ?? tr.doc).resolve(newStart);
      inside &&= before.parent.isTextblock && oldEnd <= before.end() && after.parent.isTextblock && newEnd <= after.end();
    });
    return inside;
  });
}

export function updateStructure(tr: Transaction, state: StructureState): StructureState {
  const oldDoc = tr.before;
  const { doc } = tr;
  const shortest = Math.min(oldDoc.childCount, doc.childCount);
  let first = 0;
  while (first < shortest && oldDoc.child(first) === doc.child(first)) first += 1;
  let suffix = 0;
  while (
    suffix < shortest - first &&
    oldDoc.child(oldDoc.childCount - 1 - suffix) === doc.child(doc.childCount - 1 - suffix)
  ) suffix += 1;
  if (first === doc.childCount && first === oldDoc.childCount) return state;

  const single = doc.childCount === oldDoc.childCount && first + suffix === doc.childCount - 1;
  if (single) {
    const node = doc.child(first);
    const info = analyzerFor(state.resolver).block(node);
    const entry = state.entries[first];
    if (info.signature === entry.info.signature && isTextEdit(tr)) {
      let pos = 0;
      for (let index = 0; index < first; index += 1) pos += doc.child(index).nodeSize;
      const place = (rel: number, assoc: number) => tr.mapping.map(pos + rel, assoc) - pos;
      const specs = entry.specs.map((spec) => {
        const rel = place(spec.rel, 1);
        return { ...spec, rel, size: place(spec.rel + spec.size, -1) - rel };
      });
      const entries = state.entries.slice();
      entries[first] = createEntry(node, info, specs, "");
      return { ...state, entries, decorations: draw(doc, entries) };
    }
  }
  return compute(doc, state.resolver, state, first, suffix);
}

export function structurePlugin(): Plugin<StructureState> {
  return new Plugin<StructureState>({
    key: structureKey,
    state: {
      init: (_config, state) => compute(state.doc, getResolver(getParts(state)), null, 0, 0),
      apply(tr, value, _old, state) {
        const resolver = getResolver(getParts(state));
        if (resolver !== value.resolver) return compute(tr.doc, resolver, null, 0, 0);
        return tr.docChanged ? updateStructure(tr, value) : value;
      },
    },
    props: {
      decorations: (state) => structureKey.getState(state)?.decorations,
    },
  });
}

/** Label of the list item at a paragraph position, or null. */
export function listLabelAt(state: EditorState, paragraphPos: number): string | null {
  const found = structureKey.getState(state)?.decorations.find(paragraphPos, paragraphPos + 1);
  for (const deco of found ?? []) {
    if (deco.from !== paragraphPos) continue;
    // The public type hides the attributes of node decorations.
    const label = (deco as unknown as { type: { attrs?: Record<string, string> } }).type.attrs?.["data-num"];
    if (label !== undefined) return label;
  }
  return null;
}

export interface BlockEntry {
  node: PmNode;
  pos: number;
}
export interface OutlineItem {
  /** Position of the paragraph. */
  pos: number;
  /** 0-8. */
  level: number;
  text: string;
  label: string | null;
}

/** Headings in order, for navigation and the table of contents. */
export function getOutline(state: EditorState): OutlineItem[] {
  const structure = structureKey.getState(state);
  if (!structure) return [];
  const items: OutlineItem[] = [];
  let pos = 0;
  structure.entries.forEach((entry, index) => {
    const node = state.doc.child(index);
    if (node.type.name !== "sdtBlock" || node.attrs.kind !== "toc") {
      for (const paragraph of entry.info.paragraphs) {
        if (paragraph.outline > 8) continue;
        const at = pos + paragraph.rel;
        const target = state.doc.nodeAt(at);
        const text = target ? textOf(target).trim() : "";
        if (!text) continue;
        const spec = entry.specs.find((candidate) => candidate.rel === paragraph.rel && candidate.attrs["data-num"]);
        items.push({ pos: at, level: paragraph.outline, text, label: spec?.attrs["data-num"] ?? null });
      }
    }
    pos += node.nodeSize;
  });
  return items;
}

const textOf = (node: PmNode): string => node.textBetween(0, node.content.size, " ", (leaf) => leaf.type.spec.leafText?.(leaf) ?? "");
