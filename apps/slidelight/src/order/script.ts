/** Taking slides by their number and lines by their margin, in the script. */
import type { Deck } from "~/app/deck";
import { glyph } from "~/script/editor";
import { drag, spanIn, type Gap } from "./drag";
import { moveSlides, type Spot } from "./sections";

/** Width of the margin with the numbers. */
const MARGIN = 62;

export function installGrip(deck: Deck): void {
  const script = deck.script!;
  const page = script.element;
  const grip = document.createElement("div");
  grip.className = "grip";
  grip.setAttribute("aria-hidden", "true");
  grip.append(glyph("grip"));
  let over: HTMLElement | null = null;
  const hide = () => {
    over = null;
    grip.remove();
  };
  const show = (event: PointerEvent) => {
    if (event.buttons || event.pointerType === "touch" || grip.contains(event.target as Node)) return;
    const block = (event.target as Element).closest<HTMLElement>(".blk");
    if (!block) return hide();
    const inMargin = event.clientX < block.getBoundingClientRect().left + MARGIN;
    const parts = [...block.querySelectorAll<HTMLElement>(":scope > .ti, :scope > .li:not(.nil), :scope > .pic")];
    const found = parts.find((part) => { const { top, bottom } = part.getBoundingClientRect(); return event.clientY >= top && event.clientY < bottom; });
    // On the title the number is what is read, until the hand goes to it.
    if (!found || (found.matches(".ti") && !inMargin)) return hide();
    if (found === over) return;
    over = found;
    grip.toggleAttribute("data-slide", found.matches(".ti"));
    const [top] = spanIn(page, found);
    grip.style.top = `${top + (found.matches(".ti") ? 1 : found.matches(".pic") ? 6 : 1.5)}px`;
    page.append(grip);
  };
  page.addEventListener("pointermove", show);
  page.addEventListener("pointerleave", hide);
  page.addEventListener("scroll", hide, { passive: true });
  // Who writes does not want anything beside the text.
  page.addEventListener("keydown", hide);
  grip.addEventListener("mousedown", (event) => event.preventDefault());
  grip.addEventListener("pointerdown", (event) => {
    const part = over;
    if (!part?.isConnected) return;
    const node = script.nodeOf(part);
    if (!node) return;
    if (part.matches(".ti")) {
      drag(event, page, () => {
        const ids = script.slidesWith(node.slide);
        const going = slideGaps(deck, page, 25, (gap) => moveSlides(deck, ids, gap));
        script.carry(ids.map((id) => `s${id}`));
        grip.remove();
        return { gaps: going, end: () => script.carry([]) };
      }, () => script.selectSlide(node.slide));
    } else {
      drag(event, page, () => {
        const ids = script.linesWith(node.line!);
        const gaps: Gap[] = [];
        page.querySelectorAll<HTMLElement>(".blk").forEach((block) => {
          const items = [...block.querySelectorAll<HTMLElement>(":scope > .li:not(.nil), :scope > .pic")];
          const own = script.nodeOf(block.querySelector(".ti")!)!.slide;
          const title = spanIn(page, block.querySelector(".ti")!)[1];
          items.forEach((item) => { const { line } = script.nodeOf(item)!; gaps.push({ y: spanIn(page, item)[0], left: MARGIN, go: () => script.moveLines(ids, own, line!) }); });
          gaps.push({ y: items.length ? spanIn(page, items.at(-1)!)[1] : title, left: MARGIN, go: () => script.moveLines(ids, own, null) });
        });
        script.carry(ids.map((id) => `l${id}`));
        grip.remove();
        return { gaps, end: () => script.carry([]) };
      }, () => script.selectLine(node.line!));
    }
  });
}

/** Between slides, and at both sides of the name of a section. */
export function slideGaps(deck: Deck, page: HTMLElement, left: number, go: (spot: Spot) => void): Gap[] {
  const gaps: Gap[] = [];
  let bottom = 0;
  const blocks = [...page.querySelectorAll<HTMLElement>(".blk, .thumb")];
  const { order } = deck;
  blocks.forEach((block, index) => {
    const id = order[index];
    const [top, end] = spanIn(page, block);
    const at = deck.sections.findIndex(({ slides }) => slides[0] === id);
    if (at > 0) gaps.push({ y: bottom, left, go: () => go({ before: null, section: deck.sections[at - 1].id }) });
    gaps.push({ y: at >= 0 || !index ? top : (bottom + top) / 2, left, go: () => go({ before: id, section: deck.sections.find(({ slides }) => slides.includes(id))?.id }) });
    bottom = end;
  });
  gaps.push({ y: bottom, left, go: () => go({ before: null, section: deck.sections.at(-1)?.id }) });
  return gaps;
}
