/** Colors as the engine writes them: "accent1", "accent1 75000", "accent1 40000 60000" or "RRGGBB". */

type Triple = [number, number, number];
const parse = (hex: string): Triple => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Triple;
const write = (rgb: Triple): string => rgb.map((part) => Math.round(Math.min(1, Math.max(0, part)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
function toHsl([r, g, b]: Triple): Triple {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [light, d] = [(max + min) / 2, max - min];
  if (!d) return [0, 0, light];
  const turn = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [turn / 6, light > 0.5 ? d / (2 - max - min) : d / (max + min), light];
}
function fromHsl([h, s, l]: Triple): Triple {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  return [0, 8, 4].map((n) => {
    const k = (n + h * 12) % 12;
    return l - (c / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  }) as Triple;
}
export const lightOf = (hex: string): number => toHsl(parse(hex))[2];

/** The color that is seen, as RRGGBB. `names`: those of the theme, as the slide sees them. */
export function seen(color: string, names: ReadonlyMap<string, string>): string | null {
  const [name, keep, more] = color.split(" ");
  const hex = /^[\dA-F]{6}$/i.test(name) ? name.toUpperCase() : names.get(name);
  if (!hex || keep === undefined) return hex ?? null;
  const [h, s, l] = toHsl(parse(hex));
  return write(fromHsl([h, s, Math.min(1, Math.max(0, (l * Number(keep)) / 100_000 + Number(more ?? 0) / 100_000))]));
}

const COLUMNS = ["bg1", "tx1", "bg2", "tx2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
/** The rows that PowerPoint offers under each color of the theme: lighter ones for the dark, darker ones for the light. */
export function themeColors(names: ReadonlyMap<string, string>): string[][] {
  const light = (keep: number) => ` ${keep * 1000} ${(100 - keep) * 1000}`;
  const dark = (keep: number) => ` ${keep * 1000}`;
  const under = (hex: string): string[] => {
    const l = lightOf(hex);
    if (l < 0.02) return [light(50), light(65), light(75), light(85), light(95)];
    if (l < 0.2) return [light(10), light(25), light(50), light(75), light(90)];
    if (l > 0.98) return [dark(95), dark(85), dark(75), dark(65), dark(50)];
    if (l > 0.8) return [dark(90), dark(75), dark(50), dark(25), dark(10)];
    return [light(20), light(40), light(60), dark(75), dark(50)];
  };
  const columns = COLUMNS.filter((name) => names.has(name)).map((name) => [name, ...under(names.get(name)!).map((change) => name + change)]);
  return [0, 1, 2, 3, 4, 5].map((row) => columns.map((column) => column[row]));
}
