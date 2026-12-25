/** What was found, marked over the script and over the slide. Nothing is added to them: the browser paints it. */
import type { Deck } from "~/app/deck";
import { rangeIn } from "~/reading/reads";
import type { Hit } from "./search";

const NAMES = ["found", "found-now", "found-light"] as const;
/** Whether letters are light, and so what is behind them dark. */
const isLight = (letters: Range): boolean => {
  const [red, green, blue] = (getComputedStyle(letters.startContainer.parentElement!).color.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
  return red * 0.3 + green * 0.59 + blue * 0.11 > 140;
};
export const clear = (): void => NAMES.forEach((name) => CSS.highlights.delete(name));

/** Letters of a paragraph of the slide, without the mark of its list. A break is written in it as a letter. */
function range(element: Element, from: number, to: number): Range | null {
  const made = document.createRange();
  let at = 0;
  let started = false;
  const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest(".b") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const { length } = node as Text;
    if (!started && from < at + length) {
      made.setStart(node, Math.max(0, from - at));
      started = true;
    }
    if (started && to <= at + length) {
      made.setEnd(node, to - at);
      return made;
    }
    at += length;
  }
  return null;
}
/** The paragraph as it is drawn, if it says what it should. */
function drawn(root: ShadowRoot, { text, from, to }: Hit): Range | null {
  const paragraph = root.querySelector(`.s[data-id="${text.id}"][data-nth="${text.nth}"]`)?.querySelectorAll(".p")[text.para];
  const found = paragraph ? range(paragraph, from, to) : null;
  return found?.toString() === text.text.slice(from, to).replace(/\v/g, "\n") ? found : null;
}

export function paint(deck: Deck, hits: readonly Hit[], now: Hit | undefined): void {
  const found = new Highlight();
  const one = new Highlight();
  const light = new Highlight();
  const root = document.querySelector(".live .slide")?.shadowRoot;
  for (const hit of hits) {
    const into = hit === now ? one : found;
    const written = deck.script ? deck.script.rangeOf(hit) : rangeIn(hit);
    if (written) into.add(written);
    const shown = root && hit.slide === deck.current && hit.text.role !== "notes" ? drawn(root, hit) : null;
    if (shown) (hit === now && isLight(shown) ? light : into).add(shown);
  }
  one.priority = light.priority = 1;
  CSS.highlights.set("found", found);
  CSS.highlights.set("found-now", one);
  CSS.highlights.set("found-light", light);
}
