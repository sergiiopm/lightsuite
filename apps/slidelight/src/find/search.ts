/** What is looked for, in the texts that the engine gives. Nothing of the page. */
import type { TextAt } from "~/app/model";

export interface Query { text: string; matchCase?: boolean; wholeWord?: boolean; regex?: boolean }
/** Letters `from` to `to` of a paragraph. `found` is what the expression took, for "$1" and its kind. */
export interface Hit { slide: number; text: TextAt; from: number; to: number; found: RegExpExecArray }

/** Null when it is not a valid expression. */
export function expression({ text, matchCase, wholeWord, regex }: Query): RegExp | null {
  const source = regex ? text : text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&").replace(/[ \u00a0]/g, "[ \\u00a0]");
  try {
    return new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source, matchCase ? "gu" : "giu");
  } catch {
    return null;
  }
}
const RANK = { title: 0, line: 1, other: 2, notes: 3 };
/** As they are read: the title, the lines of the script, the rest of the slide and its notes. */
export function hitsIn(slide: number, texts: readonly TextAt[], lines: readonly number[], pattern: RegExp): Hit[] {
  const place = new Map(lines.map((id, index) => [id, index]));
  const sorted = [...texts].sort((a, b) => RANK[a.role] - RANK[b.role] || (place.get(a.line ?? -1) ?? 0) - (place.get(b.line ?? -1) ?? 0) || (a.role === "line" ? a.at - b.at : 0));
  return sorted.flatMap((text) => [...text.text.matchAll(pattern)].filter(([all]) => all).map((found) => ({ slide, text, from: found.index, to: found.index + found[0].length, found })));
}
/** What goes in its place. In an expression, "$1" is what its first parenthesis took. */
export function replacementOf({ found }: Hit, given: string, regex: boolean): string {
  if (!regex) return given;
  return given.replace(/\$(?:([$&])|(\d{1,2})|<([^>]*)>)/g, (whole, sign: string | undefined, number: string | undefined, name: string | undefined) => {
    if (sign) return sign === "$" ? "$" : found[0];
    if (number) return Number(number) > 0 && Number(number) < found.length ? found[Number(number)] ?? "" : whole;
    return found.groups ? found.groups[name!] ?? "" : whole;
  });
}
export const sameHit = (a: Hit, b: Hit): boolean =>
  a.slide === b.slide && a.from === b.from && a.to === b.to && a.text.id === b.text.id && a.text.nth === b.text.nth && a.text.para === b.text.para && a.text.role === b.text.role;
