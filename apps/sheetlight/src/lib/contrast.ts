/**
 * The colour of a text that has none of its own. Over the paper it is the one of the theme; over a
 * fill, black or white, the one that is read better.
 */

const channel = (value: number): number => {
  const part = value / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance (WCAG) of `#rrggbb`: 0 is black and 1 white. */
export function luminance(color: string): number {
  const value = Number.parseInt(color.slice(1, 7), 16);
  if (!Number.isFinite(value)) return 1;
  return 0.2126 * channel((value >> 16) & 255) + 0.7152 * channel((value >> 8) & 255) + 0.0722 * channel(value & 255);
}

/** From 1 (the same) to 21 (black and white). */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const DARK = "#000000";
const LIGHT = "#ffffff";

export const inkOn = (fill: string): string => (contrast(fill, DARK) >= contrast(fill, LIGHT) ? DARK : LIGHT);
