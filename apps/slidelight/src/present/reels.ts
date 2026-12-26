/** The videos and sounds of a deck: which ones play here, and what is said of the rest. */
import { getLanguage, t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend, type ReelAt } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { getDeck } from "~/app/session";
import "./locales";

export type Fault = "type" | "missing" | "away";
export interface Reels {
  /** Where to read the ones that play, by slide, number and place. */
  urls: ReadonlyMap<string, string>;
  /** Slides with one that does not play, and why. */
  faults: ReadonlyMap<Fault, ReadonlySet<number>>;
}
const NONE: Reels = { urls: new Map(), faults: new Map() };
/** A film that says nothing of itself for this long is left for when it is played. */
const PATIENCE = 15_000;

/** Only a player knows if Windows has what a film needs: the name of the file does not say it. */
function plays({ url, video }: ReelAt): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = document.createElement(video ? "video" : "audio");
    const done = (well: boolean) => {
      clearTimeout(timer);
      probe.removeAttribute("src");
      probe.load();
      resolve(well);
    };
    const timer = setTimeout(() => done(true), PATIENCE);
    // With its images missing, it would be heard and not seen.
    probe.onloadedmetadata = () => done(!video || (probe as HTMLVideoElement).videoWidth > 0);
    probe.onerror = () => done(false);
    probe.preload = "metadata";
    probe.muted = true;
    probe.src = url!;
  });
}

const known = new WeakMap<Deck, { key: string; found: Promise<Reels> }>();
/** Asked for once, until the deck has other ones. */
export function reelsOf(deck: Deck): Promise<Reels> {
  const key = deck.order.map((id) => [id, deck.slides.get(id)?.play?.reels.map((reel) => [reel.id, reel.nth])]).filter(([, reels]) => (reels as unknown[] | undefined)?.length).join("|");
  if (!key) return Promise.resolve(NONE);
  const last = known.get(deck);
  if (last?.key === key) return last.found;
  const found = look(deck);
  known.set(deck, { key, found });
  found.catch(() => known.delete(deck));
  return found;
}
async function look(deck: Deck): Promise<Reels> {
  const urls = new Map<string, string>();
  const faults = new Map<Fault, Set<number>>();
  const tried = new Map<string, boolean>();
  for (const reel of await backend.reels(deck.id)) {
    let fault: Fault | null = reel.state === "there" ? null : reel.state;
    if (reel.url) {
      const well = tried.get(reel.url) ?? await plays(reel);
      tried.set(reel.url, well);
      if (well) urls.set(`${reel.slide}:${reel.id}:${reel.nth}`, reel.url);
      else fault = "type";
    }
    if (fault) faults.set(fault, (faults.get(fault) ?? new Set()).add(reel.slide));
  }
  return { urls, faults };
}

/** A sentence for each reason, with the numbers of the slides. */
export function faultsOf(deck: Deck, { faults }: Reels): string[] {
  return (["type", "missing", "away"] as const).flatMap((fault) => {
    const numbers = [...(faults.get(fault) ?? [])].map((id) => deck.order.indexOf(id) + 1).filter((number) => number > 0).sort((a, b) => a - b);
    if (!numbers.length) return [];
    return [t(`show.${fault}`, { count: numbers.length, list: new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(numbers.map(String)) })];
  });
}
/** Said when the deck opens, after its first slides are drawn. */
export function tellReels(deck: Deck): void {
  requestIdleCallback(() => void reelsOf(deck).then((reels) => {
    const text = getDeck(deck.key) === deck ? faultsOf(deck, reels).join(" ") : "";
    if (text) notify({ document: deck.key, tag: "reels", text });
  }).catch(() => undefined), { timeout: 3000 });
}
