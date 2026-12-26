/** What the engine says of the looks of each slide, asked once for each state of it. */
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { Styles } from "~/app/model";
import { learnLooks } from "~/script/looks";

const all = new WeakMap<Deck, Map<number, { rev: number; styles: Styles }>>();
const of = (deck: Deck) => {
  let map = all.get(deck);
  if (!map) all.set(deck, (map = new Map()));
  return map;
};
/** Grows when more is known. */
export const learned = createStore(0);

/** They may be those of a moment ago. */
export const knownStyles = (deck: Deck, slide: number): Styles | undefined => of(deck).get(slide)?.styles;
/** They are those of now. */
export const isFresh = (deck: Deck, slide: number) => of(deck).get(slide)?.rev === deck.slides.get(slide)?.rev;
/** Those of now, with everything that is written. */
export async function freshStyles(deck: Deck, slides: readonly number[]): Promise<void> {
  await deck.query(async () => {
    const missing = slides.filter((slide) => deck.slides.has(slide) && !isFresh(deck, slide));
    if (!missing.length) return;
    const revs = missing.map((slide) => deck.slides.get(slide)!.rev);
    (await backend.stylesOf(deck.id, missing)).forEach((styles, index) => {
      learnLooks(styles.looks);
      of(deck).set(missing[index], { rev: revs[index], styles });
    });
    learned.set((value) => value + 1);
  });
}

let timer = 0;
let asked: { deck: Deck; slides: readonly number[] } | null = null;
/** Asks for what is not known yet. While one writes, it waits for a pause. */
export function wantStyles(deck: Deck, slides: readonly number[]): void {
  if (slides.every((slide) => isFresh(deck, slide))) return;
  clearTimeout(timer);
  asked = { deck, slides };
  timer = window.setTimeout(() => {
    const now = asked;
    asked = null;
    if (now) void freshStyles(now.deck, now.slides).catch(() => undefined);
  }, slides.some((slide) => !knownStyles(deck, slide)) ? 0 : 250);
}
