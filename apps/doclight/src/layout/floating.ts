/** Objects out of the text flow: what the model describes and what it keeps as XML. */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { AnchorAttrs } from "./anchors";
import { PX_PER_EMU } from "./geometry";

export interface Floating {
  anchor: AnchorAttrs;
  /** Pixels. */
  width: number;
  height: number;
}

const sourceOf = (node: PmNode) =>
  (node.type.name === "rawInline" ? String(node.attrs.xml ?? "") : JSON.stringify(node.attrs.raw ?? "")).replace(/\\"/g, '"');

/** Reads something of a node once. */
function once<T>(read: (node: PmNode) => T): (node: PmNode) => T {
  const known = new WeakMap<PmNode, { value: T }>();
  return (node) => {
    let found = known.get(node);
    if (!found) known.set(node, (found = { value: read(node) }));
    return found.value;
  };
}

/** Outline that text follows when the wrapping is tight, as parts of the size of the object. */
export const wrapOutline = once((node): [x: number, y: number][] | null => {
  const polygon = /<wp:wrapPolygon\b[\s\S]*?<\/wp:wrapPolygon>/.exec(sourceOf(node))?.[0] ?? "";
  const points = [...polygon.matchAll(/<wp:(?:start|lineTo)\b[^>]*>/g)].map(([tag]): [number, number] => {
    const part = (name: string) => Number(new RegExp(`\\s${name}="(-?\\d+)"`).exec(tag)?.[1] ?? 0) / 21600;
    return [part("x"), part("y")];
  });
  return points.length > 2 ? points : null;
});

/** The sides of an object that text may go on. The model does not have it, so it is read from what came in the file. */
export const wrapSide = once((node): "both" | "left" | "right" | "largest" => {
  const raw = sourceOf(node);
  const side = /\swrapText="(left|right|largest)/.exec(raw)?.[1];
  return (side as "left" | "right" | "largest" | undefined) ?? "both";
});

const cache = new WeakMap<PmNode, Floating | null>();

export function floatingOf(node: PmNode): Floating | null {
  if (node.type.name === "rawInline") {
    let found = cache.get(node);
    if (found === undefined) cache.set(node, (found = parseFloating(String(node.attrs.xml ?? ""))));
    return found;
  }
  const anchor = node.attrs.anchor as AnchorAttrs | null | undefined;
  return anchor ? { anchor, width: Number(node.attrs.width) * PX_PER_EMU, height: Number(node.attrs.height) * PX_PER_EMU } : null;
}

export function parseFloating(xml: string): Floating | null {
  const drawing = /<wp:anchor\b[\s\S]*?<\/wp:anchor>/.exec(xml)?.[0];
  if (drawing) return parseDrawing(drawing);
  // The copy for old versions that comes with an inline drawing can say something else.
  return /<wp:inline\b/.test(xml) ? null : parseVml(xml);
}

const WRAPS: Record<string, AnchorAttrs["wrap"]> = {
  wrapSquare: "square", wrapTight: "tight", wrapThrough: "through", wrapTopAndBottom: "topAndBottom",
};

function parseDrawing(xml: string): Floating | null {
  const tag = /^<wp:anchor\b[^>]*>/.exec(xml)![0];
  const number = (from: string, name: string) => Number.parseInt(new RegExp(`\\s${name}="(-?\\d+)"`).exec(from)?.[1] ?? "", 10) || 0;
  const extent = /<wp:extent\b[^>]*>/.exec(xml)?.[0] ?? "";
  const width = number(extent, "cx");
  const height = number(extent, "cy");
  if (!width || !height) return null;
  const axis = (name: "H" | "V") => {
    const [, from, inner] = new RegExp(`<wp:position${name}\\b[^>]*relativeFrom="(\\w+)"[^>]*>([\\s\\S]*?)</wp:position${name}>`).exec(xml) ?? [];
    return {
      from, align: /<wp:align>\s*(\w+)/.exec(inner ?? "")?.[1],
      offset: Number.parseInt(/<wp:posOffset>\s*(-?\d+)/.exec(inner ?? "")?.[1] ?? "0", 10),
    };
  };
  const h = axis("H");
  const v = axis("V");
  const wrap = /<wp:(wrap(?:Square|Tight|Through|TopAndBottom))\b/.exec(xml)?.[1];
  return {
    width: width * PX_PER_EMU, height: height * PX_PER_EMU,
    anchor: {
      wrap: wrap ? WRAPS[wrap] : "none", hRel: h.from, vRel: v.from,
      ...(h.align ? { hAlign: h.align } : { hOffset: h.offset }), ...(v.align ? { vAlign: v.align } : { vOffset: v.offset }),
      behind: /\sbehindDoc="(?:1|true)"/.test(tag),
      dist: { t: number(tag, "distT"), r: number(tag, "distR"), b: number(tag, "distB"), l: number(tag, "distL") },
    },
  };
}

const EMU: Record<string, number> = { pt: 12700, in: 914400, cm: 360000, mm: 36000, pc: 152400, px: 9525, "": 9525 };
const VML_REL: Record<string, string> = {
  margin: "margin", page: "page", text: "", char: "character", line: "line",
  "left-margin-area": "leftMargin", "right-margin-area": "rightMargin", "top-margin-area": "topMargin", "bottom-margin-area": "bottomMargin",
  "inner-margin-area": "insideMargin", "outer-margin-area": "outsideMargin",
};

/** The drawings of Word 2003, still used for watermarks. */
function parseVml(xml: string): Floating | null {
  const text = /<v:(?!shapetype)\w+\b[^>]*\sstyle="([^"]*position:absolute[^"]*)"/.exec(xml)?.[1];
  if (!text) return null;
  const css = new Map(text.split(";").map((item): [string, string] => {
    const at = item.indexOf(":");
    return [item.slice(0, at).trim(), item.slice(at + 1).trim()];
  }));
  const emu = (name: string, fallback = 0) => {
    const [, value, unit] = /^(-?[\d.]+)(pt|in|cm|mm|pc|px|)$/.exec(css.get(name) ?? "") ?? [];
    return value === undefined ? fallback : Number(value) * EMU[unit];
  };
  const width = emu("width");
  const height = emu("height");
  if (!width || !height) return null;
  const align = (axis: string) => {
    const value = css.get(`mso-position-${axis}`);
    return value && value !== "absolute" ? value : undefined;
  };
  const kind = /<w10:wrap\b[^>]*\stype="(\w+)"/.exec(xml)?.[1];
  const hAlign = align("horizontal");
  const vAlign = align("vertical");
  return {
    width: width * PX_PER_EMU, height: height * PX_PER_EMU,
    anchor: {
      wrap: kind && kind !== "none" ? (kind as AnchorAttrs["wrap"]) : "none",
      hRel: VML_REL[css.get("mso-position-horizontal-relative") ?? "text"] || "column",
      vRel: VML_REL[css.get("mso-position-vertical-relative") ?? "text"] || "paragraph",
      ...(hAlign ? { hAlign } : { hOffset: emu("margin-left") + emu("left") }),
      ...(vAlign ? { vAlign } : { vOffset: emu("margin-top") + emu("top") }),
      behind: Number(css.get("z-index") ?? 0) < 0,
      dist: {
        t: emu("mso-wrap-distance-top"), b: emu("mso-wrap-distance-bottom"),
        l: emu("mso-wrap-distance-left", 114300), r: emu("mso-wrap-distance-right", 114300),
      },
    },
  };
}

/** Whether `watermark` draws it. */
export const isWatermarkDrawn = (xml: string): boolean => /<v:textpath\b[^>]*\sstring="[^"]/.test(xml) && Boolean(parseFloating(xml));

/** The text of a watermark, stretched to its box as Word does. Null for any other object. */
export function watermark(xml: string): SVGSVGElement | null {
  const read = (tag: string | undefined, name: string) => {
    const value = tag && new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
    return value ? new DOMParser().parseFromString(value, "text/html").documentElement.textContent ?? "" : "";
  };
  const path = [...xml.matchAll(/<v:textpath\b[^>]*>/g)].map(([tag]) => tag).find((tag) => /\sstring=/.test(tag));
  const text = read(path, "string");
  const place = parseFloating(xml);
  if (!text || !place) return null;
  const shape = /<v:shape\b[^>]*>/.exec(xml)?.[0];
  const family = /font-family:\s*"?([^";]+)/.exec(read(path, "style"))?.[1] ?? "Calibri";
  const color = read(shape, "fillcolor").split(" ")[0] || "silver";
  const opacity = read(/<v:fill\b[^>]*>/.exec(xml)?.[0], "opacity");
  // Fractions can be written in 1/65536.
  const alpha = opacity.endsWith("f") ? Number.parseFloat(opacity) / 65536 : Number.parseFloat(opacity);
  const rotation = Number.parseFloat(/rotation:(-?[\d.]+)/.exec(read(shape, "style"))?.[1] ?? "0");
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return null;
  const font = `"${family.replace(/["\\]/g, "")}"`;
  pen.font = `100px ${font}`;
  const size = pen.measureText(text);
  const left = size.actualBoundingBoxLeft;
  const wide = left + size.actualBoundingBoxRight || 1;
  const high = size.actualBoundingBoxAscent + size.actualBoundingBoxDescent || 1;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${wide} ${high}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.style.cssText = `display:block;width:100%;height:100%;overflow:visible;transform:rotate(${rotation || 0}deg)`;
  const element = document.createElementNS("http://www.w3.org/2000/svg", "text");
  element.setAttribute("x", String(left));
  element.setAttribute("y", String(size.actualBoundingBoxAscent));
  element.style.cssText = `font:100px ${font};white-space:pre`;
  element.style.fill = color;
  if (alpha > 0) element.style.fillOpacity = String(alpha);
  element.textContent = text;
  svg.append(element);
  return svg;
}
