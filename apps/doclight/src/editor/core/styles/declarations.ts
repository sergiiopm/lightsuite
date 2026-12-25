/** Contract properties to CSS declarations. Shared by the generated stylesheet and inline direct formatting. */
import type { Border, CellMargins, ParagraphProps, RunProps, TableBorders } from "@/model/document";
import { colorCss, inkCss, paperCss } from "./colors";
import { fontFamilyCss, fontRatioCss } from "./fonts";
import { pt, twipsCss } from "../units";

const HIGHLIGHTS: Record<string, string> = {
  black: "#000000", blue: "#0000ff", cyan: "#00ffff", green: "#00ff00", magenta: "#ff00ff", red: "#ff0000",
  yellow: "#ffff00", white: "#ffffff", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000",
  darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0",
  none: "transparent",
};

export const highlightCss = (value: string): string => HIGHLIGHTS[value] ?? colorCss(value, "transparent");
const highlightPaper = (value: string): string =>
  (value === "none" ? "transparent" : paperCss((HIGHLIGHTS[value] ?? value).replace("#", ""), "transparent"));

const UNDERLINES: Record<string, string> = {
  single: "solid", words: "solid", double: "double", thick: "solid", dotted: "dotted", dottedHeavy: "dotted",
  dash: "dashed", dashedHeavy: "dashed", dashLong: "dashed", dashLongHeavy: "dashed", dotDash: "dashed",
  dashDotHeavy: "dashed", dotDotDash: "dotted", dashDotDotHeavy: "dotted", wave: "wavy", wavyHeavy: "wavy",
  wavyDouble: "wavy",
};
const HEAVY = /heavy|thick/i;

/** `text-decoration` for the combined underline and strike state. Never emits a cancelling rule. */
export function decorationCss(run: RunProps): string {
  const underline = run.underline && run.underline.style !== "none" ? run.underline : undefined;
  const strike = run.strike || run.doubleStrike;
  if (!underline && !strike) return "";
  const lines = [underline && "underline", strike && "line-through"].filter(Boolean).join(" ");
  let css = `text-decoration-line:${lines};`;
  const style = underline ? (UNDERLINES[underline.style] ?? "solid") : run.doubleStrike ? "double" : "solid";
  if (style !== "solid") css += `text-decoration-style:${style};`;
  if (underline && HEAVY.test(underline.style)) css += "text-decoration-thickness:2px;";
  if (underline?.color && underline.color !== "auto") css += `text-decoration-color:${inkCss(underline.color, "currentColor")};`;
  return css;
}

export function runCss(run: RunProps, options: { decoration?: boolean } = {}): string {
  let css = "";
  if (run.font) css += `font-family:${fontFamilyCss(run.font)};--dl-fr:${fontRatioCss(run.font)};`;
  if (run.size) css += `font-size:${pt(run.size / 2)};`;
  if (run.bold !== undefined) css += `font-weight:${run.bold ? "bold" : "normal"};`;
  if (run.italic !== undefined) css += `font-style:${run.italic ? "italic" : "normal"};`;
  if (run.color) css += `color:${inkCss(run.color, "var(--dl-auto-color,#000)")};`;
  if (run.highlight && run.highlight !== "none") css += `background-color:${highlightPaper(run.highlight)};`;
  else if (run.shading) css += `background-color:${paperCss(run.shading, "transparent")};`;
  else if (run.highlight === "none") css += "background-color:transparent;";
  if (run.caps !== undefined) css += `text-transform:${run.caps ? "uppercase" : "none"};`;
  if (run.smallCaps !== undefined) css += `font-variant-caps:${run.smallCaps ? "small-caps" : "normal"};`;
  if (run.letterSpacing !== undefined) css += `letter-spacing:${twipsCss(run.letterSpacing)};`;
  if (run.vertAlign === "superscript") css += "vertical-align:super;font-size:.65em;line-height:0;";
  if (run.vertAlign === "subscript") css += "vertical-align:sub;font-size:.65em;line-height:0;";
  if (options.decoration !== false) css += decorationCss(run);
  return css;
}

const BORDER_STYLES: Record<string, string> = {
  dotted: "dotted", dashed: "dashed", dashSmallGap: "dashed", dotDash: "dashed", dotDotDash: "dotted",
  double: "double", triple: "double", thinThickSmallGap: "double", thickThinSmallGap: "double",
  inset: "inset", outset: "outset", threeDEmboss: "ridge", threeDEngrave: "groove",
};

export function borderCss(border: Border): string {
  if (border.style === "nil" || border.style === "none") return "none";
  const style = BORDER_STYLES[border.style] ?? "solid";
  // Eighths of a point; a double border is drawn as three lines of that width.
  const width = (border.size / 8) * (style === "double" ? 3 : 1);
  return `${pt(Math.max(width, 0.25))} ${style} ${inkCss(border.color, "var(--dl-auto-color,#000)")}`;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

/**
 * Spacing, indents and line height go through custom properties so a table style can
 * sit between the document defaults and the paragraph style, as in Word.
 */
export function paragraphCss(props: ParagraphProps): string {
  let css = "";
  if (props.align) css += `text-align:${props.align};`;
  if (props.indentLeft !== undefined) css += `--dl-il:${twipsCss(props.indentLeft)};`;
  if (props.indentRight !== undefined) css += `--dl-ir:${twipsCss(props.indentRight)};`;
  if (props.firstLine !== undefined) css += `--dl-fi:${twipsCss(props.firstLine)};`;
  if (props.spaceBefore !== undefined) css += `--dl-sb:${twipsCss(props.spaceBefore)};`;
  if (props.spaceAfter !== undefined) css += `--dl-sa:${twipsCss(props.spaceAfter)};`;
  if (props.line) {
    const { value, rule } = props.line;
    if (rule === "auto") css += `--dl-lm:${Math.round((value / 240) * 10000) / 10000};--dl-lf:0pt;`;
    else css += `--dl-lm:${rule === "exact" ? 0 : 1};--dl-lf:${twipsCss(value)};`;
  }
  if (props.shading) css += `background-color:${paperCss(props.shading, "transparent")};`;
  for (const side of SIDES) {
    const border = props.borders?.[side];
    if (!border) continue;
    css += `border-${side}:${borderCss(border)};`;
    if (border.style !== "none" && border.style !== "nil") css += `--dl-p${side[0]}:${pt(border.space ?? 0)};`;
  }
  return css;
}

export function cellMarginsCss(margins: CellMargins): string {
  return `--dl-ct:${twipsCss(margins.top)};--dl-cr:${twipsCss(margins.right)};--dl-cb:${twipsCss(margins.bottom)};--dl-cl:${twipsCss(margins.left)};`;
}

const TABLE_SIDES = { top: "t", bottom: "b", left: "l", right: "r", insideH: "h", insideV: "v" } as const;

/** Table level borders become variables; cells pick one by their place in the table. */
export function tableBordersCss(borders: TableBorders): string {
  let css = "";
  for (const [side, short] of Object.entries(TABLE_SIDES)) {
    const border = borders[side as keyof TableBorders];
    if (border) css += `--dl-b${short}:${borderCss(border)};`;
  }
  return css;
}

export function cellBordersCss(borders: TableBorders): string {
  let css = "";
  for (const side of SIDES) {
    const border = borders[side];
    if (border) css += `border-${side}:${borderCss(border)};`;
  }
  return css;
}
