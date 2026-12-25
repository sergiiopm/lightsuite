/**
 * Frames (`w:framePr`): drop caps and paragraphs placed like an object. The contract keeps
 * the element as the file has it, inside `rawPPr`.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { AnchorAttrs } from "./anchors";

const EMU_PER_TWIP = 635;

export interface Frame {
  /** The same in every paragraph of a frame. */
  key: string;
  /** Lines of the next paragraph a drop cap takes. 0: it is not one. */
  dropLines: number;
  /** Twips. Null: as wide as its text. */
  width: number | null;
  height: number | null;
  anchor: AnchorAttrs;
}

const cache = new WeakMap<PmNode, Frame | null>();

export function frameOf(node: PmNode): Frame | null {
  let frame = cache.get(node);
  if (frame === undefined) {
    const raw = node.isTextblock ? (node.attrs.rawPPr as string | null | undefined) : null;
    const element = raw ? /<w:framePr\b[^>]*>/.exec(raw)?.[0] : undefined;
    frame = element ? parseFrame(element) : null;
    cache.set(node, frame);
  }
  return frame;
}

const RELATIVE_H: Record<string, string> = { page: "page", margin: "margin", text: "column" };
const RELATIVE_V: Record<string, string> = { page: "page", margin: "margin", text: "paragraph" };

export function parseFrame(element: string): Frame {
  const text = (name: string) => new RegExp(`\\sw:${name}="([^"]*)"`).exec(element)?.[1];
  const twips = (name: string) => Number.parseInt(text(name) ?? "", 10) || 0;
  const dropCap = text("dropCap");
  const drop = dropCap === "drop" || dropCap === "margin";
  const side = twips("hSpace") * EMU_PER_TWIP;
  const above = twips("vSpace") * EMU_PER_TWIP;
  const alignV = text("yAlign");
  const wrap = text("wrap");
  return {
    key: element,
    dropLines: drop ? Math.max(1, twips("lines") || 3) : 0,
    width: twips("w") || null,
    height: text("hRule") === "auto" ? null : twips("h") || null,
    anchor: {
      // A letter in the margin leaves the text alone.
      wrap: dropCap === "margin" ? "none" : wrap === "none" || wrap === "notBeside" ? "topAndBottom" : "square",
      hRel: drop ? "column" : RELATIVE_H[text("hAnchor") ?? "page"], vRel: drop ? "paragraph" : RELATIVE_V[text("vAnchor") ?? "page"],
      ...(text("xAlign") && !drop ? { hAlign: text("xAlign") } : { hOffset: drop ? 0 : twips("x") * EMU_PER_TWIP }),
      ...(alignV && alignV !== "inline" && !drop ? { vAlign: alignV } : { vOffset: drop ? 0 : twips("y") * EMU_PER_TWIP }),
      dist: drop ? { t: 0, b: 0, l: 0, r: side } : { t: above, b: above, l: side, r: side },
    },
  };
}

/** Top of a block in the flow, client coordinates: frames are drawn away from where they are. */
export function flowTop(element: HTMLElement, scale: number): number {
  const { top } = element.getBoundingClientRect();
  return element.classList.contains("dl-frame") ? top - (Number.parseFloat(element.style.getPropertyValue("--dl-ay")) || 0) * scale : top;
}
export const flowBottom = (element: HTMLElement, scale: number): number =>
  flowTop(element, scale) + element.getBoundingClientRect().height;

/** Client height of the baseline of the first letter in an element, or null without text. */
export function firstBaseline(element: HTMLElement): { y: number; right: number; left: number } | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.length) continue;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 1);
    const rect = range.getBoundingClientRect();
    if (!rect.height) continue;
    const ascent = ascentOf(node.parentElement!);
    range.selectNodeContents(element);
    const { left, right } = range.getBoundingClientRect();
    return { y: rect.top + rect.height * ascent, left, right };
  }
  return null;
}

/** Part of the height of the letters of an element that is above the baseline. */
function ascentOf(element: Element): number {
  const style = getComputedStyle(element);
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return 0.8;
  pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = pen.measureText("x");
  return ascent / (ascent + descent);
}

/** Client heights of the baselines of the lines of a paragraph, in reading order. */
export function textBaselines(element: HTMLElement): number[] {
  const lines: { top: number; bottom: number; height: number; y: number }[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ALL, (node) =>
    node instanceof Element && node.classList.contains("dl-anchored") ? NodeFilter.FILTER_REJECT
      : node.firstChild ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    range.selectNode(node);
    let ascent: number | null = null;
    for (const rect of range.getClientRects()) {
      if (rect.height < 0.5) continue;
      // What is not text sits on the baseline.
      ascent ??= node instanceof Text || node instanceof HTMLBRElement ? ascentOf(node.parentElement!) : 1;
      const y = rect.top + rect.height * ascent;
      const middle = (rect.top + rect.bottom) / 2;
      const line = lines.at(-1);
      if (!line || middle > line.bottom || rect.bottom < line.top) {
        lines.push({ top: rect.top, bottom: rect.bottom, height: rect.height, y });
        continue;
      }
      line.top = Math.min(line.top, rect.top);
      line.bottom = Math.max(line.bottom, rect.bottom);
      // The tallest letters are the ones that are not raised.
      if (rect.height > line.height) Object.assign(line, { height: rect.height, y });
    }
  }
  return lines.map(({ y }) => y);
}
let pen: CanvasRenderingContext2D | null | undefined;
