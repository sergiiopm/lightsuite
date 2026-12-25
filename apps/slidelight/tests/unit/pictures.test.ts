import { describe, expect, test } from "vitest";
import type { Crop } from "~/app/model";
import { cropOf, fitted, framingOf, moved, zoomed } from "~/looks/crop";
import { isPicture, orientation } from "~/looks/images";

const near = (found: readonly number[], expected: readonly number[]) => found.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 6));
const list = ({ x, y, w, h }: ReturnType<typeof framingOf>) => [x, y, w, h];

describe("framing", () => {
  test.each<[string, Crop]>([["cut on every side", [0.1, 0.2, 0.3, 0.1]], ["with air", [-0.2, -0.1, -0.2, -0.1]], ["whole", [0, 0, 0, 0]]])("%s, there and back", (_name, crop) => near(cropOf(framingOf(crop)), crop));
  test("fills the place, or is seen whole", () => {
    near(list(fitted(2, 1, false)), [-0.5, 0, 2, 1]);
    near(list(fitted(0.5, 1, false)), [0, -0.5, 1, 2]);
    near(list(fitted(2, 1, true)), [0.07, 0.285, 0.86, 0.43]);
  });
  test("moving leaves no hole", () => {
    near(list(moved(fitted(2, 1, false), 5, 5)), [0, 0, 2, 1]);
    near(list(moved(fitted(2, 1, false), -5, 0)), [-1, 0, 2, 1]);
  });
  test("grows around the middle", () => near(list(zoomed({ x: 0, y: 0, w: 1, h: 1 }, 2)), [-0.5, -0.5, 2, 2]));
});

/** The start of a JPEG whose Exif has only the orientation. */
function camera(turn: number, little: boolean): Uint8Array {
  const bytes = new Uint8Array(60);
  const view = new DataView(bytes.buffer);
  bytes.set([0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  view.setUint16(12, little ? 0x4949 : 0x4d4d);
  view.setUint16(14, 42, little);
  view.setUint32(16, 8, little);
  view.setUint16(20, 1, little);
  view.setUint16(22, 0x0112, little);
  view.setUint16(24, 3, little);
  view.setUint32(26, 1, little);
  view.setUint16(30, turn, little);
  return bytes;
}
test("the turn of a camera is read in both byte orders", () => {
  expect(orientation(camera(6, true))).toBe(6);
  expect(orientation(camera(8, false))).toBe(8);
  expect(orientation(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, 0]))).toBe(1);
  expect(orientation(camera(6, true).subarray(0, 21))).toBe(1);
});
test("pictures are told by type or by name", () => {
  expect(isPicture(new File([], "a.JPG"))).toBe(true);
  expect(isPicture(new File([], "a", { type: "image/webp" }))).toBe(true);
  expect(isPicture(new File([], "deck.pptx"))).toBe(false);
});
