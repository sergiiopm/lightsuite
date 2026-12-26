/** Which headings fit beside the line, and where. Without room the lower levels go first, and the one being read always stays. */
import type { Head } from "~/app/paper";

export interface Label { head: Head; top: number; /** Where it is on the line. */ y: number; low: boolean }
const HIGH = 18;
const SLIP = 8;
const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

/** The heading that a place is under. */
export function headAt(heads: readonly Head[], at: number): Head | null {
  let [low, high] = [0, heads.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (heads[middle].at <= at) low = middle + 1;
    else high = middle;
  }
  return heads[low - 1] ?? null;
}
export function labelsOf(heads: readonly Head[], current: Head | null, { top, step, height }: { top: number; step: number; height: number }): Label[] {
  if (!heads.length) return [];
  // A heading at the top of its page is the page itself, so both are one line.
  const yOf = (head: Head) => top + (head.at % 1 < 0.14 || (head.at % 1) * step < 3 ? Math.floor(head.at) : head.at) * step;
  const base = heads.reduce((least, { level }) => Math.min(least, level), Infinity);
  let put: Label[] = [];
  const fits = (head: Head, list: readonly Label[], slip = SLIP): Label | null => {
    const y = yOf(head);
    const own = Math.round(y) - 8;
    let at = own;
    let before: Label | undefined;
    let after: Label | undefined;
    for (const other of list) {
      if (other.y <= y) before = !before || other.top > before.top ? other : before;
      else after = !after || other.top < after.top ? other : after;
    }
    if (before && at < before.top + HIGH) at = before.top + HIGH;
    if (after && at + HIGH > after.top) at = after.top - HIGH;
    if (Math.abs(at - own) > slip || (before && at < before.top + HIGH) || at < 4 || at + HIGH > height - 2) return null;
    return { head, top: at, y, low: head.level > base };
  };
  const first = heads.filter(({ level }) => level === base);
  // All of the first level when it can be done by moving each name a little.
  let even: Label[] = [];
  if (first.length * HIGH < height) {
    const groups: { start: number; list: Head[] }[] = [];
    for (const head of first) {
      groups.push({ start: Math.round(yOf(head)) - 8, list: [head] });
      while (groups.length > 1 && groups.at(-1)!.start < groups.at(-2)!.start + groups.at(-2)!.list.length * HIGH) {
        const last = groups.pop()!;
        const into = groups.at(-1)!;
        const [a, b] = [into.list.length, last.list.length];
        into.start = (into.start * a + (last.start - a * HIGH) * b) / (a + b);
        into.list.push(...last.list);
      }
    }
    even = groups.flatMap(({ start, list }) => {
      const from = clamp(4, Math.round(start), height - 2 - list.length * HIGH);
      return list.map((head, index) => ({ head, top: from + index * HIGH, y: yOf(head), low: false }));
    });
  }
  if (even.length && even.every((label, index) => Math.abs(label.top + 8 - label.y) <= 30 && (!index || label.top >= even[index - 1].top + HIGH))) put = even;
  else for (const head of first) {
    // The list grows from top to bottom, so only its end can be in the way.
    const label = fits(head, put.slice(-1));
    if (label) put.push(label);
  }
  // Under each one, all of its own, or only those of its first level, or none.
  if (put.length * HIGH < height * 0.9) {
    const starts = heads.flatMap(({ level }, index) => (level === base ? [index] : []));
    starts.forEach((start, index) => {
      const kids = heads.slice(start + 1, starts[index + 1]);
      if (!kids.length || kids.length * HIGH > height) return;
      const tryAll = (list: readonly Head[]): boolean => {
        const next = [...put];
        for (const head of list) {
          const label = fits(head, next);
          if (!label) return false;
          next.push(label);
        }
        put = next;
        return true;
      };
      const least = Math.min(...kids.map(({ level }) => level));
      if (!tryAll(kids) && kids.some(({ level }) => level > least)) tryAll(kids.filter(({ level }) => level === least));
    });
  }
  if (current && !put.some(({ head }) => head === current)) {
    const y = yOf(current);
    const own = Math.round(y) - 8;
    let label = fits(current, put, 4);
    if (!label) {
      const near = put.filter(({ top: at }) => Math.abs(at - own) < HIGH + 4);
      if (near.every(({ low }) => low)) {
        put = put.filter((other) => !near.includes(other));
        label = { head: current, top: clamp(4, own, height - HIGH - 2), y, low: current.level > base };
      } else {
        label = fits(current, put.filter(({ low }) => !low), 20);
        if (label) put = put.filter(({ low, top: at }) => !low || Math.abs(at - label!.top) >= HIGH);
      }
    }
    if (label) put.push(label);
  }
  return put.sort((a, b) => a.top - b.top);
}
/** Every how many pages there is a mark, so that they do not become a stain. */
const NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
export const every = (step: number, room: number): number => NICE.find((count) => count * step >= room) ?? 10_000;
