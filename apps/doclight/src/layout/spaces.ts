/**
 * Word squeezes the spaces of a line when that lets one more word in: a little in any
 * text, clearly more in justified text. CSS has no such rule, but a slightly narrower
 * space makes the browser break lines at the same words. The amounts come from comparing
 * every line of tests/docx-corpus with Word. Kept as style rules, not decorations, so
 * they cost nothing while typing.
 */
import { DEFAULT_PARAGRAPH_CLASS, paragraphStyleClass } from "@/editor/core/styles/classes";
import type { DocumentParts, Style } from "@/model/document";

const NORMAL = "-.011em";
const JUSTIFIED = "-.06em";

function isJustified(parts: DocumentParts, style: Style | undefined): boolean {
  const { styles, defaults } = parts.styles;
  const seen = new Set<Style>();
  for (let at = style; at && !seen.has(at); at = at.basedOn ? styles[at.basedOn] : undefined) {
    if (at.paragraph?.align) return at.paragraph.align === "justify";
    seen.add(at);
  }
  return defaults.paragraph.align === "justify";
}

/** `scope` is the class that tells this document from others open in the page. */
export function spaceCss(parts: DocumentParts, scope: string): string {
  const { styles, defaultParagraphStyle } = parts.styles;
  const rule = (selector: string, justified: boolean) =>
    `.${scope} p${selector}{--dl-ws:${justified ? JUSTIFIED : NORMAL}}\n`;
  let css = `.${scope} p,.${scope} p span,.${scope} p a{word-spacing:var(--dl-ws)}\n`;
  css += rule("", isJustified(parts, styles[defaultParagraphStyle]));
  css += rule(`.${DEFAULT_PARAGRAPH_CLASS}`, isJustified(parts, styles[defaultParagraphStyle]));
  for (const style of Object.values(styles)) {
    if (style.type === "paragraph") css += rule(`.${paragraphStyleClass(style.id)}`, isJustified(parts, style));
  }
  for (const align of ["left", "center", "right", "justify"]) {
    css += rule(`[style*="text-align:${align}"]`, align === "justify") + rule(`[style*="text-align: ${align}"]`, align === "justify");
  }
  return css;
}
