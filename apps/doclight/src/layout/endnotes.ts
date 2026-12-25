/**
 * Endnotes go after the text of the document, on pages of their own when they do not fit.
 * They are placed once the pages are known, so they never affect where the text breaks.
 * Those that go at the end of each section are part of the pages: see `layoutPage`.
 */
import { storyVariant } from "./geometry";
import { linesThatFit, type NoteLookup } from "./notes";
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
  /** The first ones are on an earlier page. */
  continued: boolean;
}

/** Where a list of notes goes on. */
export interface NoteCursor { index: number; line: number }

/** Places notes from `top` down to `limit`. `alone`: the page has nothing else, so something has to go on it. */
export function fillEndnotes(
  ids: readonly string[], start: NoteCursor, lookup: NoteLookup, area: { top: number; limit: number; separator: number; alone: boolean },
): { placed: PlacedEndnotes | null; next: NoteCursor | null; bottom: number } {
  const slices: EndnoteSlice[] = [];
  let y = area.top + area.separator;
  const done = (next: NoteCursor | null) => ({
    placed: slices.length ? { top: area.top, slices, continued: start.index > 0 || start.line > 0 } : null,
    next, bottom: slices.length ? y : area.top,
  });
  for (let index = start.index; index < ids.length; index += 1) {
    const lines = lookup(ids[index])?.lines ?? [];
    const from = index === start.index ? start.line : 0;
    if (from >= lines.length) continue;
    let to = linesThatFit(lines, from, area.limit - y);
    if (to === from) {
      if (slices.length || !area.alone) return done({ index, line: from });
      to = from + 1;
    }
    const height = lines[to - 1] - (from > 0 ? lines[from - 1] : 0);
    slices.push({ id: ids[index], from, to, y, height });
    y += height;
    if (to < lines.length) return done({ index, line: to });
  }
  return done(null);
}

/** Adds the notes to the last page and appends the pages they need. `after` is the space below the last block. */
export function placeEndnotes(
  pages: PageLayout[], ids: readonly string[], lookup: NoteLookup, separator: number, after: number, env: LayoutEnv,
): void {
  if (!ids.length || !pages.length) return;
  let page = pages[pages.length - 1];
  const footnotes = page.notes.reduce((sum, slice) => sum + slice.height, 0);
  let limit = page.bodyBottom - (footnotes ? footnotes + env.noteSeparator : 0);
  let top = (page.regions.at(-1)?.bottom ?? page.bodyTop) + (page.placed.length ? after : 0);
  let alone = page.placed.length === 0;
  let cursor: NoteCursor | null = { index: 0, line: 0 };
  while (cursor) {
    const result = fillEndnotes(ids, cursor, lookup, { top, limit, separator, alone });
    page.endnotes = result.placed;
    cursor = result.next;
    if (!cursor) break;
    const { section } = page;
    const number = page.number + 1;
    const sectionPage = page.start.sectionPage + 1;
    const variant = storyVariant(env.sections[section], sectionPage, number, env.evenAndOdd);
    const area = bodyArea(env, section, variant);
    page = {
      start: { box: null, carry: [], section, sectionPage, number, top: "none", pending: null },
      section, number, variant, geometry: page.geometry, bodyTop: area.top, bodyBottom: area.bottom, notesTop: null,
      blank: false, regions: [], placed: [], breaks: [], notes: [], endnotes: null, sectionNotes: [], x: page.x, tail: true,
    };
    pages.push(page);
    ({ top, bottom: limit } = area);
    alone = true;
  }
}

/** Every group of endnotes of a page, from top to bottom. */
export const endnotesOf = (page: PageLayout): PlacedEndnotes[] => (page.endnotes ? [...page.sectionNotes, page.endnotes] : page.sectionNotes);
