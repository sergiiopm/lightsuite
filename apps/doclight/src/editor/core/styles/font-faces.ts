/** Fonts that Windows does not have: those Office keeps for itself, or the closest there is. */
import type { FontUse } from "./used-fonts";
import { declareFontRatio, fontRatio, knownFontRatio } from "./fonts";

/** Where a font of a document is. Neither installed nor with faces: this PC does not have it. */
export interface FontSource {
  name: string;
  installed: boolean;
  /** `line`: height of a line as a multiple of the size of the font. */
  faces: { url: string; bold: boolean; italic: boolean; line: number }[];
  /**
   * Fonts of Windows for a name that says more than its family, as "Arial Bold", which the browser does not find by
   * itself. `alone`: the only one, also for bold and italic text.
   */
  local?: { name: string; family: string; bold: boolean; italic: boolean; alone: boolean }[];
}

/** Width of the text against Segoe UI, which every Windows has: regular and bold. Measured on Spanish and English. */
const LIKE_SEGOE: Record<string, [number, number]> = {
  aptos: [0.971, 0.960], "aptos display": [0.905, 0.894], "aptos narrow": [0.893, 0.869],
};
const SEGOE = { ascent: 0.939, descent: 0.2817 };
const FACES = [["Segoe UI", "normal", "normal"], ["Segoe UI Bold", "bold", "normal"], ["Segoe UI Italic", "normal", "italic"], ["Segoe UI Bold Italic", "bold", "italic"]];

const declared = new Set<string>();
/** Those that come from a file of Office, or from Windows by another name. */
const given = new Set<string>();
let substitutes: HTMLStyleElement | null = null;

/**
 * Tells the page where the fonts are. It downloads nothing: the browser asks for each face when some text needs it.
 * One that is not on the PC keeps its line height if it is known, and Aptos also its width.
 */
export function declareFonts(sources: readonly FontSource[]): void {
  for (const { name, installed, faces, local = [] } of sources) {
    const key = name.toLowerCase();
    if (installed || declared.has(key)) continue;
    declared.add(key);
    if (faces.length) {
      given.add(key);
      declareFontRatio(name, (faces.find(({ bold, italic }) => !bold && !italic) ?? faces[0]).line);
      for (const { url, bold, italic } of faces) {
        document.fonts.add(new FontFace(name, `url("${url}")`, { weight: bold ? "bold" : "normal", style: italic ? "italic" : "normal" }));
      }
      continue;
    }
    if (local.length) {
      given.add(key);
      declareFontRatio(name, fontRatio(local[0].family));
      for (const font of local) {
        const source = `local("${font.name.replace(/["\\]/g, "")}")`;
        const weight = font.alone ? "1 1000" : font.bold ? "bold" : "normal";
        // An italic one is not slanted again.
        const styles = font.alone && font.italic ? ["normal", "italic"] : [font.italic ? "italic" : "normal"];
        for (const style of styles) document.fonts.add(new FontFace(name, source, { weight, style }));
      }
      continue;
    }
    const ratio = knownFontRatio(name);
    if (ratio) declareFontRatio(name, ratio);
    const like = LIKE_SEGOE[key];
    if (!like) continue;
    substitutes ??= document.head.appendChild(Object.assign(document.createElement("style"), { className: "dl-substitutes" }));
    const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
    substitutes.textContent += FACES.map(([local, weight, style]) => {
      const scale = like[weight === "bold" ? 1 : 0];
      return `@font-face{font-family:"${name}";src:local("${local}");font-weight:${weight};font-style:${style};size-adjust:${percent(scale)};` +
        `ascent-override:${percent(SEGOE.ascent / scale)};descent-override:${percent(SEGOE.descent / scale)};line-gap-override:0%}`;
    }).join("");
  }
}

/**
 * Resolves when the page can draw these fonts, with the names of those that the browser refuses, in lower case. They
 * are drawn with the next of their list, as one that is not on this PC.
 */
export async function loadFonts(uses: Iterable<FontUse>): Promise<Set<string>> {
  const refused = await Promise.all(Array.from(uses, ({ name, bold, italic }) =>
    document.fonts.load(`${italic ? "italic " : ""}${bold ? "bold " : ""}16px "${name.replace(/["\\]/g, "")}"`)
      .then(() => [], () => [name.toLowerCase()])));
  // Only those given to the page can be refused. Those of Windows are its own.
  return new Set(refused.flat().filter((name) => given.has(name)));
}
