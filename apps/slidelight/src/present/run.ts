/** Where a presentation is and what each key does, with nothing of the page. */
export type Blank = "black" | "white" | null;
export interface Run {
  readonly order: readonly number[];
  /** Passed over, but one can start there or ask for their number. */
  readonly hidden: ReadonlySet<number>;
  /** In `order`. Its length is the end, after the last one. */
  readonly at: number;
  /** Clicks of that slide that were already given. */
  readonly done: number;
  /** One comes to the slide going on or by its number, and not back from the next one. */
  readonly fresh: boolean;
  /** How many each slide has. Those without any are not here. */
  readonly clicks: ReadonlyMap<number, number>;
  readonly blank: Blank;
  /** Number that is being written, to go to that slide with Enter. */
  readonly typed: string;
}
export type Act = "leave" | "view";
export interface Press { key: string; repeat?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }

const seen = ({ order, hidden }: Run, at: number, by: 1 | -1): number => {
  let next = at + by;
  while (next >= 0 && next < order.length && hidden.has(order[next])) next += by;
  return next;
};
export function begin(order: readonly number[], hidden: ReadonlySet<number>, from: number | null, clicks: ReadonlyMap<number, number> = new Map()): Run {
  const run: Run = { order, hidden, at: -1, done: 0, fresh: true, clicks, blank: null, typed: "" };
  return { ...run, at: from === null ? seen(run, -1, 1) : Math.max(0, order.indexOf(from)) };
}
export const ended = ({ at, order }: Run): boolean => at >= order.length;
/** The slide that comes after, or null at the end. */
export const following = (run: Run): number | null => run.order[seen(run, run.at, 1)] ?? null;

/** Clicks that the slide still waits for. */
export const left = (run: Run): number => (run.clicks.get(run.order[run.at]) ?? 0) - run.done;

/** Null: it was at the end and leaves. From a blank screen it first comes back to the slide. */
export function step(run: Run, by: 1 | -1): Run | null {
  const now = { ...run, typed: "", blank: null };
  if (run.blank) return now;
  if (by > 0 && ended(run)) return null;
  if (by > 0 ? left(run) > 0 : run.done > 0) return { ...now, done: run.done + by };
  const at = seen(run, run.at, by);
  // Whoever goes back finds the slide as it was left.
  return at < 0 ? now : { ...now, at, done: by < 0 ? run.clicks.get(run.order[at]) ?? 0 : 0, fresh: by > 0 };
}
export const goTo = (run: Run, id: number): Run => ({ ...run, typed: "", blank: null, done: 0, fresh: true, at: Math.max(0, run.order.indexOf(id)) });
const edge = (run: Run, by: 1 | -1): Run => {
  const at = seen(run, by > 0 ? -1 : run.order.length, by);
  return at < 0 || at >= run.order.length ? run : { ...run, typed: "", blank: null, done: 0, fresh: true, at };
};
export const blankTo = (run: Run, blank: Blank): Run => ({ ...run, typed: "", blank: run.blank === blank ? null : blank });

const NEXT = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n", "MediaTrackNext"];
const BACK = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p", "MediaTrackPrevious"];
/** Null: the key is not of the presentation. */
export function press(run: Run, event: Press): Run | Act | null {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === "Escape") return "leave";
  if (/^\d$/.test(key)) return { ...run, typed: (run.typed + key).replace(/^0+/, "").slice(-4) };
  if (run.typed && key === "Backspace") return { ...run, typed: run.typed.slice(0, -1) };
  if (run.typed && key === "Enter") {
    const at = Number(run.typed) - 1;
    return at < run.order.length ? { ...run, at, done: 0, fresh: true, typed: "", blank: null } : { ...run, typed: "" };
  }
  if (NEXT.includes(key)) {
    const next = step(run, 1);
    // A key held down stops at the end instead of leaving.
    return next ?? (event.repeat ? run : "leave");
  }
  if (BACK.includes(key)) return step(run, -1);
  if (key === "Home") return edge(run, 1);
  if (key === "End") return edge(run, -1);
  if (event.repeat) return run;
  if (key === "b" || key === ".") return blankTo(run, "black");
  if (key === "w" || key === ",") return blankTo(run, "white");
  if (key === "v") return "view";
  // Clickers send it to begin, and it has already begun.
  return key === "F5" ? run : null;
}
