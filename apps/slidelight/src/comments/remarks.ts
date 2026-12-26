/** The comments of the open decks. They are only read, so they are asked for again when the slides are others. */
import { useEffect } from "react";
import { createStore, useStore } from "@/app/store";
import { getLanguage } from "@/app/i18n";
import { backend, type Remark } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { getDeck, useDeck } from "~/app/session";
import "./locales";

/** A comment with its slide. `key`: the slide and its place among those of the slide. */
export interface Placed extends Remark { slide: number; key: string }

const NONE: readonly Placed[] = [];
const known = createStore<ReadonlyMap<string, { of: string; list: readonly Placed[] }>>(new Map());
/** The one that was chosen, on the slide or in the panel. */
export const reading = createStore<string | null>(null);

async function ask(deck: Deck, of: string): Promise<void> {
  const found = await backend.remarks(deck.id);
  if (getDeck(deck.key) !== deck) return;
  const list = found.flatMap(([slide, remarks]) => remarks.map((remark, index) => ({ ...remark, slide, key: `${slide}/${index}` })));
  known.set((all) => new Map([...all].filter(([key]) => getDeck(key))).set(deck.key, { of, list }));
}
/** Asks for them. One place of the window does it, and the rest read. */
export function useRemarks(deck: Deck | undefined): readonly Placed[] {
  const of = useDeck(({ order }) => order.join(), "");
  useEffect(() => {
    if (!deck || known.get().get(deck.key)?.of === of) return;
    // The first slides are drawn before.
    const handle = requestIdleCallback(() => void ask(deck, of).catch(() => undefined), { timeout: 2000 });
    return () => cancelIdleCallback(handle);
  }, [deck, of]);
  return useKnown(deck);
}
export function useKnown(deck: Deck | undefined): readonly Placed[] {
  return useStore(known, (all) => (deck && all.get(deck.key)?.list) || NONE);
}

export const hasRemarks = (deck: Deck): boolean => (known.get().get(deck.key)?.list.length ?? 0) > 0;

/** Goes to its slide, with what it is about chosen. */
export function goTo(deck: Deck, { key, slide, shape }: Placed): void {
  reading.set(key);
  if (deck.current !== slide) deck.go(slide);
  if (shape) deck.pick(shape);
}

/** As in Doclight: the hour if it is of today, and otherwise the day. */
export function shortDate(value: string, yesterday: string, now = new Date()): string {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "";
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return date.toLocaleTimeString(getLanguage(), { hour: "numeric", minute: "2-digit" });
  if (days === 1) return yesterday;
  return date.toLocaleDateString(getLanguage(), { day: "numeric", month: "short", ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}
