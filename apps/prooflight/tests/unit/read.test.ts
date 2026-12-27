import { describe, expect, it } from "vitest";
import { boxFromView, boxToView, fromView, toView } from "../../src/read/geometry";
import { headAt, labelsOf } from "../../src/read/headings";
import { heightOf, measure, placeAt } from "../../src/read/layout";
import { Letters } from "../../src/read/letters";

const area = [10, 20, 110, 220] as [number, number, number, number];
/** One box of 10 by 10 for each letter, in lines that go down. */
function written(lines: string[]) {
  const boxes: number[] = [];
  lines.forEach((line, row) => {
    [...line].forEach((_, index) => boxes.push(20 + index * 10, 200 - row * 20, 30 + index * 10, 210 - row * 20));
    if (row < lines.length - 1) boxes.push(0, 0, 0, 0);
  });
  return new Letters({ text: lines.join("\n"), boxes, area });
}

describe("places of a page", () => {
  it("go to the window and back with every turn", () => {
    for (const turn of [0, 90, 180, 270]) {
      const frame = { area, turn };
      expect(fromView(toView([30, 50], frame), frame)).toEqual([30, 50]);
      expect(boxFromView(boxToView([20, 30, 40, 80], frame), frame)).toEqual([20, 30, 40, 80]);
    }
    expect(toView([10, 220], { area, turn: 0 })).toEqual([0, 0]);
    expect(toView([10, 220], { area, turn: 90 })).toEqual([200, 0]);
  });
  it("are the same going and coming along the pages", () => {
    const layout = measure([{ w: 600, h: 800 }, { w: 600, h: 800 }, { w: 300, h: 100 }].map((size, id) => ({ id, source: 0, page: id, copy: 0, turn: 0, ...size })), 1280, 700, 1);
    expect(layout.widths).toEqual([layout.col, layout.col, layout.col / 2]);
    expect(placeAt(layout, heightOf(layout, 1.5))).toBeCloseTo(1.5);
  });
  it("take the margins when they are seen big, before anything slides under the line", () => {
    const sheets = [{ id: 0, source: 0, page: 0, copy: 0, turn: 0, w: 600, h: 800 }];
    for (const W of [560, 1000, 1280, 1920, 2560]) {
      let last = measure(sheets, W, 700, 1);
      for (let zoom = 1; zoom < 6; zoom += 0.01) {
        const now = measure(sheets, W, 700, zoom);
        expect(now.x).toBeGreaterThanOrEqual(now.line + 38);
        // It never jumps to a side.
        expect(Math.abs(now.x - last.x)).toBeLessThanOrEqual(now.col - last.col + 1);
        if (now.width > W) expect([now.x, now.line, now.kind]).toEqual([82, 44, "narrow"]);
        last = now;
      }
      expect(last.width).toBe(last.x + last.col + 46);
    }
  });
});
describe("letters", () => {
  it("are pointed at, by words and by lines", () => {
    const letters = written(["one two", "three"]);
    const near = letters.near([64, 205])!;
    expect(near.on).toBe(true);
    expect(letters.text(...letters.word(near.letter))).toBe("two");
    expect(letters.text(...letters.line(letters.near([100, 185])!.letter))).toBe("three");
    expect(letters.rects(0, 7)).toEqual([[20, 200, 90, 210]]);
    expect(letters.rects(4, 10)).toHaveLength(2);
  });
  it("join a word that was cut at the end of a line", () => {
    const letters = new Letters({ text: "exam\u0002\r\nple", boxes: [], area });
    expect(letters.text()).toBe("example");
  });
  it("are read across when the page has them standing", () => {
    const boxes = [..."abc"].flatMap((_, index) => [50, 40 + index * 10, 60, 50 + index * 10]);
    const letters = new Letters({ text: "abc", boxes, area });
    expect(letters.near([55, 62])!.letter).toBe(2);
    expect(letters.rects(0, 3)).toEqual([[50, 40, 60, 70]]);
  });
});
describe("headings", () => {
  const head = (title: string, at: number, level = 0) => ({ title, at, level, joined: false });
  it("give way by levels, and the present one stays", () => {
    const heads = Array.from({ length: 200 }, (_, index) => head(`${index}`, index / 2, index % 20 ? 1 : 0));
    const current = heads[33];
    const labels = labelsOf(heads, current, { top: 28, step: 6, height: 656 });
    expect(labels.some((label) => label.head === current)).toBe(true);
    labels.slice(1).forEach((label, index) => expect(label.top - labels[index].top).toBeGreaterThanOrEqual(18));
    expect(headAt(heads, 16.6)).toBe(current);
    expect(headAt(heads.slice(1), 0)).toBe(null);
  });
});
