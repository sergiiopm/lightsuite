import { describe, expect, it } from "vitest";
import type { PageSetup } from "@/engine/contract";
import { USUAL_SETUP } from "@/engine/memory-engine";
import type { CellRange } from "@/engine/types";
import { paperSize, scaled } from "@/print/paper";
import { paginate, share, type Axis } from "@/print/pages";

/** The Normal font of the workbooks that Excel printed. */
const APTOS = { digit: 0.5068, ascent: 1.0098, descent: 0.2749 };
const axis = (usual: number, sizes: Record<number, number> = {}): Axis => ({
  next: (index) => {
    let i = index;
    while (sizes[i] === 0) i++;
    return i;
  },
  size: (index) => sizes[index] ?? usual,
});
const WHOLE: CellRange = { r0: 0, c0: 0, r1: 119, c1: 19 };

/** Pages as `rows of the first page | rows of the next | …` and the same for the columns, from 1. */
function pagesOf(changes: Partial<PageSetup>, areas = [WHOLE], rows = axis(20), cols = axis(80), heading = [0, 0]) {
  const setup = { ...USUAL_SETUP, paper: 9, ...changes };
  const [width, height] = paperSize(setup).map((mm) => (mm / 25.4) * 72);
  const { left, right, top, bottom } = setup.margins;
  const { pages, percent } = paginate(setup, areas, rows, cols, (p) => scaled(["Aptos Narrow", 11], APTOS, p),
    () => ({ width: width - (left + right) * 72 - heading[0], height: height - (top + bottom) * 72 - heading[1] }));
  return { percent, pages: pages.map((p) => `${p.rows.first + 1}-${p.rows.last + 1} ${p.cols.first + 1}-${p.cols.last + 1}`) };
}
/** All the rows by all the columns, down first. */
const down = (rows: string[], cols: string[]) => cols.flatMap((c) => rows.map((r) => `${r} ${c}`));

describe("pages, compared with the PDF of Excel for the same workbooks", () => {
  const side = (value: number, tall = 0.75) => ({ ...USUAL_SETUP.margins, left: value, right: value, top: tall, bottom: tall });
  const cases: Record<string, readonly [Partial<PageSetup>, string[], string[]]> = {
    "the usual setup": [{}, ["1-48", "49-96", "97-120"], ["1-7", "8-14", "15-20"]],
    landscape: [{ landscape: true }, ["1-31", "32-62", "63-93", "94-120"], ["1-11", "12-20"]],
    "narrow margins": [{ margins: side(0.25) }, ["1-48", "49-96", "97-120"], ["1-8", "9-16", "17-20"]],
    letter: [{ paper: 1 }, ["1-44", "45-88", "89-120"], ["1-7", "8-14", "15-20"]],
    "70 %": [{ scale: 70 }, ["1-68", "69-120"], ["1-10", "11-20"]],
    "130 %": [{ scale: 130 }, ["1-37", "38-74", "75-111", "112-120"], ["1-5", "6-10", "11-15", "16-20"]],
    "50 %": [{ scale: 50 }, ["1-95", "96-120"], ["1-15", "16-20"]],
    "one page": [{ fit: [1, 1] }, ["1-120"], ["1-20"]],
    "one page across": [{ fit: [1, 0] }, ["1-120"], ["1-20"]],
    "one page down": [{ fit: [3, 1] }, ["1-120"], ["1-19", "20-20"]],
    "breaks made by hand": [{ rowBreaks: [10], colBreaks: [3] }, ["1-10", "11-58", "59-106", "107-120"], ["1-3", "4-10", "11-17", "18-20"]],
    "a break and one page across": [{ rowBreaks: [10], colBreaks: [3], fit: [1, 0] }, ["1-10", "11-120"], ["1-20"]],
    "titles that are repeated": [{ titleRows: [1, 2], titleCols: [1, 1] }, ["1-48", "49-94", "95-120"], ["1-7", "8-13", "14-19", "20-20"]],
  };
  for (const [name, [setup, rows, cols]] of Object.entries(cases)) it(name, () => expect(pagesOf(setup).pages).toEqual(down(rows, cols)));

  it("two by two pages, with the percentage of Excel or a little more", () => {
    const { percent, pages } = pagesOf({ fit: [2, 2] });
    expect(pages).toHaveLength(4);
    expect(percent).toBeGreaterThanOrEqual(74);
    expect(percent).toBeLessThanOrEqual(76);
  });
  it("across before down", () => expect(pagesOf({ overThenDown: true }).pages.slice(0, 4)).toEqual(["1-48 1-7", "1-48 8-14", "1-48 15-20", "49-96 1-7"]));
  it("each area in its own pages", () => {
    const areas = [{ r0: 1, r1: 3, c0: 1, c1: 2 }, { r0: 9, r1: 89, c0: 4, c1: 5 }];
    expect(pagesOf({}, areas).pages).toEqual(["2-4 2-3", "10-57 5-6", "58-90 5-6"]);
  });
  it("hidden rows and those of another height", () => {
    const rows = axis(20, { ...Object.fromEntries(Array.from({ length: 36 }, (_, i) => [i + 4, 0])), 49: 133 });
    expect(pagesOf({}, [{ ...WHOLE, c1: 0 }], rows).pages).toEqual(["1-78 1-1", "79-120 1-1"]);
  });
  it("room for the headings", () => expect(pagesOf({}, undefined, undefined, undefined, [20.76, 15.24]).pages).toEqual(down(["1-47", "48-94", "95-120"], ["1-7", "8-14", "15-20"])));
});

describe("sharing out", () => {
  const same = (px: number) => px;
  it("gives a page to what is larger than one", () =>
    expect(share(axis(10, { 1: 500 }), same, 0, 3, 100, [], null).map(({ first, last }) => [first, last])).toEqual([[0, 0], [1, 1], [2, 3]]));
  it("keeps a break that is before hidden rows", () =>
    expect(share(axis(10, { 2: 0, 3: 0 }), same, 0, 5, 100, [2], null).map(({ first, last }) => [first, last])).toEqual([[0, 1], [4, 5]]));
  it("does not repeat titles that fill the page", () =>
    expect(share(axis(10), same, 0, 19, 100, [], [0, 8]).map(({ first, titled }) => [first, titled])).toEqual([[0, false], [10, false]]));
});
