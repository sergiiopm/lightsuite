/** What a deck shows otherwise than PowerPoint, and the words for what is not drawn. */
import "./locales";
import { getLanguage, t, type MessageKey } from "@/app/i18n";
import { backend, type Lacks } from "~/app/backend";
import type { Deck } from "~/app/deck";

const KINDS = ["radar", "stock", "surface", "bubble", "ofPie", "chart", "chartex", "diagram", "ole", "table", "slide", "layout", "theme", "picture", "linked"];
/** Not in the file, so PowerPoint does not have them either. */
export const MISSING: readonly string[] = ["layout", "theme", "picture", "linked"];
/** Of a kind that the engine says. New ones have a name too. */
export const lackName = (kind: string): string => t(`lacks.${KINDS.includes(kind) ? kind : "other"}` as MessageKey);
/** As they are named. By `crates/drawing/src/simpler.rs`. */
const SIMPLER = ["3d", "dataTable", "trendline", "errorBars", "chartLines", "pattern", "tile", "effect", "textEffect", "wordArt", "doubleLine", "shape"];
/** What is drawn simpler than in PowerPoint, in words. Empty when nothing is. */
export function simplerSaid(simpler: Lacks["simpler"]): string {
  const has = (kind: string) => simpler.some(([, kinds]) => kinds.includes(kind));
  const names = SIMPLER.filter(has).map((kind) => t(`lacks.no_${kind}` as MessageKey));
  const features = new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(names);
  return [names.length ? t("lacks.simpler", { features }) : "", has("displayUnits") ? t("lacks.units") : ""].filter(Boolean).join(" ");
}
/** For the boxes of the slide, which are drawn by the engine and know no language. */
export function nameLacks(): void {
  for (const kind of [...KINDS, "other"]) document.documentElement.style.setProperty(`--lacks-${kind}`, JSON.stringify(lackName(kind)));
}

const known = new WeakMap<Deck, { revision: number; found: Promise<Lacks> }>();
/** Goes through every slide, once for each state of the deck. */
export async function lacksOf(deck: Deck): Promise<Lacks> {
  // What is written goes first. The rest of the page does not wait for the answer.
  await deck.query(() => Promise.resolve());
  const last = known.get(deck);
  if (last?.revision === deck.revision) return last.found;
  const found = backend.lacks(deck.id);
  known.set(deck, { revision: deck.revision, found });
  found.catch(() => known.delete(deck));
  return found;
}
