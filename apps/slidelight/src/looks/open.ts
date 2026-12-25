/** What is open of this area: the editor of a picture, the looks or the layouts of the deck. */
import { createStore } from "@/app/store";
import type { Deck } from "~/app/deck";
import type { PictureInfo } from "~/app/model";

export type Opened = null | { kind: "picture"; deck: Deck; slide: number; id: number; nth: number } | { kind: "looks"; deck: Deck } | { kind: "layouts"; deck: Deck; slide: number; way: "insert" | "change" };
export const opened = createStore<Opened>(null);

export const openLayouts = (deck: Deck, way: "insert" | "change"): void => opened.set({ kind: "layouts", deck, slide: deck.current, way });

/** The picture taken in the slide or in the script. */
export const pictureOf = ({ picked, slide }: Deck): PictureInfo | null => slide?.pictures.find(({ id, nth }) => id === picked?.id && nth === picked.nth) ?? null;
export function editPicture(deck: Deck): void {
  const picture = pictureOf(deck);
  if (picture) opened.set({ kind: "picture", deck, slide: deck.current, id: picture.id, nth: picture.nth });
}
