/** Which pages are chosen, and how they are written. */
import { t } from "@/app/i18n";
import type { Paper } from "~/app/paper";

/** Pages that follow each other, from the first to the last. */
export function spans(numbers: readonly number[]): [number, number][] {
  const list: [number, number][] = [];
  for (const number of numbers) {
    const last = list.at(-1);
    if (last && last[1] === number - 1) last[1] = number;
    else list.push([number, number]);
  }
  return list;
}
/** "23-25, 31", which is also how they are typed. */
export const written = (numbers: readonly number[]): string => spans(numbers).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(", ");
/** Null when it cannot be understood, or when it asks for pages that are not there. */
export function readPages(text: string, most: number): number[] | null {
  const found = new Set<number>();
  const parts = text.replace(/[–—]/g, "-").replace(/\s*-\s*/g, "-").split(/[,;\s]+/).filter(Boolean);
  for (const part of parts) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!match) return null;
    let [from, to] = [Number(match[1]), Number(match[2] ?? match[1])];
    if (from > to) [from, to] = [to, from];
    if (from < 1 || to > most) return null;
    for (let number = from; number <= to; number += 1) found.add(number);
  }
  return found.size ? [...found].sort((a, b) => a - b) : null;
}
export const pagesOf = (count: number): string => t("table.pages", { count });
/** "la página 4" or "las páginas 4 a 7 y 9". */
export function spoken(numbers: readonly number[]): string {
  const parts = spans(numbers).map(([a, b]) => (a === b ? `${a}` : t(b === a + 1 ? "table.two" : "table.range", { a: String(a), b: String(b) })));
  return t("table.these", { count: numbers.length, list: parts.length > 5 ? `${parts.slice(0, 4).join(", ")}…` : parts.length > 1 ? t("table.two", { a: parts.slice(0, -1).join(", "), b: parts.at(-1)! }) : parts[0] });
}
/** "al final" or "detrás de la 28". */
export const placed = (to: number, count: number): string => (to <= 0 ? t("table.atStart") : to >= count ? t("table.atEnd") : t("table.after", { at: to }));

export const numbersOf = (paper: Paper, sheets: readonly number[] = paper.chosen): number[] => sheets.map((id) => paper.indexOf(id) + 1).filter((number) => number > 0).sort((a, b) => a - b);
/** Those that are chosen, in order. Without any, the one that is read. */
export const acting = (paper: Paper): number[] => (paper.chosen.length ? numbersOf(paper).map((number) => paper.sheets[number - 1].id) : [paper.current.id]);
export function choose(paper: Paper, sheets: readonly number[]): void {
  paper.chosen = sheets;
  if (sheets.length) paper.range = null;
  paper.pulse();
}
const anchors = new WeakMap<Paper, number>();
/** Alone, one more or one less, or all from the last one that was pressed. */
export function pick(paper: Paper, sheet: number, { more = false, range = false } = {}): void {
  const { chosen, sheets } = paper;
  const from = paper.indexOf(anchors.get(paper) ?? -1);
  if (range && from >= 0) {
    const to = paper.indexOf(sheet);
    const run = sheets.slice(Math.min(from, to), Math.max(from, to) + 1).map(({ id }) => id);
    return choose(paper, more ? [...new Set([...chosen, ...run])] : run);
  }
  anchors.set(paper, sheet);
  choose(paper, !more ? [sheet] : chosen.includes(sheet) ? chosen.filter((id) => id !== sheet) : [...chosen, sheet]);
}
