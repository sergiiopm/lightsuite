/** Objects and frames of headers and footers: out of the flow, placed on the page and with their room in the text. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { exclusionElement, exclusionFor, objectArea, type AnchorAttrs, type Area } from "./anchors";
import type { Box } from "./boxes";
import { floatingOf, watermark } from "./floating";
import { frameOf } from "./frames";
import { PX_PER_TWIP, type PageGeometry, type StoryKind } from "./geometry";
import type { PageLayout } from "./paginate";

interface Mark { anchor: AnchorAttrs; width: number; height: number; frame?: string }

export interface StoryPlace { kind: StoryKind; geometry: PageGeometry }

/** Gives an object its element out of the flow. */
export function markObject(element: HTMLElement, node: PmNode): void {
  const floating = floatingOf(node);
  if (!floating) return;
  element.classList.add("dl-anchored");
  element.dataset.float = JSON.stringify(floating satisfies Mark);
  if (node.type.name !== "rawInline") return;
  Object.assign(element.style, { width: `${floating.width}px`, height: `${floating.height}px`, maxWidth: "none" });
  const drawn = watermark(String(node.attrs.xml));
  if (!drawn) return;
  element.className = "dl-anchored";
  element.replaceChildren(drawn);
}

export function markFrame(element: HTMLElement, node: PmNode): void {
  const frame = frameOf(node);
  if (!frame) return;
  const mark: Mark = {
    anchor: frame.anchor, frame: frame.key, width: (frame.width ?? 0) * PX_PER_TWIP, height: (frame.height ?? 0) * PX_PER_TWIP,
  };
  element.classList.add("dl-story-frame");
  element.dataset.float = JSON.stringify(mark);
}

/** Puts everything in its place. `root` must be in the page, without zoom. */
export function placeStoryObjects(root: HTMLElement, { kind, geometry }: StoryPlace): void {
  const marked = [...root.querySelectorAll<HTMLElement>("[data-float]")].filter((el) => !el.parentElement!.closest(".dl-textbox"));
  if (!marked.length) return;
  const column = { left: geometry.left, width: geometry.contentWidth };
  const page = { geometry, number: 1, bodyTop: geometry.top } as PageLayout;
  let last = "";
  // Making room can move the text the objects follow.
  for (let pass = 0; pass < 4; pass += 1) {
    const box = root.getBoundingClientRect();
    const top = kind === "header" ? geometry.headerTop : geometry.height - geometry.footerBottom - box.height;
    const areas: { area: Area; anchor: AnchorAttrs }[] = [];
    let previous = null as { key: string; el: HTMLElement; bottom: number; area: Area } | null;
    for (const el of marked) {
      const mark = JSON.parse(el.dataset.float!) as Mark;
      if (mark.frame) {
        el.style.width = mark.width ? `${mark.width}px` : "max-content";
        const size = { width: el.offsetWidth, height: Math.max(el.offsetHeight, mark.height) };
        if (previous?.key === mark.frame && el.previousElementSibling === previous.el) {
          // The paragraphs of a frame go one under the other.
          el.style.left = previous.el.style.left;
          el.style.top = `${previous.bottom}px`;
          previous.bottom += size.height;
          previous.area.bottom = Math.max(previous.area.bottom, top + previous.bottom);
          previous.el = el;
          continue;
        }
        el.style.top = "auto";
        const y = el.getBoundingClientRect().top - box.top;
        const area = objectArea(mark.anchor, size, page, column, { left: column.left, top: top + y });
        el.style.left = `${area.left - column.left}px`;
        el.style.top = `${area.top - top}px`;
        previous = { key: mark.frame, el, bottom: area.top - top + el.offsetHeight, area };
        areas.push({ area, anchor: mark.anchor });
        continue;
      }
      const host = el.closest("p");
      if (!host) continue;
      const rect = host.getBoundingClientRect();
      const paragraph = { left: rect.left - box.left + column.left, top: rect.top - box.top + top };
      const cell = host.closest("td");
      const area = objectArea(mark.anchor, mark, page, cell ? { left: paragraph.left, width: rect.width } : column, paragraph);
      el.style.setProperty("--dl-ax", `${area.left - paragraph.left}px`);
      el.style.setProperty("--dl-ay", `${area.top - paragraph.top}px`);
      if (!cell) areas.push({ area, anchor: mark.anchor });
    }
    const blocks = [...root.children].filter((el) => !el.matches(".dl-exclusion,.dl-story-frame")).map((el, index) => {
      const rect = el.getBoundingClientRect();
      return { el, box: { index } as Box, x: 0, y: rect.top - box.top + top, bottom: rect.bottom - box.top + top, from: 0, to: Infinity };
    });
    const start = (host: { box: Box }) => {
      const above = blocks[host.box.index - 1];
      return above ? above.bottom + (Number.parseFloat(getComputedStyle(above.el).marginBottom) || 0) : top;
    };
    const found = areas.flatMap(({ area, anchor }) => exclusionFor(anchor, area, column, blocks, start) ?? []);
    const key = found.map((exclusion) => `${exclusion.host.box.index}|${exclusion.key}`).join();
    if (key === last) return;
    last = key;
    for (const old of root.querySelectorAll(":scope > .dl-exclusion")) old.remove();
    for (const exclusion of found) blocks[exclusion.host.box.index].el.before(exclusionElement(exclusion));
  }
}
