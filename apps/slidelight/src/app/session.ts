/** The open decks and their tabs. */
import { useCallback, useRef, useSyncExternalStore } from "react";
import { createStore, sameShape } from "@/app/store";
import { backend, type OpenedDeck } from "./backend";
import { Deck, type DeckView } from "./deck";

export const decks = createStore<{ list: DeckView[]; active: string | null }>({ list: [], active: null });
const open = new Map<string, Deck>();
/** Grows with each change of the active deck: its slides, its selection or what is drawn. */
const pulse = createStore(0);
export const onPulse = (listener: () => void): (() => void) => pulse.subscribe(listener);
/** Grows with each edit of any deck, for the recovery copies. */
export const edited = createStore<{ key: string } | null>(null);

export const getDeck = (key: string | null | undefined): Deck | undefined => (key ? open.get(key) : undefined);
export const activeDeck = (): Deck | undefined => getDeck(decks.get().active);
export const allDecks = (): Deck[] => decks.get().list.map((view) => open.get(view.key)!);

let nextKey = 1;
export function addDeck(file: OpenedDeck, title: string, replace?: string): Deck {
  const deck = new Deck(`deck-${nextKey++}`, file, title, {
    pulse: () => { if (decks.get().active === deck.key) pulse.set((value) => value + 1); },
    view: () => decks.set((value) => ({ ...value, list: value.list.map((view) => (view.key === deck.key ? deck.view : view)) })),
    edited: () => edited.set({ key: deck.key }),
  });
  open.set(deck.key, deck);
  decks.set(({ list, active }) => {
    const next = [...list];
    const at = replace ? next.findIndex((view) => view.key === replace) : -1;
    if (at >= 0) next.splice(at, 1, deck.view);
    else next.splice(next.findIndex((view) => view.key === active) + 1 || next.length, 0, deck.view);
    return { list: next, active: deck.key };
  });
  if (replace) dispose(replace);
  return deck;
}
function dispose(key: string): void {
  const deck = open.get(key);
  if (!deck) return;
  open.delete(key);
  deck.destroy();
  void backend.close(deck.id).catch(() => undefined);
}
export function activate(key: string, focus = true): void {
  if (!open.has(key)) return;
  if (decks.get().active !== key) {
    activeDeck()?.commit();
    decks.set((value) => ({ ...value, active: key }));
  }
  if (focus) requestAnimationFrame(() => activeDeck()?.focus());
}
/** Without asking. See `closeDeck` in files.ts for the one that does. */
export function removeDeck(key: string): void {
  decks.set(({ list, active }) => {
    const at = list.findIndex((view) => view.key === key);
    const next = list.filter((view) => view.key !== key);
    return { list: next, active: active === key ? (next[Math.min(at, next.length - 1)]?.key ?? null) : active };
  });
  dispose(key);
}
export function moveDeck(key: string, to: number): void {
  decks.set((value) => {
    const list = value.list.filter((view) => view.key !== key);
    list.splice(to, 0, value.list.find((view) => view.key === key)!);
    return { ...value, list };
  });
}

/** Something of the active deck. The component renders only when the result differs. */
export function useDeck<T>(select: (deck: Deck) => T, fallback: T): T {
  const last = useRef<{ value: T } | null>(null);
  const seen = useRef<unknown[]>([]);
  const subscribe = useCallback((listener: () => void) => {
    const stop = [pulse.subscribe(listener), decks.subscribe(listener)];
    return () => stop.forEach((end) => end());
  }, []);
  return useSyncExternalStore(subscribe, () => {
    const deck = activeDeck();
    const stamp = [pulse.get(), decks.get(), deck, select];
    if (last.current && stamp.every((item, index) => item === seen.current[index])) return last.current.value;
    seen.current = stamp;
    const value = deck ? select(deck) : fallback;
    if (!last.current || !sameShape(last.current.value, value)) last.current = { value };
    return last.current.value;
  });
}
