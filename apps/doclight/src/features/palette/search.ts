/** Finds actions by what people call them, and not only by the name they have here. */
import { fold } from "@/app/text";

export interface Searchable {
  text: string;
  /** Other names, separated by commas. */
  words?: string;
}

/** Words that say nothing about the action, in both languages. */
const EMPTY = new Set("a al an and con de del el en for from in la las lo los my o of on or para por the to un una with y".split(" "));
/** Without its plural, so "plantillas" finds "plantilla". */
const stem = (word: string): string => (word.length > 4 ? word.replace(/(?<=[^aeiou])es$|s$/, "") : word);
const wordsOf = (text: string): string[] => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const useful = (words: string[]): string[] => {
  const left = words.filter((word) => !EMPTY.has(word));
  return left.length ? left : words;
};

/** 0 is the best, null is nowhere. `terms` are stems, except the last one, which may be half written. */
function scoreOf(terms: readonly string[], name: string): number | null {
  const words = useful(wordsOf(name)).map(stem);
  const starts = (word: string, term: string) => word.startsWith(term);
  for (let at = 0; at + terms.length <= words.length; at += 1) {
    if (!terms.every((term, index) => starts(words[at + index], term))) continue;
    const isWhole = words[at + terms.length - 1] === terms.at(-1);
    return (at === 0 ? 0 : 2) + (isWhole ? 0 : 1) + (isWhole && at === 0 && words.length === terms.length ? -0.5 : 0);
  }
  return terms.every((term) => words.some((word) => starts(word, term))) ? 5 : null;
}

const cache = new Map<string, string[]>();
const names = (words: string): string[] => {
  let list = cache.get(words);
  if (!list) cache.set(words, (list = words.split(",").map((name) => name.trim()).filter(Boolean)));
  return list;
};

/** Better matches first. Among equals, the order they came in. */
export function searchBy<T extends Searchable>(entries: readonly T[], query: string, limit: number): T[] {
  const typed = useful(wordsOf(query));
  if (!typed.length) return query.trim() ? [] : entries.slice(0, limit);
  const terms = typed.map(stem);
  const found: { entry: T; score: number }[] = [];
  for (const entry of entries) {
    const others = names(entry.words ?? "");
    const scores = [scoreOf(terms, entry.text), ...others.map((name) => { const score = scoreOf(terms, name); return score === null ? null : score + 0.25; })].filter((score) => score !== null);
    if (scores.length) found.push({ entry, score: Math.min(...scores) });
    // Words from different names, or a piece inside one.
    else {
      const all = fold(`${entry.text} ${entry.words ?? ""}`);
      if (terms.every((term) => all.includes(term))) found.push({ entry, score: 8 });
    }
  }
  return found.sort((a, b) => a.score - b.score).slice(0, limit).map(({ entry }) => entry);
}
