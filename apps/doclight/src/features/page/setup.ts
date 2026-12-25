/** Page setup of one section, of all or of what follows, as one undo step. */
import { batch, getParts, insertSectionBreak, sectionIdAt, setPart, type Command } from "@/editor/core";
import type { Section } from "@/model/document";

export type Scope = "all" | "current" | "onward";
/** Only what was touched: the rest of each section stays as it is. */
export interface PagePatch {
  page?: Section["page"];
  margins?: Partial<Section["margins"]>;
  columns?: Partial<Section["columns"]>;
  type?: Section["type"];
  titlePage?: boolean;
  pageNumbers?: Section["pageNumbers"] | null;
  /** Drops the headers and footers of the section, so it shows the ones before it. */
  link?: boolean;
  evenAndOdd?: boolean;
}

export const PAPERS = {
  A4: [11906, 16838], A3: [16838, 23811], A5: [8391, 11906], B5: [9979, 14175], Letter: [12240, 15840], Legal: [12240, 20160], Tabloid: [15840, 24480], Executive: [10440, 15120],
} as const;
export type Paper = keyof typeof PAPERS;
export function paperOf({ width, height }: Section["page"]): Paper | null {
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  return (Object.keys(PAPERS) as Paper[]).find((name) => Math.abs(PAPERS[name][0] - short) < 20 && Math.abs(PAPERS[name][1] - long) < 20) ?? null;
}
export const MARGINS = {
  normal: { top: 1417, right: 1701, bottom: 1417, left: 1701 }, narrow: { top: 720, right: 720, bottom: 720, left: 720 }, wide: { top: 1440, right: 2880, bottom: 1440, left: 2880 },
} as const;
export const marginsOf = (margins: Section["margins"]): keyof typeof MARGINS | "custom" =>
  (Object.keys(MARGINS) as (keyof typeof MARGINS)[]).find((name) => (["top", "right", "bottom", "left"] as const).every((side) => MARGINS[name][side] === margins[side])) ?? "custom";

/** Turning the sheet turns its margins with it. */
export function turn(page: Section["page"], margins: Section["margins"]): Pick<Section, "page" | "margins"> {
  const toLandscape = page.orientation === "portrait";
  return {
    page: { width: page.height, height: page.width, orientation: toLandscape ? "landscape" : "portrait" },
    margins: toLandscape ? { ...margins, top: margins.left, right: margins.top, bottom: margins.right, left: margins.bottom }
      : { ...margins, top: margins.right, right: margins.bottom, bottom: margins.left, left: margins.top },
  };
}

/** Another number of columns, or another space, makes them all the same. Without a change they keep their widths. */
function mergeColumns(old: Section["columns"], patch: Partial<Section["columns"]>): Section["columns"] {
  const next = { ...old, ...patch };
  if (next.count !== old.count || next.space !== old.space) delete next.widths;
  return next;
}

export function mergeSection(section: Section, patch: PagePatch): Section {
  const { margins, columns, link, evenAndOdd: _even, pageNumbers, ...rest } = patch;
  return {
    ...section, ...rest, dirty: true,
    ...(margins && { margins: { ...section.margins, ...margins } }), ...(columns && { columns: mergeColumns(section.columns, columns) }),
    ...(pageNumbers !== undefined && { pageNumbers: pageNumbers ?? undefined }), ...(link && { headers: {}, footers: {} }),
  };
}

const write = (patch: PagePatch, all: boolean): Command => (state, dispatch) => {
  const { tr } = state;
  const { sections, settings } = getParts(state);
  const { evenAndOdd, ...own } = patch;
  if (Object.keys(own).length) {
    for (const id of all ? Object.keys(sections) : [sectionIdAt(state)]) if (sections[id]) setPart(state, tr, ["sections", id], mergeSection(sections[id], own));
  }
  if (evenAndOdd !== undefined && evenAndOdd !== settings.evenAndOddHeaders) setPart(state, tr, ["settings", "evenAndOddHeaders"], evenAndOdd);
  dispatch?.(tr);
  return true;
};
export function applySetup(patch: PagePatch, scope: Scope): Command {
  return scope === "onward" ? batch(insertSectionBreak(patch.type ?? "nextPage"), write(patch, false)) : write(patch, scope === "all");
}
