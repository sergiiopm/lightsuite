/**
 * Natural line height of a font as a multiple of its size. Word's "auto" spacing is
 * relative to it, while a unitless CSS line-height is relative to the font size.
 */
const KNOWN: Record<string, number> = {
  aptos: 1.2793, "aptos display": 1.2793, arial: 1.1499, "arial black": 1.4102, "arial narrow": 1.1475,
  "book antiqua": 1.2378, bahnschrift: 1.2002, "bookman old style": 1.1714, calibri: 1.2207, "calibri light": 1.2207,
  cambria: 1.1724, candara: 1.2207, "century gothic": 1.2256, "comic sans ms": 1.3936, consolas: 1.1709,
  constantia: 1.2207, corbel: 1.2207, "courier new": 1.1328, garamond: 1.125, georgia: 1.1362, helvetica: 1.1499,
  impact: 1.2197, "palatino linotype": 1.3491, "segoe ui": 1.3301, tahoma: 1.207, "times new roman": 1.1499,
  "trebuchet ms": 1.1611, verdana: 1.2153,
};
const DEFAULT_RATIO = 1.17;
const measured = new Map<string, number>();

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
  const cached = measured.get(key);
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

/** Call after web fonts load, then refresh the stylesheet. */
export function clearFontMetrics(): void {
  measured.clear();
}
