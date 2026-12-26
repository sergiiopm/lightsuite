import type { PageSetup } from "@/engine/contract";
import { currentLocale } from "@/lib/locale";

/** Points in a millimetre and in a CSS px. */
export const MM = 72 / 25.4;
export const PX = 0.75;

/** Papers by their number in the file: name, width and height in millimetres. */
const PAPERS: Readonly<Record<number, readonly [name: string, width: number, height: number]>> = {
  1: ["Letter", 215.9, 279.4], 2: ["Letter", 215.9, 279.4], 3: ["Tabloid", 279.4, 431.8], 4: ["Ledger", 431.8, 279.4], 5: ["Legal", 215.9, 355.6],
  6: ["Statement", 139.7, 215.9], 7: ["Executive", 184.2, 266.7], 8: ["A3", 297, 420], 9: ["A4", 210, 297], 10: ["A4", 210, 297], 11: ["A5", 148, 210],
  12: ["B4", 257, 364], 13: ["B5", 182, 257], 14: ["Folio", 215.9, 330.2], 15: ["Quarto", 215, 275], 16: ["10×14", 254, 355.6], 17: ["11×17", 279.4, 431.8],
  18: ["Note", 215.9, 279.4], 66: ["A2", 420, 594], 70: ["A6", 105, 148],
};

/** Those that can be chosen. */
export const USUAL_PAPERS: ReadonlyArray<number> = [9, 8, 11, 1, 5, 3];

const isAmerican = () => /-(US|CA|MX|PH|CO|CL|VE)$/.test(currentLocale().tag);

/** A number that is known. Without one, the paper of the region. */
export const paperOf = ({ paper }: Pick<PageSetup, "paper">): number => (paper !== null && PAPERS[paper] ? paper : isAmerican() ? 1 : 9);

export function paperName(paper: number): string {
  const [name, width, height] = PAPERS[paper] ?? PAPERS[9];
  const inches = (mm: number) => (mm / 25.4).toLocaleString(currentLocale().tag, { maximumFractionDigits: 1 });
  return isAmerican() ? `${name} (${inches(width)} × ${inches(height)} in)` : `${name} (${Math.round(width)} × ${Math.round(height)} mm)`;
}

/** Width and height in millimetres, as the page is turned. */
export function paperSize(setup: Pick<PageSetup, "paper" | "paperMm" | "landscape">): readonly [number, number] {
  const known = setup.paper !== null && PAPERS[setup.paper];
  const [width, height] = !known && setup.paperMm ? setup.paperMm : PAPERS[paperOf(setup)].slice(1) as [number, number];
  return setup.landscape ? [Math.max(width, height), Math.min(width, height)] : [width, height];
}

// ------------------------------------------------------------------- measures

/** Excel measures the paper in the dots of the printer, and nearly all have these in an inch. */
const DOTS = 600;
const DOT = 72 / DOTS;

/** Lines of the most usual fonts of Normal, in px of the screen. */
const LINES: Readonly<Record<string, number>> = { "calibri 11": 20, "aptos narrow 11": 20, "arial 10": 17 };

export interface FontMeasure {
  /** Of the font: how wide a digit is, and how much it goes over and under the line. */
  readonly digit: number;
  readonly ascent: number;
  readonly descent: number;
}

/** A length of the sheet in the paper: px of the screen in, points out. */
export interface Scaled {
  readonly col: (px: number) => number;
  readonly row: (px: number) => number;
}

/**
 * Excel does not print the columns as wide as they are seen: their width is a number of digits, and
 * a digit of the printer is not the rounded one of the screen. With Calibri 11 it is 7.4 % more, and
 * that is what decides how many fit. Rows go by the height of a line in the same way.
 */
export function scaled(font: readonly [string, number], one: FontMeasure, percent: number): Scaled {
  const [name, points] = font;
  const px = (points * 4) / 3;
  const dots = Math.round((points * DOTS) / 72);
  const line = one.ascent + one.descent;
  const digits = Math.max(1, Math.round(one.digit * dots)) / Math.max(1, Math.round(one.digit * px));
  const lines = (Math.ceil(line * dots) + 8) / (LINES[`${name.toLowerCase()} ${points}`] ?? Math.round(line * px) + 2);
  const measure = (by: number) => (size: number) => (size > 0 ? Math.max(1, Math.round((size * by * percent) / 100)) * DOT : 0);
  return { col: measure(digits), row: measure(lines) };
}

let context: OffscreenCanvasRenderingContext2D | null = null;

export function measureFont(name: string): FontMeasure {
  context ??= new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) return CALIBRI;
  context.font = `1000px "${name.replace(/["\\]/g, "")}", Calibri, Carlito, sans-serif`;
  const size = context.measureText("0");
  // What Windows says of the font of Excel is not what the browser says.
  if (/^aptos/i.test(name)) return { digit: size.width / 1000, ascent: 1.0098, descent: 0.2749 };
  return { digit: size.width / 1000, ascent: size.fontBoundingBoxAscent / 1000, descent: size.fontBoundingBoxDescent / 1000 };
}
export const CALIBRI: FontMeasure = { digit: 0.5068, ascent: 0.9521, descent: 0.2686 };
