/** How letters look with everything they inherit, and the changes to it. Nothing here talks to the page. */
import type { Block, Dress, Letters, Run, Style, Styled, Wear } from "~/app/model";
import { lookBehind } from "~/script/looks";

/** Letters in their place. */
export function worn(base: Style, { bold, italic, look }: Partial<Wear>): Style {
  const own = lookBehind(look ?? undefined);
  const out: Style = { ...base, bold: bold || (own.bold ?? base.bold), italic: italic || (own.italic ?? base.italic) };
  for (const name of ["font", "size", "underline", "strike", "color", "baseline"] as const) if (own[name] !== undefined) (out as unknown as Record<string, unknown>)[name] = own[name];
  return out;
}
export const wearOf = ({ bold, italic, look }: Omit<Run, "text">): Wear => ({ bold: bold ?? false, italic: italic ?? false, look: look ?? null });
/** What a place has on by itself. Taking it off has to be said. */
export const givenBy = ({ bold, italic, underline, strike, baseline }: Style): string[] =>
  Object.entries({ bold, italic, underline, strike, baseline }).filter(([, on]) => on).map(([name]) => name);
/** For a text that nobody has looked at yet. */
export const PLAIN: Style = { font: "+mn-lt", size: 18, bold: false, italic: false, underline: false, strike: false, baseline: 0, color: null, scale: 1 };

/** The size that is seen. In a text that shrinks to fit its box PowerPoint says it in whole points, and goes on from there. */
export const sizeSeen = ({ size, scale }: Style): number => (scale < 1 ? Math.round(size * scale) : size);

/** The sizes of PowerPoint's own steps. */
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
export function stepSize(size: number, by: 1 | -1): number {
  if (by > 0) return SIZES.find((step) => step > size + 0.01) ?? Math.min(4000, Math.floor(size / 10 + 1) * 10);
  if (size > 100) return Math.ceil(size / 10 - 1) * 10;
  return SIZES.findLast((step) => step < size - 0.01) ?? Math.max(1, Math.ceil(size) - 1);
}

/** Some letters of a paragraph that are the same. */
export interface Piece { wear: Wear; from: number; to: number }
/** What is taken of a paragraph, or the place in it where one writes. */
export interface Taken { para: Styled; /** Which one of its shape is now. */ index: number; pieces: Piece[]; /** All its letters. */ all: boolean }
export function piecesOf(runs: readonly Run[], from = 0, to = Infinity): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const run of runs) {
    const [start, end] = [Math.max(from, at), Math.min(to, at + run.text.length)];
    at += run.text.length;
    if (end > start) out.push({ wear: wearOf(run), from: start, to: end });
  }
  return out;
}

/** One value when all have the same, and null when they have not. */
function shared<T>(values: readonly T[]): T | null {
  return values.length && values.every((value) => value === values[0]) ? values[0] : null;
}
/** What the bar shows. Null is several. */
export interface Shown {
  font: string | null; size: number | null; bold: boolean | null; italic: boolean | null; underline: boolean | null; strike: boolean | null;
  /** 1 over the line, -1 under it. */
  raised: number | null;
  /** "" is what the master leaves alone. */
  color: string | null;
  align: string | null; list: Styled["list"] | null; level: number | null; spacing: number | null; before: number | null; after: number | null;
}
export const NOTHING: Shown = {
  font: null, size: null, bold: null, italic: null, underline: null, strike: null, raised: null, color: null, align: null, list: null, level: null, spacing: null, before: null, after: null,
};
export function summary(taken: readonly Taken[]): Shown {
  // Empty lines among others say nothing.
  const full = taken.filter(({ pieces }) => pieces.some(({ from, to }) => to > from));
  const lines = full.length ? full : taken;
  const styles = lines.flatMap(({ para, pieces }) => pieces.map(({ wear }) => worn(para.base, wear)));
  const of = <K extends keyof Style>(name: K) => shared(styles.map((style) => style[name]));
  const all = <K extends keyof Styled>(name: K) => shared(lines.map(({ para }) => para[name]));
  const points = (value: number | null) => value && Math.round(value * 10) / 10;
  return {
    font: of("font"), size: shared(styles.map(sizeSeen)), bold: of("bold"), italic: of("italic"), underline: of("underline"), strike: of("strike"),
    raised: shared(styles.map(({ baseline }) => Math.sign(baseline))), color: shared(styles.map(({ color }) => color ?? "")),
    align: all("align"), list: all("list"), level: all("level"), spacing: all("spacing"), before: points(all("before")), after: points(all("after")),
  };
}

/** A change that may depend on how the letters are now, and on what their place gives them. */
export type Change = (now: Style, base: Style) => Letters;
export function lettersOf(base: Style, wear: Partial<Wear>, change: Change): Letters {
  const letters = change(worn(base, wear), base);
  const off = letters.bold === false || letters.italic === false || letters.underline === false || letters.strike === false || letters.baseline === 0;
  const given = off ? givenBy(base) : [];
  return given.length ? { ...letters, given } : letters;
}
/** Where a change goes, in the fewest words. `whole`: all of these shapes, and not a part. */
export function placesOf(slide: number, taken: readonly Taken[], whole: boolean, change: Change | null, block?: Block): Dress[] {
  const out: Dress[] = [];
  const shapes = Map.groupBy(taken, ({ para: { id, nth } }) => `${id}/${nth}`);
  for (const lines of shapes.values()) {
    const { id, nth } = lines[0].para;
    const own = { slide, id, nth };
    const made = lines.map(({ para, pieces }) => (change ? pieces.map(({ wear }) => lettersOf(para.base, wear, change)) : []));
    const first = JSON.stringify(made.find((letters) => letters.length)?.[0]);
    if (whole && made.flat().every((letters) => JSON.stringify(letters) === first)) {
      out.push({ ...own, ...(change && { letters: made.flat()[0] }), ...(block && { block }) });
      continue;
    }
    lines.forEach(({ index: para, pieces, all }, at) => {
      const letters = made[at];
      const one = letters.length > 0 && letters.every((item) => JSON.stringify(item) === JSON.stringify(letters[0]));
      if (one && all) out.push({ ...own, para, letters: letters[0] });
      else if (one) out.push({ ...own, para, from: pieces[0].from, to: pieces.at(-1)!.to, letters: letters[0] });
      else pieces.forEach(({ from, to }, index) => out.push({ ...own, para, from, to, letters: letters[index] }));
      if (block) out.push({ ...own, para, block });
    });
  }
  return out;
}

/** The look of some letters given to others: the same key, and what their place would change is said aloud. */
export function copyLetters(from: Style, wear: Wear): Change {
  return (_now, base) => {
    const got = worn(base, wear);
    const letters: Letters = { wear };
    for (const name of ["font", "size", "bold", "italic", "underline", "strike", "baseline", "color"] as const) {
      if (from[name] !== got[name] && from[name] !== null) (letters as Record<string, unknown>)[name] = from[name];
    }
    return letters;
  };
}
