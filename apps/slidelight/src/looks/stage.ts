/** What the pictures, the tables and the empty places of a slide do when they are pressed on it. */
import type { Deck } from "~/app/deck";
import { editPicture, pictureOf } from "./open";
import { choosePictures, insertPictures } from "./pictures";

const squeeze = (text: string) => text.replace(/[\s\u200b]+/g, "");

/** Double click or Enter on a shape. True when it was one of these. */
export function openThing(deck: Deck, shape: HTMLElement, at?: MouseEvent): boolean {
  if (shape.querySelector(':scope > .hint[data-kind="pic"]')) {
    // The click has asked already.
    if (!at) void addPicture(deck);
    return true;
  }
  deck.pick({ id: Number(shape.dataset.id), nth: Number(shape.dataset.nth) });
  if (pictureOf(deck)) {
    editPicture(deck);
    return true;
  }
  const table = shape.querySelector<HTMLTableElement>("table");
  if (!table || !deck.script) return false;
  // A row is a line of the script.
  const row = (at?.target as Element | undefined)?.closest?.("tr") ?? table.rows[0];
  deck.script.goTo(deck.current, squeeze(row.textContent ?? ""));
  deck.script.view.focus();
  return true;
}
/** A click on the place of a picture that is not there yet. */
export function clickPlace(deck: Deck, target: Element): void {
  if (target.closest('.hint[data-kind="pic"]')) void addPicture(deck);
}
async function addPicture(deck: Deck): Promise<void> {
  const slide = deck.current;
  const files = await choosePictures(true);
  if (files.length) await insertPictures(deck, files, { slide });
}
