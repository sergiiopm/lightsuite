/** Layout as ProseMirror decorations. They are not part of the document, nor of undo, copy or selection. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Decoration, type DecorationSet } from "@tiptap/pm/view";
import { isObjectBox, type RawAttrs } from "@/editor/core/schema/raw";
import type { Box } from "./boxes";
import { floatingOf } from "./floating";
import { frameOf } from "./frames";
import { isSectionMark } from "./measure";
import type { Break, PageLayout } from "./paginate";

export type SpecKind = "gap" | "static" | "inset" | "anchor" | "wrap" | "mark";
export interface LayoutSpec {
  dl: SpecKind;
  key: string;
  /** Pixels, for spacers inside paragraphs. */
  lineGap?: number;
  /** Spacer above the block. */
  top?: boolean;
}

export interface Wanted {
  from: number;
  to: number;
  key: string;
  make(): Decoration;
}

export const specOf = (decoration: Decoration) => decoration.spec as LayoutSpec;

/** A hair over the value: the browser rounds lengths down to 1/64 of a pixel, and that would add up. */
const pxText = (value: number) => `${Math.round((value + 0.001) * 10000) / 10000}px`;

function node(kind: SpecKind, target: { pos: number; node: PmNode }, name: string, style: string, extra: Partial<LayoutSpec> = {}): Wanted {
  const key = `${name}|${style}`;
  const to = target.pos + target.node.nodeSize;
  return {
    from: target.pos, to, key,
    make: () => Decoration.node(target.pos, to, { class: name, ...(style && { style }) }, { dl: kind, key, ...extra } satisfies LayoutSpec),
  };
}

/** The last character or object before `offset`, which must not be a manual line break. */
function lastInline(paragraph: PmNode, offset: number): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  paragraph.nodesBetween(0, offset, (child, pos) => {
    if (pos >= offset) return false;
    if (child.isText) {
      const text = child.text!;
      const end = Math.min(offset - pos, text.length);
      let size = 1;
      const code = text.charCodeAt(end - 1);
      if (code >= 0xdc00 && code <= 0xdfff && end > 1) size = 2;
      found = { from: pos + end - size, to: pos + end };
    } else if (child.isLeaf && child.type.name !== "hardBreak" && !child.type.name.startsWith("bookmark") &&
      !floatingOf(child) && pos + child.nodeSize <= offset) {
      found = { from: pos, to: pos + child.nodeSize };
    }
    return true;
  });
  return found;
}

export function breakDecorations(brk: Break, into: Wanted[], until: number | null = null): void {
  const { box, gap, shift } = brk;
  if (brk.at === "block") {
    // Positive margins collapse with the one above; negative ones add to it.
    const margin = gap >= brk.above ? gap : gap - brk.above;
    into.push(node("gap", box, "dl-brk", `--dl-gap:${pxText(margin)}`, { top: true }));
  } else if (brk.at === "line" && box.kind === "text") {
    const base = box.pos + 1;
    const start = base + box.lineStart(brk.line!);
    if (brk.forced !== undefined) {
      const { rel } = box.forced[brk.forced];
      const child = box.node.nodeAt(rel);
      if (child && gap > 0) into.push(node("gap", { pos: base + rel, node: child }, "dl-break-gap", `--dl-gap:${pxText(gap)}`, { lineGap: gap }));
    } else if (gap > 0) {
      const last = lastInline(box.node, start - base);
      if (last) {
        const from = base + last.from;
        const to = base + last.to;
        const style = `--dl-gap:${pxText(gap)}`;
        const key = `line|${style}`;
        into.push({
          from, to, key,
          make: () => Decoration.inline(from, to, { nodeName: "span", class: "dl-line-gap", style }, { dl: "gap", key, lineGap: gap } satisfies LayoutSpec),
        });
      }
    }
    if (shift.dx || shift.dy) {
      const from = start;
      const to = until ?? base + box.node.content.size;
      const style = `--dl-dx:${pxText(shift.dx)};--dl-dy:${pxText(shift.dy)}`;
      const key = `shift|${style}`;
      if (to > from) {
        into.push({
          from, to, key,
          make: () => Decoration.inline(from, to, { class: "dl-shift", style }, { dl: "gap", key } satisfies LayoutSpec),
        });
      }
    }
  } else if (box.kind === "table") {
    const row = box.rows[brk.row!];
    for (const { cell, gap: cellGap, brk: inner } of brk.cells) {
      if (inner) {
        into.push(node("gap", cell, "dl-cell-cut", ""));
        breakDecorations(inner, into);
      } else {
        into.push(node("gap", cell, "dl-cell-gap", `--dl-gap:${pxText(cell.padding + cellGap)}`));
      }
    }
    const cells = row.cells();
    const own = brk.cells.some(({ brk: inner }) => !inner);
    if (row.sized && own && cells[0]) {
      const pos = cells[0].pos - 1;
      const rowNode = box.node.child(brk.row!);
      into.push(node("gap", { pos, node: rowNode }, "dl-row-gap", `--dl-gap:${pxText(row.bottom - row.top + brk.gap)}`));
    }
    if (shift.dx || shift.dy) {
      const style = `--dl-dx:${pxText(shift.dx)};--dl-dy:${pxText(shift.dy)}`;
      for (let index = brk.row!; index < (until ?? box.rows.length); index += 1) {
        const first = box.rows[index].cells()[0];
        if (first) into.push(node("gap", { pos: first.pos - 1, node: box.node.child(index) }, "dl-shift", style));
      }
    }
  }
}

/** Visible bands of a box that goes across pages, so borders and shading stop at the page edge. */
export function clipDecoration(box: Box, bands: [top: number, bottom: number][], into: Wanted[]): void {
  const far = 20000;
  const points = bands.flatMap(([top, bottom]) => [
    `-${far}px ${pxText(top)}`, `${far}px ${pxText(top)}`, `${far}px ${pxText(bottom)}`, `-${far}px ${pxText(bottom)}`,
  ]);
  into.push(node("gap", box, "dl-clip", `--dl-clip:polygon(${points.join(",")})`));
}

/** Inline images, charts and the like, and nothing else. */
export function isPicture(textblock: PmNode): boolean {
  let images = 0;
  for (let index = 0; index < textblock.childCount; index += 1) {
    const child = textblock.child(index);
    const isObject = child.type.name === "image" || (child.type.name === "rawInline" && isObjectBox(child.attrs as RawAttrs));
    if (isObject && !floatingOf(child)) images += 1;
    else if (!child.type.name.startsWith("bookmark")) return false;
  }
  return images > 0;
}

/** Marks that do not depend on where pages break: objects out of the flow and breaks inside the text. */
export function staticDecorations(block: PmNode, pos: number): Decoration[] {
  const found: Decoration[] = [];
  const add = (from: number, child: PmNode, name: string) => found.push(
    Decoration.node(from, from + child.nodeSize, { class: name }, { dl: "static", key: name } satisfies LayoutSpec),
  );
  const visit = (textblock: PmNode, start: number) => {
    if (isPicture(textblock)) add(start, textblock, "dl-picture");
    textblock.descendants((child, rel) => {
      const from = start + 1 + rel;
      const floating = floatingOf(child);
      if (floating) add(from, child, floating.anchor.behind ? "dl-anchored dl-behind" : "dl-anchored");
      else if (child.type.name === "pageBreak" || child.type.name === "columnBreak") {
        let content = false;
        textblock.nodesBetween(rel + 1, textblock.content.size, (next, at) => {
          if (at > rel && next.isInline && !next.type.name.startsWith("bookmark")) content = true;
        });
        if (content) add(from, child, "dl-break-mid");
      }
    });
  };
  if (block.isTextblock) {
    visit(block, pos);
    if (frameOf(block)) add(pos, block, "dl-frame");
    if (block.attrs.sectionId) add(pos, block, isSectionMark(block) ? "dl-section-end dl-section-mark" : "dl-section-end");
  } else block.descendants((child, rel) => {
    if (!child.isTextblock) return true;
    visit(child, pos + 1 + rel);
    return false;
  });
  return found;
}

export function columnDecoration(box: Box, dx: number, into: Wanted[]): void {
  if (dx) into.push(node("gap", box, "dl-col", `--dl-dx:${pxText(dx)}`));
}
export const insetDecoration = (box: { pos: number; node: PmNode }, inset: number): Wanted =>
  node("inset", box, "dl-inset", `--dl-sr:${pxText(inset)}`);

export const narrowDecoration = (box: Box, by: number): Wanted => node("gap", box, "dl-narrow", `--dl-sn:${pxText(by)}`);

/** Mark of a note where it is not the one the editor counts. */
export const markDecoration = (pos: number, label: string): Wanted => ({
  from: pos, to: pos + 1, key: label,
  make: () => Decoration.node(pos, pos + 1, { "data-note": label }, { dl: "mark", key: label } satisfies LayoutSpec),
});

/** What to add and remove so that `set` has exactly `wanted` between two positions. */
export function difference(
  set: DecorationSet, wanted: Wanted[], from: number, to: number, kind: SpecKind,
): { add: Decoration[]; remove: Decoration[] } {
  const current = new Map<string, Decoration[]>();
  for (const decoration of set.find(from, to, (spec) => spec.dl === kind)) {
    if (decoration.from < from || decoration.to > to) continue;
    const key = `${decoration.from}|${decoration.to}|${specOf(decoration).key}`;
    const same = current.get(key);
    if (same) same.push(decoration);
    else current.set(key, [decoration]);
  }
  const add: Decoration[] = [];
  for (const item of wanted) {
    const same = current.get(`${item.from}|${item.to}|${item.key}`);
    if (same?.length) same.pop();
    else add.push(item.make());
  }
  return { add, remove: [...current.values()].flat() };
}

export const boxesOf = (page: PageLayout): Box[] => page.placed.map((placed) => placed.box);
