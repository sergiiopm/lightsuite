/** Places floating objects on their page and works out the room text has to leave them. */
import { PX_PER_EMU } from "./geometry";
import type { PageLayout, PlacedBox } from "./paginate";

export interface AnchorAttrs {
  wrap: "square" | "tight" | "through" | "topAndBottom" | "none";
  hRel?: string;
  hOffset?: number;
  hAlign?: string;
  vRel?: string;
  vOffset?: number;
  vAlign?: string;
  behind?: boolean;
  dist?: { t: number; r: number; b: number; l: number };
}

export interface Area { left: number; top: number; right: number; bottom: number }

const aligned = (align: string | undefined, from: number, to: number, size: number, mirrored: boolean): number => {
  const name = align === "inside" ? (mirrored ? "right" : "left") : align === "outside" ? (mirrored ? "left" : "right") : align;
  if (name === "right" || name === "bottom") return to - size;
  if (name === "center") return (from + to - size) / 2;
  return from;
};

/** Page coordinates of an object. `paragraph` is the block that holds it. */
export function objectArea(
  anchor: AnchorAttrs, size: { width: number; height: number }, page: PageLayout,
  column: { left: number; width: number }, paragraph: { left: number; top: number; line?: number },
): Area {
  const { geometry } = page;
  const even = page.number % 2 === 0;
  const right = geometry.left + geometry.contentWidth;
  const spansH: Record<string, [number, number]> = {
    page: [0, geometry.width], margin: [geometry.left, right], leftMargin: [0, geometry.left],
    rightMargin: [right, geometry.width], insideMargin: even ? [right, geometry.width] : [0, geometry.left],
    outsideMargin: even ? [0, geometry.left] : [right, geometry.width],
    character: [paragraph.left, right],
  };
  const spansV: Record<string, [number, number]> = {
    page: [0, geometry.height], margin: [page.bodyTop, geometry.bottom], topMargin: [0, page.bodyTop],
    bottomMargin: [geometry.bottom, geometry.height], insideMargin: [0, page.bodyTop],
    outsideMargin: [geometry.bottom, geometry.height],
  };
  const [x0, x1] = spansH[anchor.hRel ?? "column"] ?? [column.left, column.left + column.width];
  const [y0, y1] = spansV[anchor.vRel ?? "paragraph"] ?? [anchor.vRel === "line" ? (paragraph.line ?? paragraph.top) : paragraph.top, geometry.height];
  const left = anchor.hAlign
    ? aligned(anchor.hAlign, x0, x1, size.width, even)
    : x0 + (anchor.hOffset ?? 0) * PX_PER_EMU;
  let top = anchor.vAlign ? aligned(anchor.vAlign, y0, y1, size.height, false) : y0 + (anchor.vOffset ?? 0) * PX_PER_EMU;
  // Word keeps objects that follow the text inside the page.
  if (!spansV[anchor.vRel ?? "paragraph"]) top = Math.max(0, Math.min(top, geometry.height - size.height));
  return { left, top, right: left + size.width, bottom: top + size.height };
}

/** A cell in page coordinates, by its edges and by the room of its text. */
export interface CellArea { left: number; right: number; top: number; from: number; to: number }

export function cellArea(cell: HTMLElement, page: { left: number; top: number }, scale = 1): CellArea {
  const { left, right, top } = cell.getBoundingClientRect();
  const css = getComputedStyle(cell);
  const start = (left - page.left) / scale;
  const end = (right - page.left) / scale;
  return { left: start, right: end, top: (top - page.top) / scale, from: start + parseFloat(css.paddingLeft), to: end - parseFloat(css.paddingRight) };
}

/** The same in a cell, that is the page of its objects: measured in Word 365. What goes by the page or by its margins
    starts at the top of the cell, also when it asks for the middle or the bottom. */
export function objectInCell(
  anchor: AnchorAttrs, size: { width: number; height: number }, cell: CellArea, paragraph: { left: number; top: number; line?: number },
): Area {
  const start: [number, number] = [cell.left, cell.from];
  const end: [number, number] = [cell.to, cell.right];
  const spans: Record<string, [number, number]> = {
    page: [cell.left, cell.right], leftMargin: start, insideMargin: start, rightMargin: end, outsideMargin: end, character: [paragraph.left, cell.to],
  };
  const [x0, x1] = spans[anchor.hRel ?? "column"] ?? [cell.from, cell.to];
  const left = anchor.hAlign ? aligned(anchor.hAlign, x0, x1, size.width, false) : x0 + (anchor.hOffset ?? 0) * PX_PER_EMU;
  const follows = /^(?:paragraph|line)$/.test(anchor.vRel ?? "paragraph");
  const from = !follows ? cell.top : anchor.vRel === "line" ? (paragraph.line ?? paragraph.top) : paragraph.top;
  const top = from + (anchor.vAlign ? 0 : (anchor.vOffset ?? 0) * PX_PER_EMU);
  return { left, top, right: left + size.width, bottom: top + size.height };
}

export interface Exclusion {
  /** Block the float goes before. */
  host: PlacedBox;
  /** Where it keeps text out. */
  side: "left" | "right" | "all";
  width: number;
  /** From where the float starts to the top of the object, and to its bottom. */
  skip: number;
  height: number;
  /** The same float has the same one. */
  key: string;
}

/** Narrowest strip Word still puts text in: a quarter of an inch, measured in Word 365. */
export const MIN_STRIP = 24;
const round = (value: number) => Math.round(value * 64) / 64;

/** The float that keeps text out of `area` in a header, a footer or a note, given its blocks. */
export function exclusionFor(
  anchor: AnchorAttrs, area: Area, column: { left: number; width: number }, blocks: PlacedBox[],
  floatTop: (host: PlacedBox) => number,
): Exclusion | null {
  if (anchor.wrap === "none") return null;
  const dist = anchor.dist ?? { t: 0, r: 0, b: 0, l: 0 };
  const top = area.top - dist.t * PX_PER_EMU;
  const bottom = area.bottom + dist.b * PX_PER_EMU;
  const left = area.left - dist.l * PX_PER_EMU;
  const right = area.right + dist.r * PX_PER_EMU;
  const end = column.left + column.width;
  if (right <= column.left || left >= end) return null;
  const host = blocks.find((block) => block.bottom > top + 0.5);
  if (!host || host.y >= bottom) return null;
  const before = Math.max(0, left - column.left);
  const after = Math.max(0, end - right);
  let side: Exclusion["side"] = before > after ? "right" : "left";
  const strip = side === "right" ? before : after;
  if (anchor.wrap === "topAndBottom" || strip < MIN_STRIP) side = "all";
  const width = side === "all" ? column.width : side === "left" ? right - column.left : end - left;
  const start = floatTop(host);
  const skip = round(Math.max(0, top - start));
  const height = round(bottom - start);
  if (height <= 0) return null;
  return { host, side, width: round(width), skip, height, key: `${side}|${round(width)}|${skip}|${height}` };
}

export function exclusionElement(exclusion: Exclusion): HTMLElement {
  const element = document.createElement("div");
  element.className = "dl-exclusion";
  const { style } = element;
  style.cssFloat = exclusion.side === "right" ? "right" : "left";
  style.width = exclusion.side === "all" ? "100%" : `${exclusion.width}px`;
  style.height = `${exclusion.height}px`;
  if (exclusion.skip > 0) style.shapeOutside = `inset(${exclusion.skip}px 0 0 0)`;
  return element;
}

/** The column of a box. */
export function columnArea({ geometry, regions }: PageLayout, { x, y }: { x: number; y: number }) {
  const { columns } = regions.findLast((region) => region.top <= y + 0.5) ?? geometry;
  return { left: geometry.left + x, width: columns.at.find((column) => Math.abs(column.x - x) < 0.5)?.width ?? columns.width };
}
