/**
 * Page borders and line numbers. The contract keeps both as the file has them, inside
 * `Section.raw`; the rules here are the ones measured in the PDFs Word makes.
 */
import type { Border, Section } from "@/model/document";
import type { Box } from "./boxes";
import { inkCss } from "@/editor/core/styles/colors";
import { borderCss } from "@/editor/core/styles/declarations";
import { PX_PER_TWIP } from "./geometry";
import type { PageLayout } from "./paginate";

const PX_PER_PT = 4 / 3;
const SIDES = ["top", "right", "bottom", "left"] as const;
type Side = (typeof SIDES)[number];

interface PageBorder extends Border { shadow: boolean }
export interface PageBorders {
  /** From the edge of the paper, and not from the text. */
  fromPage: boolean;
  display: "allPages" | "firstPage" | "notFirstPage";
  sides: Partial<Record<Side, PageBorder>>;
}
export interface LineNumbering {
  every: number;
  /** The first line gets the next one. */
  start: number;
  /** Pixels between the number and the text; null as Word chooses. */
  distance: number | null;
  restart: "newPage" | "newSection" | "continuous";
}

const tagOf = (xml: string, name: string) => new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>`).exec(xml)?.[0] ?? null;
const attribute = (tag: string, name: string) => new RegExp(`\\s(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1];
const integer = (tag: string, name: string) => Number.parseInt(attribute(tag, name) ?? "", 10) || 0;

interface Marks {
  borders: PageBorders | null;
  numbers: LineNumbering | null;
  /** Some border is made of pictures, which are not drawn. */
  pictures: boolean;
}
const marks = new WeakMap<Section, Marks>();

export function marksOf(section: Section | undefined): Marks {
  if (!section?.raw) return { borders: null, numbers: null, pictures: false };
  let found = marks.get(section);
  if (!found) marks.set(section, (found = { borders: parseBorders(section.raw), numbers: parseNumbers(section.raw), pictures: hasPictures(section.raw) }));
  return found;
}

/** Word has more than 160 borders made of pictures. Those are not drawn, and the app says so when it opens the file. */
const LINES = /^(?:single|thick|double|dotted|dashed|dotDash|dotDotDash|triple|thin\w+Gap|thick\w+Gap|wave|doubleWave|dashSmallGap|dashDotStroked|threeDEmboss|threeDEngrave|outset|inset)$/;

function hasPictures(raw: string): boolean {
  const element = /<(\w+:)?pgBorders\b[^>]*>[\s\S]*?<\/\1?pgBorders>/.exec(raw)?.[0] ?? "";
  return SIDES.some((side) => {
    const style = attribute(tagOf(element, side) ?? "", "val");
    return style && !LINES.test(style) && style !== "nil" && style !== "none";
  });
}

function parseBorders(raw: string): PageBorders | null {
  const element = /<(\w+:)?pgBorders\b[^>]*>[\s\S]*?<\/\1?pgBorders>/.exec(raw)?.[0];
  if (!element) return null;
  const root = tagOf(element, "pgBorders")!;
  const sides: PageBorders["sides"] = {};
  for (const side of SIDES) {
    const tag = tagOf(element, side);
    const style = tag && attribute(tag, "val");
    if (!tag || !style || !LINES.test(style)) continue;
    const color = attribute(tag, "color") ?? "auto";
    sides[side] = {
      style, size: integer(tag, "sz") || 4, space: integer(tag, "space"), color: /^[0-9a-f]{6}$/i.test(color) ? color : "auto",
      shadow: /^(?:1|true|on)$/.test(attribute(tag, "shadow") ?? ""),
    };
  }
  if (!Object.keys(sides).length) return null;
  const display = attribute(root, "display");
  return {
    sides, fromPage: attribute(root, "offsetFrom") === "page",
    display: display === "firstPage" || display === "notFirstPage" ? display : "allPages",
  };
}

function parseNumbers(raw: string): LineNumbering | null {
  const tag = tagOf(raw, "lnNumType");
  const every = tag ? integer(tag, "countBy") : 0;
  if (!tag || every < 1) return null;
  const restart = attribute(tag, "restart");
  return {
    every, start: integer(tag, "start"), distance: integer(tag, "distance") * PX_PER_TWIP || null,
    restart: restart === "newSection" || restart === "continuous" ? restart : "newPage",
  };
}

const COMPOUND = /^(?:thin|thick)\w+Gap$/;

/** Points a border takes. The lines and gaps of the compound ones add to the size in the file. */
function thickness({ style, size }: Border): number {
  const line = Math.max(size / 8, 0.25);
  if (style === "triple") return line * 5;
  if (style === "double" || style.startsWith("thinThickThin")) return line * 3;
  if (!COMPOUND.test(style)) return line;
  return style.endsWith("SmallGap") ? line + 1.5 : line * 2;
}

export interface Edges { top: number; right: number; bottom: number; left: number }

/** `text` is what the borders go around when they are measured from the text. */
export function borderElement(borders: PageBorders, paper: { width: number; height: number }, text: Edges): HTMLElement {
  const { sides, fromPage } = borders;
  const wide = (side: Side) => (sides[side] ? thickness(sides[side]) * PX_PER_PT : 0);
  const shadow = SIDES.map((side) => (sides[side]?.shadow ? wide(side) : 0)).reduce((a, b) => Math.max(a, b));
  // Distance from the edge of the paper to the outer edge of the line. Lines without another one at their end reach the edge.
  const inset = (side: Side, edge: number) => {
    const border = sides[side];
    if (!border) return fromPage ? 0 : edge;
    return fromPage ? (border.space ?? 0) * PX_PER_PT + shadow : edge - (border.space ?? 0) * PX_PER_PT - wide(side);
  };
  const box = document.createElement("div");
  box.className = "dl-page-border";
  const left = inset("left", text.left);
  const top = inset("top", text.top);
  const width = paper.width - inset("right", paper.width - text.right) - left;
  const height = paper.height - inset("bottom", paper.height - text.bottom) - top;
  let css = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;`;
  for (const side of SIDES) {
    const border = sides[side];
    if (border) css += `border-${side}:${borderCss(border)};border-${side}-width:${wide(side)}px;${COMPOUND.test(border.style) ? `border-${side}-style:double;` : ""}`;
  }
  const shaded = SIDES.map((side) => sides[side]).find((border) => border?.shadow);
  if (shaded) css += `box-shadow:${shadow}px ${shadow}px 0 0 ${inkCss(shaded.color, "var(--dl-auto-color,#000)")};`;
  box.style.cssText = css;
  return box;
}

/** Word leaves tables, frames and the mark that only ends a section without numbers. */
const isNumbered = (box: Box) => box.kind === "text" && !box.mark && !box.frame &&
  !/<(?:\w+:)?suppressLineNumbers\b(?![^>]*="(?:0|false|off)")/.test(String(box.node.attrs.rawPPr ?? ""));

interface Slice { box: Box; x: number; section: number; lines: number }

/** Text of a page in reading order, once per paragraph, with the lines it has there. */
function slicesOf(page: PageLayout, next: PageLayout | undefined): Slice[] {
  const slices: Slice[] = [];
  let section = page.start.section;
  for (const { box, x } of page.placed) {
    if (slices.at(-1)?.box === box) continue;
    let lines = 0;
    if (box.kind === "text" && isNumbered(box)) {
      const from = page.start.box === box ? (page.start.text?.line ?? 0) : 0;
      const to = next?.start.box === box ? next.start.text?.line : undefined;
      lines = Math.max(0, (to ?? box.lines().length) - from);
    }
    slices.push({ box, x, section, lines });
    if (box.sectionEnd && next?.start.box !== box) section += 1;
  }
  return slices;
}

/** Where the count is when a page begins. */
export interface LineCount { count: number; numbered: boolean }

function begin(state: LineCount, numbers: LineNumbering | null, turned: "page" | "section"): LineCount {
  if (!numbers) return { count: 0, numbered: false };
  const again = !state.numbered || numbers.restart === (turned === "page" ? "newPage" : "newSection");
  return { count: again ? numbers.start : state.count, numbered: true };
}

export interface NumberedLine { text: string; right: number; y: number }

/**
 * Counts the lines of a page. With `baselines`, also says where each number goes: from the
 * client height of the baselines of a paragraph that are in the page, to pixels of the page.
 */
export function countLines(
  page: PageLayout, next: PageLayout | undefined, sections: readonly Section[], state: LineCount,
  baselines?: (box: Box) => number[],
): { end: LineCount; lines: NumberedLine[] } {
  const lines: NumberedLine[] = [];
  let current = begin(state, marksOf(sections[page.start.section]).numbers, "page");
  if (page.start.sectionPage === 1 && page.start.section > 0) current = begin(current, marksOf(sections[page.start.section]).numbers, "section");
  let section = page.start.section;
  for (const slice of slicesOf(page, next)) {
    if (slice.section !== section) {
      section = slice.section;
      current = begin(current, marksOf(sections[section]).numbers, "section");
    }
    const { numbers } = marksOf(sections[section]);
    if (!numbers || !slice.lines) continue;
    if (baselines) {
      const { left } = page.geometry;
      const placed = page.placed.filter((item) => item.box === slice.box);
      const count = page.regions.find((region) => region.section === section)?.columns.count ?? 1;
      const gap = numbers.distance ?? (count > 1 ? 9 : 18) * PX_PER_PT;
      let column = 0;
      let above = -Infinity;
      baselines(slice.box).slice(0, slice.lines).forEach((y, index) => {
        // Up again: the paragraph goes on in the next column.
        if (y < above) column = Math.min(column + 1, placed.length - 1);
        above = y;
        const value = current.count + index + 1;
        if (value % numbers.every === 0) lines.push({ text: String(value), right: left + placed[column].x - gap, y });
      });
    }
    current = { count: current.count + slice.lines, numbered: true };
  }
  return { end: current, lines };
}
