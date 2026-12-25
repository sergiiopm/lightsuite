import { expect, test } from "vitest";
import type { Read, Verdict } from "~/app/model";
import { repeated, worth } from "~/reading/worth";

const slides = (good: number, acceptable: number, poor: number): Verdict[] => [...Array(good).fill("good"), ...Array(acceptable).fill("acceptable"), ...Array(poor).fill("poor")];

test("a deck is read as a script when most of it comes out well", () => {
  expect(worth(slides(18, 0, 2), 20, true)).toBe(true);
  expect(worth(slides(10, 10, 0), 20, true)).toBe(true);
  expect(worth(slides(17, 0, 3), 20, true)).toBe(false);
  expect(worth(slides(9, 11, 0), 20, true)).toBe(false);
  expect(worth(slides(1, 0, 0), 1, true)).toBe(true);
  expect(worth([], 0, true)).toBe(false);
});
test("it is known as soon as it cannot change", () => {
  expect(worth(slides(0, 0, 3), 20, false)).toBe(false);
  expect(worth(slides(0, 11, 0), 20, false)).toBe(false);
  expect(worth(slides(16, 0, 0), 20, false)).toBe(null);
  // One that could not be read decides nothing in its favour.
  expect(worth(slides(18, 0, 0), 20, true)).toBe(false);
});
test("a footer typed by hand in each slide is not a line", () => {
  const slide = (...said: string[]): Read => ({ verdict: "good", title: [], lines: said.map((text) => ({ para: 0, level: 0, text })), things: [], labels: 0 });
  expect([...repeated([slide("Uno", "2025"), slide("Dos", "2025"), slide("Tres", "2025"), slide("Uno"), slide("Uno", "2025")])]).toEqual(["2025"]);
  // Of a short deck nobody can tell.
  expect([...repeated([slide("Sí"), slide("Sí")])]).toEqual([]);
});
