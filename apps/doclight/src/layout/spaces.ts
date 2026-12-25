/**
 * Where Word breaks lines, as style rules that cost nothing while typing. Fitted on 6,000
 * lines printed by Word in Calibri, Arial and Times New Roman:
 *
 * - Pairs of letters are kerned and joined, in every document made since 2023 (`w:kern`
 *   and `w14:ligatures`).
 * - Spaces keep their width, except in justified text, where they give up to a quarter
 *   when that lets one more word in. CSS has no such rule, but narrower spaces break the
 *   lines at the same words, and justifying widens them again. Documents in a compatibility
 *   mode before 15 do not have it.
 */
import { DEFAULT_PARAGRAPH_CLASS, paragraphStyleClass, tableStyleClass } from "@/editor/core/styles/classes";
import { defaultRun } from "@/editor/core/styles/resolve";
import type { Border, DocumentParts, ParagraphProps, RunProps, Style } from "@/model/document";

const SQUEEZE = 0.25;
/** Word leaves up to a fifth of a point of a line empty. Shared among its spaces, in ems; measured. */
const slackOf = (font: string | undefined) => (!font || font === "Calibri" ? 0.0013 : 0.0005);
/** Of Calibri. */
const SPACE = 0.226;

/** `scope` is the class that tells this document from others open in the page; `spaceWidth`, the space of a font in ems. */
export function spaceCss(parts: DocumentParts, scope: string, spaceWidth: (font: string) => number = () => SPACE): string {
  const { styles, defaults, defaultParagraphStyle } = parts.styles;
  const squeezes = !(parts.settings.compatibilityMode < 15);
  const find = <T>(style: Style | undefined, read: (props: { run?: RunProps; paragraph?: ParagraphProps }) => T | undefined): T | undefined => {
    const seen = new Set<Style>();
    for (let at = style; at && !seen.has(at); at = at.basedOn ? styles[at.basedOn] : undefined) {
      const value = read(at);
      if (value !== undefined) return value;
      seen.add(at);
    }
    return read({ ...defaults, run: defaultRun(parts.styles) });
  };
  const rule = (selector: string, style: Style | undefined) => {
    const font = find(style, ({ run }) => run?.font);
    const slack = slackOf(font);
    const squeeze = squeezes ? Math.round((slack - (font ? spaceWidth(font) : SPACE) * SQUEEZE) * 10000) / 10000 : slack;
    const kern = find(style, ({ run }) => run?.kern);
    const kerned = kern === undefined || (kern > 0 && (find(style, ({ run }) => run?.size) ?? 20) >= kern);
    const joined = find(style, ({ run }) => run?.ligatures) !== false;
    const justified = find(style, ({ paragraph }) => paragraph?.align) === "justify";
    return `.${scope} p${selector}{--dl-sq:${squeeze}em;--dl-sl:${slack}em;--dl-ws:var(${justified ? "--dl-sq" : "--dl-sl"});font-kerning:${kerned ? "normal" : "none"};font-variant-ligatures:${joined ? "common-ligatures" : "none"}}\n`;
  };
  // Tiptap turns ligatures off with the setting that wins over `font-variant-ligatures`.
  let css = `.${scope} p{font-feature-settings:normal}\n.${scope} p,.${scope} p span,.${scope} p a{word-spacing:var(--dl-ws)}\n`;
  css += rule("", styles[defaultParagraphStyle]);
  css += rule(`.${DEFAULT_PARAGRAPH_CLASS}`, styles[defaultParagraphStyle]);
  for (const style of Object.values(styles)) {
    if (style.type === "paragraph") css += rule(`.${paragraphStyleClass(style.id)}`, style);
  }
  for (const align of ["left", "center", "right", "justify"]) {
    const value = `{--dl-ws:var(${align === "justify" ? "--dl-sq" : "--dl-sl"})}\n`;
    css += `.${scope} p[style*="text-align:${align}"]${value}.${scope} p[style*="text-align: ${align}"]${value}`;
  }
  return css;
}

const widths = new Map<string, number>();
let pen: CanvasRenderingContext2D | null | undefined;

/** Fonts have arrived or changed. */
export const clearSpaces = (): void => widths.clear();

export function measureSpace(font: string): number {
  let width = widths.get(font);
  if (width === undefined) {
    pen ??= document.createElement("canvas").getContext("2d");
    if (!pen) return SPACE;
    pen.font = `1000px "${font.replace(/["\\]/g, "")}", Calibri, sans-serif`;
    widths.set(font, (width = pen.measureText(" ").width / 1000));
  }
  return width;
}

const PX_PER_EIGHTH = 1 / 6;
const SIZES = [2, 4, 6, 8, 12, 18, 24, 36, 48];

/**
 * The browser draws borders in whole pixels of the screen, and every row grows with them:
 * half a point becomes three quarters. The cells give that back, so tables are as tall as
 * in Word at any resolution.
 */
export function tableCss(parts: DocumentParts, scope: string, ratio: number): string {
  const { styles } = parts.styles;
  const snap = (size: number) => {
    const width = Math.max(size, 2) * PX_PER_EIGHTH;
    return `{--dl-snap:${Math.round((Math.max(1, Math.floor(width * ratio + 0.001)) / ratio - width) * 10000) / 10000}px}\n`;
  };
  let css = "";
  for (const style of Object.values(styles)) {
    if (style.type !== "table") continue;
    const seen = new Set<Style>();
    let border: Border | undefined;
    for (let at: Style | undefined = style; at && !border && !seen.has(at); at = at.basedOn ? styles[at.basedOn] : undefined) {
      border = at.table?.borders?.insideH ?? at.table?.borders?.top;
      seen.add(at);
    }
    if (border && !/^(?:none|nil|double)$/.test(border.style)) css += `.${scope} .${tableStyleClass(style.id)}${snap(border.size)}`;
  }
  css += `.${scope} .tb-direct[style*="--dl-bh"]{--dl-snap:0px}\n`;
  for (const size of SIZES) {
    const width = `${Number((size / 8).toFixed(4))}pt`;
    css += `.${scope} .tb-direct:is([style*="--dl-bh:${width}"],[style*="--dl-bh: ${width}"])${snap(size)}`;
  }
  return css;
}
