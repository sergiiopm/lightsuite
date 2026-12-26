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

const UNITS: Record<string, number> = { pt: 1, in: 72, cm: 72 / 2.54, mm: 7.2 / 2.54, pc: 12, px: 0.75, "": 0.75 };

/** What the drawings of before Word 2010 say of their place, in points, and of the rest as it is. Null for anything else. */
export function readVml(xml: string): { get(name: string): string | undefined; points(name: string): number | null } | null {
  if (/<wp:(?:inline|anchor)\b/.test(xml)) return null;
  const tag = /<v:\w+\b[^>]*>/.exec(xml.replace(/<v:shapetype\b(?:[^>]*\/>|[\s\S]*?<\/v:shapetype>)/g, ""))?.[0];
  if (!tag) return null;
  const read = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
  const css = new Map(read("style").split(";").map((item): [string, string] => {
    const at = item.indexOf(":");
    return [item.slice(0, at).trim(), item.slice(at + 1).trim()];
  }));
  const length = (value: string | undefined): number | null => {
    const [, number, unit] = /^(-?[\d.]+)(pt|in|cm|mm|pc|px|)$/.exec(value?.trim() ?? "") ?? [];
    return number === undefined ? null : Number(number) * UNITS[unit];
  };
  if (tag.startsWith("<v:line")) {
    // It has two ends and no size.
    const [from, to] = ["from", "to"].map((name) => read(name).split(",").map((value) => length(value) ?? 0));
    for (const [axis, start, size] of [[0, "left", "width"], [1, "top", "height"]] as const) {
      const [a, b] = [from[axis] ?? 0, to[axis] ?? 0];
      css.set(start, `${Math.min(a, b)}pt`).set(size, `${Math.max(Math.abs(a - b), 0.75)}pt`);
    }
  }
  return { get: (name) => css.get(name), points: (name) => length(css.get(name)) };
}

/** Charts, diagrams, embedded objects and symbols. Objects keep their size and say what they are. */
export function rawInlineDom({ xml, label, text }: RawAttrs): DOMOutputSpec {
  const old = readVml(xml);
  const [oldWidth, oldHeight] = [old?.points("width") ?? 0, old?.points("height") ?? 0];
  // The text of a group is inside it, and not in the line.
  const isSized = /<wp:extent\b/.test(xml) || (oldWidth > 0 && oldHeight > 0);
  const code = isSized ? null : attribute(xml, "sym", "char");
  if (code && /^[0-9a-f]{1,6}$/i.test(code)) {
    const font = attribute(xml, "sym", "font");
    return ["span", { class: "dl-symbol", ...(font && { style: `font-family:${cssName(font)}` }) }, String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff))];
  }
  if (text && !isSized) return ["span", { class: "dl-raw-inline", title: label }, text];
  const width = Number(attribute(xml, "extent", "cx"));
  const height = Number(attribute(xml, "extent", "cy"));
  // In a line, Word also leaves the room that shadows and thick lines take.
  const effect = (side: string) => emuCss(/<wp:inline\b/.test(xml) ? Math.max(0, Number(attribute(xml, "effectExtent", side))) : 0);
  const margins = ["t", "r", "b", "l"].some((side) => parseFloat(effect(side)) > 0) ? `;margin:${effect("t")} ${effect("r")} 0 ${effect("l")};--dl-below:${effect("b")}` : "";
  const style = width > 0 && height > 0
    ? `width:${emuCss(width)};height:${emuCss(height)}${margins}`
    : oldWidth > 0 && oldHeight > 0 ? `width:${pt(oldWidth)};height:${pt(oldHeight)}` : "";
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
