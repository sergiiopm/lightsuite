/** Runs list counters over the document in order, with Word's rules. */
import type { Numbering } from "@/model/document";
import { labelText } from "./format";

const LEVELS = 9;

export interface ListItem {
  numId: string;
  level: number;
}

/** Counters of one abstract list. Lists sharing it continue each other unless they override the start. */
interface AbstractState {
  /** NaN: not used since the last restart. */
  counters: number[];
  /** Lists whose start overrides were already applied, by level. */
  started: Set<string>;
}

export class ListCounter {
  /** Number of the last item at its own level. */
  value = 0;
  private readonly states = new Map<string, AbstractState>();

  constructor(private readonly numbering: Numbering) {}

  clone(): ListCounter {
    const copy = new ListCounter(this.numbering);
    for (const [id, state] of this.states) {
      copy.states.set(id, { counters: [...state.counters], started: new Set(state.started) });
    }
    return copy;
  }

  /** Label of the next item. */
  next({ numId, level }: ListItem): string {
    const list = this.numbering.lists[numId];
    const definition = list?.levels[level];
    if (!definition) return "";
    let state = this.states.get(list.abstractId);
    if (!state) {
      state = { counters: new Array<number>(LEVELS).fill(Number.NaN), started: new Set() };
      this.states.set(list.abstractId, state);
    }
    const { counters, started } = state;
    for (let at = 0; at <= level; at += 1) {
      const key = `${numId}/${at}`;
      if (started.has(key)) continue;
      started.add(key);
      const override = list.levels[at]?.startOverride;
      if (override !== undefined) counters[at] = at === level ? override - 1 : override;
    }
    counters[level] = Number.isNaN(counters[level])
      ? (definition.startOverride ?? definition.start)
      : counters[level] + 1;
    this.value = counters[level];
    for (let at = 0; at < level; at += 1) {
      if (Number.isNaN(counters[at])) counters[at] = list.levels[at]?.startOverride ?? list.levels[at]?.start ?? 1;
    }
    for (let at = level + 1; at < LEVELS; at += 1) {
      const after = list.levels[at]?.restartAfter;
      // Without `restartAfter` any higher level restarts; with it, only that level or above.
      if (after === undefined || (after > 0 && level < after)) counters[at] = Number.NaN;
    }
    return labelText(list.levels, level, counters);
  }
}
