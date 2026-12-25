/** The search of the window: what is looked for, where it is, and going from one to the next. */
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { SlideInfo, TextAt } from "~/app/model";
import { activeDeck } from "~/app/session";
import { inOrder, reveal } from "~/reading/reads";
import { clear, paint } from "./paint";
import { expression, hitsIn, replacementOf, sameHit, type Hit, type Query } from "./search";

export interface Finding {
  /** Each time that it is asked for, another number. Zero is closed. */
  open: number;
  replacing: boolean;
  /** What was selected when it was asked for. */
  taken: string;
  query: Query;
  invalid: boolean;
  hits: readonly Hit[];
  at: number;
  /** How many were replaced at once, until something else is done. */
  replaced: number | null;
}
export const finding = createStore<Finding>({ open: 0, replacing: false, taken: "", query: { text: "" }, invalid: false, hits: [], at: -1, replaced: null });
const set = (patch: Partial<Finding>) => finding.set((value) => ({ ...value, ...patch }));

/** The texts of a slide while it says the same. */
const texts = new WeakMap<SlideInfo, TextAt[]>();
async function read(deck: Deck): Promise<Map<number, TextAt[]>> {
  return deck.query(async () => {
    const all = deck.order.map((id) => deck.slides.get(id)).filter((slide) => slide !== undefined);
    const missing = all.filter((slide) => !texts.has(slide));
    if (missing.length) {
      const read = await backend.texts(deck.id, missing.map(({ id }) => id));
      missing.forEach((slide, index) => texts.set(slide, read[index]));
    }
    return new Map(all.map((slide) => [slide.id, texts.get(slide)!]));
  });
}
async function look(deck: Deck, query: Query): Promise<Hit[] | null> {
  if (!query.text) return [];
  const pattern = expression(query);
  if (!pattern) return null;
  const all = await read(deck);
  return deck.order.flatMap((id) => hitsIn(id, inOrder(deck, id, all.get(id) ?? []), deck.slides.get(id)?.lines.map(({ id: line }) => line) ?? [], pattern));
}

/** The first one from where the caret is. */
function nearest(deck: Deck, hits: readonly Hit[], by: 1 | -1, past = false): number {
  const here = deck.index;
  const caret = deck.script?.spot() ?? null;
  const before = (hit: Hit): number => {
    const slide = deck.order.indexOf(hit.slide);
    if (slide !== here || !caret) return Math.sign(slide - here) || (by > 0 ? 1 : -1);
    const spot = deck.script!.spotOf(hit);
    return spot === null ? 1 : spot[0] >= (past ? caret[1] : caret[0]) ? 1 : -1;
  };
  if (by > 0) {
    const at = hits.findIndex((hit) => before(hit) > 0);
    return at < 0 ? (hits.length ? 0 : -1) : at;
  }
  const at = hits.findLastIndex((hit) => before(hit) < 0);
  return at < 0 ? hits.length - 1 : at;
}
/** Puts the deck where that one is, without taking the focus of who writes. */
function show(deck: Deck, hit: Hit | undefined): void {
  if (!hit) return;
  if (deck.script?.selectSpot(hit)) return;
  deck.go(hit.slide);
  if (hit.text.role !== "notes") deck.pick({ id: hit.text.id, nth: hit.text.nth });
  reveal(hit);
}

let turn = 0;
/** Searches again. `go` also shows the first one. */
export async function search(query: Query, go = true): Promise<void> {
  const deck = activeDeck();
  const mine = ++turn;
  const last = finding.get();
  const was = last.hits[last.at];
  set({ query, ...(go && { replaced: null }) });
  if (!deck) return;
  const hits = await look(deck, query).catch(() => []);
  if (mine !== turn || deck !== activeDeck()) return;
  if (!hits) return set({ invalid: true, hits: [], at: -1 }), clear();
  const same = was ? hits.findIndex((hit) => sameHit(hit, was)) : -1;
  const at = go || same < 0 ? nearest(deck, hits, 1) : same;
  set({ invalid: false, hits, at });
  if (go) show(deck, hits[at]);
  repaint();
}
/** After something changed, or another slide is drawn. */
export function repaint(): void {
  const { open, hits, at } = finding.get();
  const deck = activeDeck();
  if (open && deck) paint(deck, hits, hits[at]);
  else clear();
}
/** F3 also works with the panel closed. False when there is nothing to look for. */
export async function step(by: 1 | -1): Promise<boolean> {
  const deck = activeDeck();
  const { query, open } = finding.get();
  if (!deck || !query.text) return false;
  const hits = await look(deck, query).catch(() => null);
  if (!hits || deck !== activeDeck()) return true;
  const old = finding.get();
  const now = old.hits[old.at];
  const at = now ? hits.findIndex((hit) => sameHit(hit, now)) : -1;
  // After moving the caret the search goes on from it, not from the old one.
  const there = at >= 0 && isThere(deck, hits[at]);
  const next = there ? (at + by + hits.length) % hits.length : nearest(deck, hits, by, by > 0);
  set({ hits, at: next, replaced: null, invalid: false });
  show(deck, hits[next]);
  if (open) repaint();
  return true;
}
function isThere(deck: Deck, hit: Hit): boolean {
  const spot = deck.script?.spotOf(hit) ?? null;
  const caret = deck.script?.spot() ?? null;
  if (spot && caret) return spot[0] === caret[0] && spot[1] === caret[1];
  return deck.current === hit.slide && (hit.text.role === "notes" || (deck.picked?.id === hit.text.id && deck.picked.nth === hit.text.nth));
}

const change = (hit: Hit, given: string, regex: boolean) => ({
  slide: hit.slide, id: hit.text.id, nth: hit.text.nth, notes: hit.text.role === "notes", para: hit.text.para, from: hit.from, to: hit.to, with: replacementOf(hit, given, regex),
});
/** The first press shows what is going to change. */
export async function replaceOne(given: string): Promise<void> {
  const deck = activeDeck();
  const { hits, at, query } = finding.get();
  const hit = hits[at];
  if (!deck || !hit) return;
  if (!isThere(deck, hit)) return void step(1);
  const fresh = (await look(deck, query).catch(() => null))?.find((item) => sameHit(item, hit));
  if (!fresh) return search(query);
  const done = change(fresh, given, Boolean(query.regex));
  if (!await deck.edit({ type: "rewrite", changes: [done] })) return;
  const after = await look(deck, query).catch(() => null);
  if (!after) return;
  // The one after what was put, which may have the same word in it. Those before it are the same as they were.
  const inside = after.slice(at).filter((item) => sameHit({ ...item, from: 0, to: 0 }, { ...hit, from: 0, to: 0 }) && item.from < done.from + done.with.length).length;
  const next = after.length ? (at + inside) % after.length : -1;
  set({ hits: after, at: next, replaced: null });
  show(deck, after[next]);
  repaint();
}
export async function replaceAll(given: string): Promise<void> {
  const deck = activeDeck();
  const { query } = finding.get();
  if (!deck) return;
  const hits = await look(deck, query).catch(() => null);
  if (!hits?.length || !await deck.edit({ type: "rewrite", changes: hits.map((hit) => change(hit, given, Boolean(query.regex))) })) return;
  await search(query, false);
  set({ replaced: hits.length });
}

let asked = 0;
export function openFind(replacing: boolean): void {
  set({ open: ++asked, replacing: replacing || (finding.get().open > 0 && finding.get().replacing), taken: activeDeck()?.script?.taken() ?? "" });
}
export function closeFind(): void {
  turn += 1;
  set({ open: 0, replaced: null });
  clear();
  activeDeck()?.focus();
}
