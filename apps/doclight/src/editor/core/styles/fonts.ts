/**
 * Natural line height of a font as a multiple of its size. Word's "auto" spacing is
 * relative to it, while a unitless CSS line-height is relative to the font size.
 */
const KNOWN: Record<string, number> = {
  aptos: 1.2207, "aptos display": 1.2207, "aptos narrow": 1.2207, arial: 1.1499, "arial black": 1.4102, "arial narrow": 1.1475,
  "book antiqua": 1.2378, bahnschrift: 1.2002, "bookman old style": 1.1714, calibri: 1.2207, "calibri light": 1.2207,
  cambria: 1.1724, candara: 1.2207, "century gothic": 1.2256, "comic sans ms": 1.3936, consolas: 1.1709,
  constantia: 1.2207, corbel: 1.2207, "courier new": 1.1328, garamond: 1.125, georgia: 1.1362, helvetica: 1.1499,
  impact: 1.2197, "palatino linotype": 1.3491, "segoe ui": 1.3301, tahoma: 1.207, "times new roman": 1.1499,
  "trebuchet ms": 1.1611, verdana: 1.2153,
};
const DEFAULT_RATIO = 1.17;
const measured = new Map<string, number>();
/** Told by the font itself, before the page has it. */
const declared = new Map<string, number>();

const MONO = /mono|consol|courier|code/i;
const SERIF = /times|cambria|georgia|garamond|antiqua|bookman|palatino|constantia|serif|roman|century$/i;

export function fontFamilyCss(name: string): string {
  const generic = MONO.test(name) ? "monospace" : SERIF.test(name) && !/sans/i.test(name) ? "serif" : "sans-serif";
  return `"${name.replace(/["\\;{}<>\n]/g, "")}",${generic}`;
}

/**
 * Measures in the page when there is one, so that installed font versions and fallbacks are honored.
 * The size is large because browsers round the parts of a line to whole pixels.
 */
export function fontRatio(name: string): number {
  const key = name.toLowerCase();
  const cached = declared.get(key) ?? measured.get(key);
  if (cached) return cached;
  let ratio = 0;
  if (typeof document !== "undefined" && document.body) {
    const probe = document.createElement("div");
    probe.style.cssText =
      `position:absolute;visibility:hidden;white-space:nowrap;line-height:normal;font-size:2048px;padding:0;border:0;font-family:${fontFamilyCss(name)}`;
    probe.textContent = "Hg";
    document.body.append(probe);
    ratio = probe.getBoundingClientRect().height / 2048;
    probe.remove();
  }
  if (!ratio) return KNOWN[key] ?? DEFAULT_RATIO;
  ratio = Math.round(ratio * 10000) / 10000;
  measured.set(key, ratio);
  return ratio;
}

/** Heights written in the page so far, by font. */
const lines = new Map<string, { name: string; variable: string; written: number }>();
let lineStyle: HTMLStyleElement | null = null;

/** Corrects the heights already written. The whole page depends on this style, so it is left alone while they are right. */
function correctLines(): void {
  const wrong = [...lines.values()].filter(({ name, written }) => fontRatio(name) !== written);
  const css = wrong.length ? `:root{${wrong.map(({ name, variable }) => `${variable}:${fontRatio(name)}`).join(";")}}` : "";
  if (!lineStyle && css) {
    lineStyle = document.createElement("style");
    lineStyle.dataset.doclight = "fonts";
    document.head.append(lineStyle);
  }
  if (lineStyle && lineStyle.textContent !== css) lineStyle.textContent = css;
}

/** `fontRatio` as a CSS value that follows the font: text already on the page changes when the font arrives. */
export function fontRatioCss(name: string): string {
  const key = name.toLowerCase();
  let line = lines.get(key);
  if (!line) {
    const variable = `--dl-fr-${key.replace(/[^a-z0-9]/g, (letter) => `_${letter.charCodeAt(0).toString(36)}`)}`;
    lines.set(key, (line = { name, variable, written: fontRatio(name) }));
  }
  return `var(${line.variable},${line.written})`;
}

/** For a font that is not on the page yet, or that is drawn with another one. */
export function declareFontRatio(name: string, ratio: number): void {
  declared.set(name.toLowerCase(), Math.round(ratio * 10000) / 10000);
  if (lines.has(name.toLowerCase())) correctLines();
}
/** Height that a well-known font has, also on a PC without it. */
export const knownFontRatio = (name: string): number | undefined => KNOWN[name.toLowerCase()];

/** Call after web fonts load. */
export function clearFontMetrics(): void {
  measured.clear();
  if (lines.size) correctLines();
}
