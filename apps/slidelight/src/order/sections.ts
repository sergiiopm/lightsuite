/** The order of the slides and its sections. A slide is always in one, when there are any. */
import { t } from "@/app/i18n";
import type { Deck } from "~/app/deck";
import type { Section } from "~/app/model";
import { glyph } from "~/script/editor";
import { drag, spanIn, type Gap } from "./drag";

export interface Spot { /** The slide below it. Nothing is the end, of the section or of the deck. */ before: number | null; section?: string }

const copyOf = ({ sections }: Deck): Section[] => sections.map((section) => ({ ...section, slides: [...section.slides] }));
const put = (deck: Deck, sections: Section[]) => deck.edit({ type: "sections", sections });
const sectionOf = (deck: Deck, slide = deck.current) => deck.sections.findIndex(({ slides }) => slides.includes(slide));

export function moveSlides(deck: Deck, ids: readonly number[], { before, section }: Spot): void {
  if (before !== null && ids.includes(before)) before = after(deck, ids, before, section);
  if (deck.sections.length) {
    const sections = copyOf(deck);
    for (const one of sections) one.slides = one.slides.filter((id) => !ids.includes(id));
    const home = sections.find((one) => (section ? one.id === section : before !== null && one.slides.includes(before))) ?? sections.at(-1)!;
    const at = before === null ? -1 : home.slides.indexOf(before);
    const moved = deck.order.filter((id) => ids.includes(id));
    home.slides.splice(at < 0 ? home.slides.length : at, 0, ...moved);
    if (JSON.stringify(sections) !== JSON.stringify(deck.sections)) void put(deck, sections);
  } else if (deck.script) deck.script.moveSlides(ids, before);
  else {
    const order = deck.order.filter((id) => !ids.includes(id));
    order.splice(before === null ? order.length : order.indexOf(before), 0, ...deck.order.filter((id) => ids.includes(id)));
    if (order.join() !== deck.order.join()) void deck.edit({ type: "order", order });
  }
}
/** The first slide below that stays. */
function after(deck: Deck, ids: readonly number[], from: number, section?: string): number | null {
  const list = deck.sections.find(({ id, slides }) => (section ? id === section : slides.includes(from)))?.slides ?? deck.order;
  return list.slice(list.indexOf(from)).find((id) => !ids.includes(id)) ?? null;
}

/** One place up or down. At the edge of a section it goes into the next one without passing any slide. */
export function stepSlide(deck: Deck, by: 1 | -1): void {
  const { current: id, order, index } = deck;
  if (!deck.sections.length) {
    const next = order[index + by];
    if (next === undefined) return;
    return moveSlides(deck, [id], { before: by < 0 ? next : order[index + 2] ?? null });
  }
  const sections = copyOf(deck);
  const at = sectionOf(deck);
  const { slides } = sections[at];
  const place = slides.indexOf(id);
  slides.splice(place, 1);
  if (place + by >= 0 && place + by <= slides.length) slides.splice(place + by, 0, id);
  else if (sections[at + by]) sections[at + by].slides.splice(by < 0 ? sections[at + by].slides.length : 0, 0, id);
  else return;
  void put(deck, sections);
}
export const canStep = (deck: Deck, by: 1 | -1): boolean => {
  const next = deck.order[deck.index + by] !== undefined;
  const at = sectionOf(deck);
  return next || (at >= 0 && deck.sections[at + by] !== undefined);
};

// ---------------------------------------------------------------- sections

export const inSection = (deck: Deck): boolean => sectionOf(deck) >= 0;
export const canMoveSection = (deck: Deck, by: 1 | -1): boolean => inSection(deck) && deck.sections[sectionOf(deck) + by] !== undefined;
export function stepSection(deck: Deck, by: 1 | -1): void {
  const sections = copyOf(deck);
  const at = sectionOf(deck);
  sections.splice(at + by, 0, ...sections.splice(at, 1));
  void put(deck, sections);
}
/** From the current slide to the end of the section it was in. */
export async function newSection(deck: Deck): Promise<void> {
  const { current } = deck;
  const sections = deck.sections.length ? copyOf(deck) : [{ id: "", name: t("sections.first"), slides: [...deck.order] }];
  const home = sections.find(({ slides }) => slides.includes(current));
  if (!home) return;
  const at = home.slides.indexOf(current);
  const made = { id: "", name: t("sections.untitled"), slides: home.slides.splice(at) };
  // The one that starts here already only gets a name.
  if (!at && deck.sections.length) return renameSection();
  sections.splice(sections.indexOf(home) + (at ? 1 : 0), at ? 0 : 1, made);
  if (await put(deck, sections)) renameSection();
}
export function removeSection(deck: Deck, id = deck.sections[sectionOf(deck)]?.id): void {
  const sections = copyOf(deck);
  const at = sections.findIndex((section) => section.id === id);
  if (at < 0) return;
  const [gone] = sections.splice(at, 1);
  // Its slides stay with the ones above, or with the ones below when it is the first.
  if (at) sections[at - 1].slides.push(...gone.slides);
  else sections[0]?.slides.unshift(...gone.slides);
  void put(deck, sections);
}
/** Opens the name of the section of the current slide, when its header is drawn. */
export function renameSection(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".sec")];
    const slide = document.querySelector(".blk.cur, .thumbs [aria-current]");
    const own = all.filter((header) => slide && header.compareDocumentPosition(slide) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
    own?.scrollIntoView({ block: "nearest" });
    own?.querySelector<HTMLElement>(".sec-name")?.click();
  }));
}

/** The sections that start above a slide: its own, and the empty ones before it. */
export function headersOf(sections: readonly Section[], slide: number): Section[] {
  const at = sections.findIndex(({ slides }) => slides[0] === slide);
  if (at < 0) return [];
  let from = at;
  while (from > 0 && !sections[from - 1].slides.length) from -= 1;
  return sections.slice(from, at + 1);
}

/** The name of a section above its first slide, in the script and in the list of slides. */
export function header(deck: Deck, { id, name }: Section, scroller: () => HTMLElement): HTMLElement {
  const row = document.createElement("div");
  row.className = "sec";
  row.dataset.section = id;
  row.contentEditable = "false";
  const label = document.createElement("button");
  label.type = "button";
  label.className = "sec-name";
  label.textContent = name || t("sections.untitled");
  label.dataset.tip = t("sections.rename");
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "sec-x";
  remove.ariaLabel = remove.dataset.tip = t("sections.removeTip");
  remove.append(glyph("x"));
  remove.addEventListener("click", () => removeSection(deck, id));
  row.append(label, remove);
  // The focus and the selection stay in the text.
  row.addEventListener("mousedown", (event) => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); });
  row.addEventListener("pointerdown", (event) => {
    if ((event.target as Element).closest("input, .sec-x")) return;
    drag(event, scroller(), () => {
      const root = scroller();
      const at = deck.sections.findIndex((section) => section.id === id);
      const gaps = [...root.querySelectorAll(".sec")].map((element): Gap => {
        const own = deck.sections.findIndex((section) => section.id === (element as HTMLElement).dataset.section);
        return { y: spanIn(root, element)[0], go: () => go(own) };
      });
      const last = [...root.querySelectorAll(".blk, .thumb")].at(-1);
      if (last) gaps.push({ y: spanIn(root, last)[1], go: () => go(deck.sections.length) });
      const go = (to: number) => {
        if (to === at || to === at + 1) return;
        const sections = copyOf(deck);
        const [own] = sections.splice(at, 1);
        sections.splice(to > at ? to - 1 : to, 0, own);
        void put(deck, sections);
      };
      row.dataset.away = "";
      return { gaps, end: () => delete row.dataset.away };
    });
  });
  label.addEventListener("click", () => {
    const input = document.createElement("input");
    input.className = "sec-name";
    input.value = name;
    input.ariaLabel = t("sections.name");
    input.spellcheck = false;
    let open = true;
    const close = (keep: boolean) => {
      if (!open) return;
      open = false;
      const inside = document.activeElement === input;
      const next = input.value.trim();
      input.replaceWith(label);
      if (keep && next && next !== name) {
        label.textContent = next;
        void put(deck, copyOf(deck).map((section) => (section.id === id ? { ...section, name: next } : section)));
      }
      if (inside) deck.focus();
    };
    input.addEventListener("keydown", (event) => {
      if (event.isComposing || !/^(Enter|Escape)$/.test(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      close(event.key === "Enter");
    });
    input.addEventListener("blur", () => close(true));
    label.replaceWith(input);
    input.focus();
    input.select();
  });
  return row;
}
