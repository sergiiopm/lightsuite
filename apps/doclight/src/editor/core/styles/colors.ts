/**
 * Document colors on a dark page. The document keeps its colors; only the drawing changes,
 * through `light-dark()`, so switching themes repaints without touching styles or nodes.
 * Ink gets light enough to read, light fills get dark, and what already works stays as it is.
 */
const HEX = /^[0-9a-f]{6}$/i;

export function colorCss(value: string | undefined | null, auto: string): string {
  return value && HEX.test(value) ? `#${value}` : auto;
}

type Vector = [number, number, number];
const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toGamma = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/** Hexadecimal sRGB to OKLab, where lightness matches what the eye sees. */
function toLab(hex: string): Vector {
  const [r, g, b] = [0, 2, 4].map((at) => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function toRgb([lightness, a, b]: Vector): Vector {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** The color with another lightness and the same hue, less vivid when the screen cannot show it. */
function withLightness(hex: string, change: (lightness: number) => number): string {
  const [lightness, a, b] = toLab(hex);
  const next = change(lightness);
  if (Math.abs(next - lightness) < 0.005) return hex;
  let rgb: Vector = [0, 0, 0];
  for (let vivid = 1; vivid >= 0; vivid -= 0.1) {
    rgb = toRgb([next, a * vivid, b * vivid]);
    if (rgb.every((value) => value >= -0.002 && value <= 1.002)) break;
  }
  return rgb.map((value) => Math.round(toGamma(Math.min(1, Math.max(0, value))) * 255).toString(16).padStart(2, "0")).join("");
}

const cached = (adapt: (hex: string) => string) => {
  const known = new Map<string, string>();
  return (value: string | undefined | null, auto: string): string => {
    if (!value || !HEX.test(value)) return auto;
    let css = known.get(value);
    if (css === undefined) {
      const dark = adapt(value);
      known.set(value, (css = dark === value ? `#${value}` : `light-dark(#${value},#${dark})`));
    }
    return css;
  };
};

/** Text and lines. Black becomes the lightest and mid tones move just enough. */
export const inkCss = cached((hex) => withLightness(hex, (l) => (l < 0.74 ? 0.92 - (l * 0.18) / 0.74 : l)));
/** Fills behind text. Dark ones stay, so the light text on them keeps its contrast. */
export const paperCss = cached((hex) => withLightness(hex, (l) => (l > 0.48 ? 0.48 - (l - 0.48) * 0.42 : l)));
