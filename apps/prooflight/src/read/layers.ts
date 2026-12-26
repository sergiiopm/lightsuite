/** What is drawn over the page while it is read: what is selected, what was looked for and its links. */
import { backend } from "~/app/backend";
import type { Rect } from "~/app/model";
import type { Paper } from "~/app/paper";
import { addLayer, lettersOf, place, type Leaf, type Reader } from "./reader";

const drawn = new WeakMap<HTMLElement, string>();
/** Puts one element for each box, and only when they are others. */
export function boxes(leaf: Leaf, reader: Reader, layer: string, rects: readonly Rect[], className: (index: number) => string = () => "", stamp = ""): HTMLElement[] | null {
  const element = leaf.over(layer);
  const key = `${leaf.scale} ${leaf.frame?.turn} ${stamp} ${rects.map((rect) => rect.map((value) => value.toFixed(1)).join()).join(" ")}`;
  if (drawn.get(element) === key) return null;
  drawn.set(element, key);
  const list = rects.map((rect, index) => {
    const box = document.createElement("i");
    box.className = className(index);
    place(box, reader.box(leaf, rect), leaf.scale);
    return box;
  });
  element.replaceChildren(...list);
  return list;
}

/** The letters of this page that are selected. */
export function selectedIn(paper: Paper, leaf: Leaf): [number, number] | null {
  const { range } = paper;
  if (!range || !leaf.facts) return null;
  const [first, last] = [paper.indexOf(range.from.sheet), paper.indexOf(range.to.sheet)];
  if (leaf.index < first || leaf.index > last) return null;
  return [leaf.index === first ? range.from.at : 0, leaf.index === last ? range.to.at : lettersOf(leaf.facts).chars.length];
}
addLayer((leaf, paper, reader) => {
  if (!leaf.facts) return;
  const selected = selectedIn(paper, leaf);
  boxes(leaf, reader, "selected", selected ? lettersOf(leaf.facts).rects(...selected) : []);
});
addLayer((leaf, paper, reader) => {
  if (!leaf.frame) return;
  const { find } = paper;
  const hits = find?.hits.map((hit, index) => ({ hit, index })).filter(({ hit }) => hit.sheet === leaf.sheet.id) ?? [];
  const rects = hits.flatMap(({ hit, index }) => hit.found.rects.map((rect) => ({ rect, now: index === find!.at })));
  boxes(leaf, reader, "hits", rects.map(({ rect }) => rect), (index) => (rects[index].now ? "now" : ""), String(rects.findIndex(({ now }) => now)));
});
/** Straight to where they lead. Links to pages of the file that were taken out do nothing. */
addLayer((leaf, paper, reader) => {
  if (!leaf.facts) return;
  const { links } = leaf.facts;
  const element = leaf.over("links");
  const key = `${leaf.scale} ${leaf.frame!.turn} ${leaf.sheet.source}`;
  if (drawn.get(element) === key) return;
  drawn.set(element, key);
  element.replaceChildren(...links.map((link) => {
    const button = document.createElement("a");
    const target = () => (link.page === null ? -1 : paper.sheets.findIndex(({ source, page }) => source === leaf.sheet.source && page === link.page));
    place(button, reader.box(leaf, link.rect), leaf.scale);
    if (link.url) button.dataset.tip = link.url;
    button.setAttribute("role", "link");
    button.addEventListener("click", () => {
      if (link.url) return void backend.openLink(link.url);
      const at = target();
      if (at < 0) return;
      const { h, turn } = paper.sheets[at];
      reader.goTo(at + (link.y === null || turn ? 0 : Math.min(0.99, Math.max(0, 1 - link.y / h))));
    });
    return button;
  }));
});
