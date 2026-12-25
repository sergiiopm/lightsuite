/** What the bar shows of the formatting at the selection. */
import type { Editor } from "@tiptap/core";
import { getFormatting, getParts, getResolver } from "@/editor/core";
import { defaultRun } from "@/editor/core/styles/resolve";
import { useActive } from "@/app/session";
import { styleName } from "@/app/style-names";
import { getLanguage } from "@/app/i18n";
import type { Style } from "@/model/document";

export interface Format {
  style: string | null;
  styleLabel: string | null;
  font: string | null;
  /** Points. Null when there are several. */
  size: number | null;
  color: string | null;
  highlight: string | null;
  align: "left" | "center" | "right" | "justify" | null;
  line: number | null;
  before: number;
  after: number;
}
const EMPTY: Format = { style: null, styleLabel: null, font: null, size: null, color: null, highlight: null, align: "left", line: null, before: 0, after: 0 };

function read(editor: Editor): Format {
  const { run, mixedRun, paragraph, mixedParagraph, paragraphStyle } = getFormatting(editor.state);
  const { styles } = getParts(editor.state).styles;
  const style = paragraphStyle ? styles[paragraphStyle] : undefined;
  const { line } = paragraph;
  return {
    style: paragraphStyle, styleLabel: style ? styleName(style) : null,
    font: mixedRun.has("font") ? null : run.font ?? null,
    size: mixedRun.has("size") || !run.size ? null : run.size / 2,
    color: mixedRun.has("color") ? null : run.color ?? "auto",
    highlight: mixedRun.has("highlight") || mixedRun.has("shading") ? null : run.highlight && run.highlight !== "none" ? run.highlight : run.shading ?? null,
    align: mixedParagraph.has("align") ? null : paragraph.align ?? "left",
    line: mixedParagraph.has("line") || (line && line.rule !== "auto") ? null : (line?.value ?? 240) / 240,
    before: paragraph.spaceBefore ?? 0, after: paragraph.spaceAfter ?? 0,
  };
}
export const useFormat = (): Format => useActive((_document, editor) => ({ ...read(editor), language: getLanguage() }), EMPTY);

/** The styles worth offering, those of the text first and headings in order. */
export function gallery(editor: Editor): Style[] {
  const { styles, defaultParagraphStyle } = getParts(editor.state).styles;
  const current = getFormatting(editor.state).paragraphStyle;
  const rank = ({ id, name }: Style) => {
    if (id === defaultParagraphStyle) return 0;
    const heading = /^heading (\d)$/i.exec(name);
    if (/^title$/i.test(name)) return 1;
    if (/^subtitle$/i.test(name)) return 2;
    return heading ? 2 + Number(heading[1]) : 20;
  };
  return Object.values(styles)
    .filter((style) => style.type === "paragraph" && !style.hidden && (style.quick || style.id === current || style.id === defaultParagraphStyle))
    .sort((a, b) => rank(a) - rank(b) || styleName(a).localeCompare(styleName(b), getLanguage()));
}

/** How a style looks, kept small enough for a list. */
export function preview(editor: Editor, style: Style): { fontFamily?: string; fontSize: number; fontWeight: number; fontStyle: string } {
  const parts = getParts(editor.state);
  const run = { ...defaultRun(parts.styles), ...getResolver(parts).style(style.id).run };
  return {
    fontFamily: run.font ? `"${run.font}", var(--ui)` : undefined, fontSize: Math.min(21, Math.max(13, Math.round((run.size ?? 22) * 0.62))),
    fontWeight: run.bold ? 700 : 400, fontStyle: run.italic ? "italic" : "normal",
  };
}

/** Fonts the document names, the most used first. */
export function documentFonts(editor: Editor): string[] {
  const parts = getParts(editor.state);
  const count = new Map<string, number>();
  const add = (font: string | undefined, times = 1) => { if (font) count.set(font, (count.get(font) ?? 0) + times); };
  add(defaultRun(parts.styles).font, 5);
  let left = 4000;
  editor.state.doc.descendants((node) => {
    if (left <= 0) return false;
    if (node.isText) {
      left -= 1;
      for (const mark of node.marks) if (mark.type.name === "font") add(Object.values(mark.attrs)[0] as string);
    }
    return true;
  });
  for (const style of Object.values(parts.styles.styles)) if (style.quick) add(style.run?.font);
  return [...count].sort((a, b) => b[1] - a[1]).map(([font]) => font).slice(0, 6);
}

/** Colors already in the text, as RRGGBB. */
export function documentColors(editor: Editor, names: readonly string[]): string[] {
  const found = new Map<string, number>();
  let left = 4000;
  editor.state.doc.descendants((node) => {
    if (left <= 0) return false;
    if (node.isText) {
      left -= 1;
      for (const mark of node.marks) {
        if (!names.includes(mark.type.name)) continue;
        const color = Object.values(mark.attrs)[0] as string;
        if (/^[\dA-F]{6}$/i.test(color)) found.set(color.toUpperCase(), (found.get(color.toUpperCase()) ?? 0) + 1);
      }
    }
    return true;
  });
  return [...found].sort((a, b) => b[1] - a[1]).map(([color]) => color).slice(0, 8);
}
