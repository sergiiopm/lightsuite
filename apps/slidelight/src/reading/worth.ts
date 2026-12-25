import type { Read } from "~/app/model";

/** Footers and page numbers typed by hand: the same line in half of the slides or more. They are not what the slides say. */
export function repeated(reads: readonly Read[]): Set<string> {
  const times = new Map<string, number>();
  for (const { lines } of reads) for (const text of new Set(lines.map((line) => line.text))) times.set(text, (times.get(text) ?? 0) + 1);
  return new Set([...times].filter(([, count]) => count >= 4 && count * 2 >= reads.length).map(([text]) => text));
}

/**
 * Whether a deck is worth reading as a script: at least half of its slides come out good, and no more than one in ten
 * poor. Of the 49 public decks that were measured, 25 are. Null while the slides known so far do not decide it.
 */
export function worth(known: readonly Read["verdict"][], total: number, all: boolean): boolean | null {
  const poor = known.filter((verdict) => verdict === "poor").length;
  const good = known.filter((verdict) => verdict === "good").length;
  if (poor * 10 > total || (good + total - known.length) * 2 < total) return false;
  return all ? total > 0 && known.length === total : null;
}
