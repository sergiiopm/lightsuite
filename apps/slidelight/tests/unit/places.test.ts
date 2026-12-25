import { describe, expect, it } from "vitest";
import { aligned, boundsOf, distributed, nearest, resized, snap, turnedTo, within, type Bounds } from "~/stage/places";
import type { ShapeInfo } from "~/app/model";

const EMU = 9525;
const px = (...values: number[]) => values.map((value) => value * EMU);
const box = (x: number, y: number, w: number, h: number, rot = 0) => ({ x: x * EMU, y: y * EMU, w: w * EMU, h: h * EMU, rot });
const own = (value: { x: number; y: number; w: number; h: number }) => [value.x, value.y, value.w, value.h].map((item) => Math.round((item / EMU) * 10) / 10 + 0);

describe("pulling a handle", () => {
  it("leaves the other side where it was", () => {
    expect(own(resized(box(10, 10, 100, 50), [1, 0], [20 * EMU, 0]))).toEqual([10, 10, 120, 50]);
    expect(own(resized(box(10, 10, 100, 50), [-1, -1], [20 * EMU, 10 * EMU]))).toEqual([30, 20, 80, 40]);
  });
  it("goes along the sides of a turned box", () => {
    // On its side, down is its width.
    const to = resized(box(0, 0, 100, 40, 90), [1, 0], [0, 30 * EMU]);
    expect(own(to).slice(2)).toEqual([130, 40]);
    const [l, t, r, b] = boundsOf(to).map((value) => Math.round(value / EMU));
    expect([l, t, r, b]).toEqual([30, -30, 70, 100]);
  });
  it("keeps proportions, the centre and a least size", () => {
    expect(own(resized(box(0, 0, 100, 50), [1, 1], [100 * EMU, 0], true))).toEqual([0, 0, 200, 100]);
    expect(own(resized(box(0, 0, 100, 50), [1, 0], [10 * EMU, 0], false, true))).toEqual([-10, 0, 120, 50]);
    expect(own(resized(box(0, 0, 100, 50), [1, 0], [-500 * EMU, 0]))).toEqual([0, 0, 8, 50]);
  });
  it("stretches what is inside, also what lies on its side", () => {
    expect(own(within(box(0, 0, 100, 40, 90), px(0, 0, 200, 200) as Bounds, px(0, 0, 200, 400) as Bounds)).slice(2)).toEqual([200, 40]);
  });
});
describe("snapping and lining up", () => {
  const slide = px(0, 0, 1280, 720) as Bounds;
  it("goes to the nearest line and says which", () => {
    const { by, guides } = snap(px(96, 300, 196, 400) as Bounds, [px(100, 10, 330, 60) as Bounds], 6 * EMU);
    expect(by).toEqual([4 * EMU, 0]);
    expect(guides).toEqual([{ at: 100 * EMU, from: 10 * EMU, to: 400 * EMU, across: false }]);
    expect(snap(px(90, 300, 189, 400) as Bounds, [px(100, 10, 300, 60) as Bounds], 6 * EMU).by).toEqual([0, 0]);
  });
  it("lines one up with the slide, and several with each other", () => {
    const shape = (id: number, ...at: [number, number, number, number]) => ({ id, nth: 0, ...box(...at) });
    expect(aligned([shape(1, 0, 0, 100, 100)], "centre", slide)).toEqual([{ id: 1, nth: 0, dx: 590 * EMU, dy: 0 }]);
    expect(aligned([shape(1, 0, 0, 100, 100), shape(2, 50, 200, 20, 20)], "right", slide)).toEqual([{ id: 2, nth: 0, dx: 30 * EMU, dy: 0 }]);
    expect(distributed([shape(1, 0, 0, 10, 10), shape(3, 90, 0, 10, 10), shape(2, 20, 0, 20, 10)], 0)).toEqual([{ id: 2, nth: 0, dx: 20 * EMU, dy: 0 }]);
  });
  it("turns by steps, and stops at the straight ones", () => {
    expect([turnedTo(52, true), turnedTo(88, false), turnedTo(-20, false), turnedTo(359, false)]).toEqual([45, 90, 340, 0]);
  });
  it("finds where to join", () => {
    const shape = { id: 7, nth: 0, sites: [[0, 0], px(100, 0)] } as unknown as ShapeInfo;
    expect(nearest([shape], px(95, 3) as [number, number], 14 * EMU)).toEqual({ x: 100 * EMU, y: 0, to: { id: 7, nth: 0, site: 1 } });
    expect(nearest([shape], px(50, 3) as [number, number], 14 * EMU)).toBeNull();
  });
});
