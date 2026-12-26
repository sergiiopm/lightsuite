/**
 * The script beside a deck of others: to read it, find in it and move its slides. It is offered only where it can be
 * trusted, and that is decided once, when the deck is opened. See "A script from decks made by others" in PPTX.md.
 */
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { Read, SlideInfo, Verdict } from "~/app/model";
import type { Hit } from "~/find/search";
import { repeated, worth } from "./worth";

/** What was read of a slide while it says the same. */
const reads = new WeakMap<SlideInfo, Read>();
const trust = new WeakMap<Deck, boolean>();
/** Grows when the script of a deck is known to be of use, or not. */
export const judged = createStore(0);
const footers = new WeakMap<Deck, ReadonlySet<string>>();
export const isFooter = (deck: Deck, text: string): boolean => footers.get(deck)?.has(text) ?? false;
/** Null until it is known. */
export const isTrusted = (deck: Deck): boolean | null => trust.get(deck) ?? null;
export const readOf = (deck: Deck, id: number): Read | undefined => {
  const slide = deck.slides.get(id);
  return slide && reads.get(slide);
};

/** Few at a time, so that what the person asks for meanwhile does not wait for all. */
const AT_ONCE = 16;
async function read(deck: Deck, ids: readonly number[]): Promise<void> {
  await deck.query(async () => {
    const slides = ids.map((id) => deck.slides.get(id)).filter((slide) => slide !== undefined && !reads.has(slide)) as SlideInfo[];
    if (!slides.length) return;
    const found = await backend.read(deck.id, slides.map(({ id }) => id));
    slides.forEach((slide, index) => reads.set(slide, found[index]));
  });
}

const judging = new WeakSet<Deck>();
export async function judge(deck: Deck): Promise<void> {
  if (deck.scripted || judging.has(deck)) return;
  judging.add(deck);
  const ids = [...deck.order];
  let verdict: boolean | null = null;
  try {
    for (let at = 0; verdict === null; at += AT_ONCE) {
      await read(deck, ids.slice(at, at + AT_ONCE));
      const known: Verdict[] = ids.slice(0, at + AT_ONCE).map((id) => readOf(deck, id)?.verdict).filter((found) => found !== undefined);
      verdict = worth(known, ids.length, at + AT_ONCE >= ids.length);
    }
  } catch {
    // One that cannot be read stays as a list of slides.
    verdict = false;
  }
  if (verdict) footers.set(deck, repeated(ids.map((id) => readOf(deck, id)).filter((found) => found !== undefined)));
  trust.set(deck, verdict);
  judged.set((value) => value + 1);
}

/** Slides asked for one by one in the same moment are read together. */
const waiting = new Map<Deck, { ids: Set<number>; done: Promise<void> }>();
export function load(deck: Deck, id: number): Promise<void> {
  let next = waiting.get(deck);
  if (!next) {
    const ids = new Set<number>();
    const done = Promise.resolve().then(async () => {
      waiting.delete(deck);
      const all = [...ids];
      for (let at = 0; at < all.length; at += AT_ONCE) await read(deck, all.slice(at, at + AT_ONCE));
    });
    waiting.set(deck, (next = { ids, done }));
  }
  next.ids.add(id);
  return next.done;
}

const lineOf = ({ slide, text }: Hit): HTMLElement | null =>
  text.role === "notes" ? null : document.querySelector<HTMLElement>(`.read [data-slide="${slide}"] [data-at="${text.id}.${text.nth}.${text.para}"]`);
/** A break inside of a paragraph, as the page writes it. No letter is more or less. */
export const shown = (text: string): string => text.replaceAll("\v", "\n");
/** Where the script says what was found. */
export function rangeIn(hit: Hit): Range | null {
  const text = lineOf(hit)?.firstChild;
  if (!(text instanceof Text) || text.data !== shown(hit.text.text)) return null;
  const range = document.createRange();
  range.setStart(text, hit.from);
  range.setEnd(text, hit.to);
  return range;
}
/** After the slide is there, which brings its whole block. */
export function reveal(hit: Hit): void {
  requestAnimationFrame(() => requestAnimationFrame(() => lineOf(hit)?.scrollIntoView({ block: "nearest" })));
}
/** Texts of a slide as they are read, and those that are not in the script after them. */
export function inOrder<T extends { id: number; nth: number; para: number }>(deck: Deck, id: number, texts: readonly T[]): readonly T[] {
  const read = isTrusted(deck) && readOf(deck, id);
  if (!read) return texts;
  const place = new Map([...read.title, ...read.lines].map((line, index) => [`${line.id}.${line.nth}.${line.para}`, index]));
  const at = (text: T) => place.get(`${text.id}.${text.nth}.${text.para}`) ?? place.size;
  return [...texts].sort((a, b) => at(a) - at(b));
}
