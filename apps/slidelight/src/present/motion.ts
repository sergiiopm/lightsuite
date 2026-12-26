/** The transitions made here, and what of others is kept but not played. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import type { Deck } from "~/app/deck";
import type { Passing, SlideInfo } from "~/app/model";

export const PASSINGS = ["none", "fade", "push"] as const satisfies readonly Passing[];
export const isStill = (slide: SlideInfo | undefined): boolean => slide !== undefined && Boolean(slide.play?.still || slide.transition.kind === "other");
const mine = (slide: SlideInfo | null | undefined): slide is SlideInfo => Boolean(slide) && slide!.transition.kind !== "other";
export const canPass = ({ slide }: Deck): boolean => mine(slide);
export const setPassing = (deck: Deck, kind: Passing): void => {
  if (deck.slide?.transition.kind !== kind) void deck.edit({ type: "transition", slides: [deck.current], kind });
};
/** Those that would change. */
const others = ({ slide, slides }: Deck): number[] => {
  if (!mine(slide)) return [];
  const { kind } = slide.transition;
  return [...slides.values()].filter((other) => mine(other) && other.transition.kind !== kind).map(({ id }) => id);
};
export const canPassAll = (deck: Deck): boolean => others(deck).length > 0;
export const passAll = (deck: Deck): void => void deck.edit({ type: "transition", slides: others(deck), kind: deck.slide!.transition.kind as Passing });

/** Said once, when the deck opens. */
export function tellStill(deck: Deck): void {
  const count = [...deck.slides.values()].filter(isStill).length;
  if (count) notify({ document: deck.key, tag: "still", text: t("show.stillDeck", { count }) });
}
