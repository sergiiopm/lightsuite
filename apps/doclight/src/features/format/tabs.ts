import type { TabStop } from "@/model/document";

const same = (a: TabStop, b: TabStop) => a.align === b.align && (a.leader ?? null) === (b.leader ?? null);
/** Direct tab stops that turn the ones of the style into the wanted ones. `null` when they are the same. */
export function ownTabs(wanted: TabStop[], style: TabStop[] = []): TabStop[] | null {
  const last = new Map(wanted.map((stop) => [stop.pos, stop]));
  const own = [
    ...[...last.values()].filter((stop) => !style.some((other) => other.pos === stop.pos && same(other, stop))),
    ...style.filter((stop) => !last.has(stop.pos)).map((stop): TabStop => ({ pos: stop.pos, align: "clear" })),
  ].sort((a, b) => a.pos - b.pos);
  return own.length ? own : null;
}
