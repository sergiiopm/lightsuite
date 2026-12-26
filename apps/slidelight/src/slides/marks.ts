/** Several slides taken at once in the list of a deck without a script. In a script they are the ones of the selected text. */
import { createStore, useStore } from "@/app/store";
import type { Deck } from "~/app/deck";
import { activeDeck, onPulse } from "~/app/session";

/** `at`: the current slide when they were taken. With another one they are not any more. `from`: where a stretch starts. */
const taken = createStore<{ deck: string; ids: readonly number[]; at: number; from: number } | null>(null);
// Going back to that slide does not bring the others: a key would take away what nobody marked now.
onPulse(() => {
  const [now, deck] = [taken.get(), activeDeck()];
  if (now && now.deck === deck?.key && now.at !== deck.current) taken.set(null);
});
const LIST = ".thumbs, .read";

const valid = (deck: Deck) => {
  const now = taken.get();
  return now && now.deck === deck.key && now.at === deck.current ? now : null;
};
/** The current slide with the others that are taken with it, in their order. */
export function several(deck: Deck): number[] {
  if (deck.script) return deck.script.slidesWith(deck.current);
  const ids = valid(deck)?.ids ?? [];
  const found = deck.order.filter((id) => ids.includes(id));
  return found.includes(deck.current) ? found : [deck.current];
}
/** All of them when it is one of them, or itself. */
export const slidesWith = (deck: Deck, id: number): number[] => {
  const ids = several(deck);
  return ids.includes(id) ? ids : [id];
};
export function take(deck: Deck, ids: readonly number[], at: number, from = at): void {
  deck.go(at);
  taken.set({ deck: deck.key, ids, at, from });
}
export const useMarked = (deck: Deck, id: number): boolean => useStore(taken, () => id !== deck.current && !deck.script && several(deck).includes(id));

/** From where the stretch starts to this one. */
function stretch(deck: Deck, to: number): void {
  const { order, current } = deck;
  const now = valid(deck)?.from ?? current;
  const from = order.includes(now) ? now : current;
  const [first, last] = [order.indexOf(from), order.indexOf(to)].sort((a, b) => a - b);
  take(deck, order.slice(first, last + 1), to, from);
}
function toggle(deck: Deck, id: number): void {
  const ids = several(deck);
  if (!ids.includes(id)) return take(deck, [...ids, id], id);
  const left = ids.filter((one) => one !== id);
  if (left.length) take(deck, left, id === deck.current ? left.at(-1)! : deck.current);
}
/** Keys that take more slides. True when it was one of them. */
export function takeByKeys(deck: Deck, event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey">, to: number | undefined): boolean {
  if (event.altKey) return false;
  if (event.ctrlKey && event.key.toLowerCase() === "a") take(deck, deck.order, deck.current, deck.order[0]);
  else if (event.shiftKey && !event.ctrlKey && to !== undefined) stretch(deck, deck.order[Math.max(0, Math.min(deck.order.length - 1, to))]);
  else return false;
  return true;
}

/** The slide of the list under something, by its place. */
export function slideAt(target: EventTarget | null, deck: Deck): number | null {
  const item = target instanceof Element && !target.closest(".sec") ? target.closest<HTMLElement>(".thumb, .read .blk") : null;
  if (!item || deck.script) return null;
  return deck.order[[...item.closest(LIST)!.querySelectorAll(".thumb, .blk")].indexOf(item)] ?? null;
}
const adding = (event: MouseEvent) => event.button === 0 && (event.ctrlKey || event.shiftKey);
// Before the list, which would go to the slide and leave the others.
window.addEventListener("click", (event) => {
  const deck = activeDeck();
  const id = deck && adding(event) ? slideAt(event.target, deck) : null;
  if (!deck || id === null) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.shiftKey) stretch(deck, id);
  else toggle(deck, id);
  document.querySelector<HTMLElement>(".thumbs [aria-current], .read [aria-current]")?.focus({ preventScroll: true });
}, true);
// No letters are selected on the way.
window.addEventListener("mousedown", (event) => {
  const deck = activeDeck();
  if (deck && adding(event) && (event.target as Element).closest(".read") && slideAt(event.target, deck) !== null) event.preventDefault();
}, true);
