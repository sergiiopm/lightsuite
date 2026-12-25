/** How the few preserved pieces of XML with a visible effect are drawn. The XML itself is never changed. */
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { borderCss } from "../styles/declarations";
import { emuCss, pt } from "../units";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** An attribute of the first element with this name. */
export function attribute(xml: string, element: string, name: string): string | null {
  const tag = xml.match(new RegExp(`<(?:\\w+:)?${element}\\b[^>]*>`))?.[0];
  const value = tag?.match(new RegExp(`\\s(?:\\w+:)?${name}=(?:"([^"]*)"|'([^']*)')`));
  return value ? (value[1] ?? value[2]).replace(/&(\w+);/g, (all, entity: string) => ENTITIES[entity] ?? all) : null;
}

const cssName = (font: string) => `"${font.replace(/["\\;{}<>]/g, "")}"`;

export interface RawAttrs { xml: string; label: string; text: string }

/** Charts, diagrams, embedded objects and symbols. Objects keep their size and say what they are. */
export function rawInlineDom({ xml, label, text }: RawAttrs): DOMOutputSpec {
  // The text of a group is inside it, and not in the line.
  const isSized = /<wp:extent\b/.test(xml);
  const code = isSized ? null : attribute(xml, "sym", "char");
  if (code && /^[0-9a-f]{1,6}$/i.test(code)) {
    const font = attribute(xml, "sym", "font");
    return ["span", { class: "dl-symbol", ...(font && { style: `font-family:${cssName(font)}` }) }, String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff))];
  }
  if (text && !isSized) return ["span", { class: "dl-raw-inline", title: label }, text];
  const width = Number(attribute(xml, "extent", "cx"));
  const height = Number(attribute(xml, "extent", "cy"));
  const shape = attribute(xml, "shape", "style") ?? "";
  const points = (side: string) => Number(shape.match(new RegExp(`(?:^|;)\\s*${side}:([\\d.]+)pt`))?.[1]);
  // In a line, Word also leaves the room that shadows and thick lines take.
  const effect = (side: string) => emuCss(/<wp:inline\b/.test(xml) ? Math.max(0, Number(attribute(xml, "effectExtent", side))) : 0);
  const margins = ["t", "r", "b", "l"].some((side) => parseFloat(effect(side)) > 0) ? `;margin:${effect("t")} ${effect("r")} 0 ${effect("l")};--dl-below:${effect("b")}` : "";
  const style = width > 0 && height > 0
    ? `width:${emuCss(width)};height:${emuCss(height)}${margins}`
    : points("width") > 0 && points("height") > 0 ? `width:${pt(points("width"))};height:${pt(points("height"))}` : "";
  return style
    ? ["span", { class: "dl-raw-inline dl-raw-object", title: label, "data-label": label, style }]
    : ["span", { class: "dl-raw-inline", title: label }];
}

/** Whether it is drawn as a box with the size of the object. */
export const isObjectBox = (attrs: RawAttrs): boolean => (rawInlineDom(attrs) as [string, { class: string }])[1].class.includes("dl-raw-object");

/** Raised or lowered text and character borders. */
export function rawRunCss(xml: string): string {
  let css = "";
  const raised = Number(attribute(xml, "position", "val"));
  if (raised) css += `position:relative;top:${pt(-raised / 2)};`;
  const style = attribute(xml, "bdr", "val");
  if (style && style !== "none" && style !== "nil") {
    const color = attribute(xml, "bdr", "color") ?? "auto";
    css += `border:${borderCss({
      style: "single", size: Number(attribute(xml, "bdr", "sz")) || 4, space: 0, color: /^[0-9a-f]{6}$/i.test(color) ? color : "auto",
    })};`;
  }
  return css;
}

/** Vertical text in table cells. */
export function rawCellCss(xml: string): string {
  const direction = attribute(xml, "textDirection", "val");
  if (direction === "btLr") return "writing-mode:sideways-lr;";
  return direction === "tbRl" || direction === "tbRlV" ? "writing-mode:vertical-rl;" : "";
}

/** Drop caps. */
export const rawParagraphClass = (xml: string): string => {
  const kind = attribute(xml, "framePr", "dropCap");
  return kind === "drop" || kind === "margin" ? `dl-dropcap${kind === "margin" ? " dl-dropcap-margin" : ""}` : "";
};
