import { describe, expect, it } from "vitest";
import { lineHeight, RowHeights, withHeights } from "@/grid/geometry/heights";

describe("heights of the rows that have none", () => {
  // Asked to Excel 16, in px, for one line and for three.
  const SIZES = [11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
  it.each([
    ["Calibri", 0.952, 0.269, [20, 21, 25, 28, 31, 35, 42, 48, 62, 82, 123]],
    ["Arial", 0.905, 0.212, [19.5, 21, 24, 27, 31, 34, 40, 46, 59, 79, 120]],
    ["Times New Roman", 0.891, 0.216, [20, 21, 25, 27, 31, 35, 41, 47, 61, 82, 122]],
  ] as const)("are those of Excel with %s", (_, ascent, descent, excel) => {
    SIZES.forEach((size, i) => expect(Math.abs(lineHeight(size, ascent, descent) - excel[i]), String(size)).toBeLessThanOrEqual(2));
  });

  it("leave the ones that are said", () => {
    const said = [{ index: 1, size: 40 }, { index: 2, hidden: true }];
    expect(withHeights(said, new Map([[1, 90], [2, 60], [5, 80]]))).toEqual([{ index: 1, size: 40 }, { index: 2, hidden: true, size: 60 }, { index: 5, size: 80 }]);
    expect(withHeights(said, new Map())).toBe(said);
  });

  it("are read by blocks, once, until something changes in them", async () => {
    const asked: number[] = [];
    let answers: Array<(heights: Map<number, number>) => void> = [];
    let changes = 0;
    const heights = new RowHeights({
      read: (r0) => { asked.push(r0); return new Promise((resolve) => answers.push(resolve)); },
      // Rows 128 to 639 are filtered out.
      nextVisible: (row) => (row >= 128 && row < 640 ? 640 : row),
      changed: () => { changes++; },
    });
    const answer = async (...all: Array<Array<[number, number]>>) => { all.forEach((one, i) => answers[i](new Map(one))); answers = []; await Promise.resolve(); await Promise.resolve(); };
    heights.look(10, 650);
    heights.look(10, 650);
    expect(asked).toEqual([0, 64, 640]);
    await answer([[3, 40]], [], [[641, 60]]);
    expect([...heights.all]).toEqual([[3, 40], [641, 60]]);
    expect(changes).toBe(2);

    // The height stays while the new one comes, and an answer from before the change is of no use.
    heights.stale([{ r0: 3, r1: 3 }]);
    heights.look(0, 70);
    heights.stale([{ r0: 0, r1: 0 }]);
    heights.look(0, 70);
    expect(asked).toEqual([0, 64, 640, 0, 0]);
    expect(heights.all.get(3)).toBe(40);
    await answer([[3, 100]], [[3, 80]]);
    expect(heights.all.get(3)).toBe(80);

    heights.shift(2, 5, true);
    expect([...heights.all]).toEqual([[8, 80], [646, 60]]);
    heights.shift(6, 4, false);
    expect([...heights.all]).toEqual([[642, 60]]);
  });
});
