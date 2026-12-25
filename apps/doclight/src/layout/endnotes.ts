/**
 * Endnotes go after the text of the document, on pages of their own when they do not fit.
 * They are placed once the pages are known, so they never affect where the text breaks.
 */
import { storyVariant } from "./geometry";
import type { NoteLookup } from "./notes";
import { bodyArea, type LayoutEnv, type PageLayout } from "./paginate";

export interface EndnoteSlice {
  id: string;
  from: number;
  to: number;
  /** From the top of the page. */
  y: number;
  height: number;
}

export interface PlacedEndnotes {
  /** Top of the line that holds the rule. */
  top: number;
  slices: EndnoteSlice[];
}

const EPS = 0.1;

/** How many of the lines left go on this page; a single line is not left alone on either side. */
function linesThatFit(lines: readonly number[], from: number, room: number): number {
  const base = from > 0 ? lines[from - 1] : 0;
  let to = from;
  while (to < lines.length && lines[to] - base <= room + EPS) to += 1;
  if (to === lines.length || to === from) return to;
  if (lines.length - to === 1) to -= 1;
  if (from === 0 && to === 1) to = 0;
  return Math.max(to, from);
}

/** Adds the notes to the last page and appends the pages they need. `after` is the space below the last block. */
export function placeEndnotes(
  pages: PageLayout[], ids: readonly string[], lookup: NoteLookup, separator: number, after: number, env: LayoutEnv,
): void {
  if (!ids.length || !pages.length) return;
  let page = pages[pages.length - 1];
  const footnotes = page.notes.reduce((sum, slice) => sum + slice.height, 0);
  let limit = page.bodyBottom - (footnotes ? footnotes + env.noteSeparator : 0);
  const textBottom = page.regions.at(-1)?.bottom ?? page.bodyTop;
  let top = textBottom + (page.placed.length ? after : 0);
  let y = top + separator;
  let slices: EndnoteSlice[] = [];
  const close = () => {
    if (slices.length) page.endnotes = { top, slices };
    slices = [];
  };
  const nextPage = () => {
    close();
    const { section } = page;
    const number = page.number + 1;
    const sectionPage = page.start.sectionPage + 1;
    const variant = storyVariant(env.sections[section], sectionPage, number, env.evenAndOdd);
    const area = bodyArea(env, section, variant);
    page = {
      start: { box: null, carry: [], section, sectionPage, number, top: "none", pending: null },
      section, number, variant, geometry: page.geometry, bodyTop: area.top, bodyBottom: area.bottom,
      blank: false, regions: [], placed: [], breaks: [], notes: [], endnotes: null, x: page.x, tail: true,
    };
    pages.push(page);
    limit = area.bottom;
    top = area.top;
    y = top + separator;
  };
  for (const id of ids) {
    const lines = lookup(id)?.lines ?? [];
    let from = 0;
    while (from < lines.length) {
      let to = linesThatFit(lines, from, limit - y);
      if (to === from) {
        const empty = slices.length === 0 && page.placed.length === 0;
        if (!empty) {
          nextPage();
          continue;
        }
        to = from + 1;
      }
      const height = lines[to - 1] - (from > 0 ? lines[from - 1] : 0);
      slices.push({ id, from, to, y, height });
      y += height;
      from = to;
      if (from < lines.length) nextPage();
    }
  }
  close();
}
