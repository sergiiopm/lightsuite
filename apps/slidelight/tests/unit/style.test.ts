import { expect, test } from "vitest";
import type { Run, Style, Styled } from "~/app/model";
import { seen, themeColors } from "~/format/colors";
import { copyLetters, lettersOf, piecesOf, PLAIN, placesOf, sizeSeen, stepSize, summary, type Taken } from "~/format/style";

const taken = (runs: Run[], index = 0, base: Partial<Style> = {}, id = 7): Taken => {
  const pieces = piecesOf(runs);
  return { para: { id, nth: 0, para: index, base: { ...PLAIN, ...base }, align: "l", list: "none", level: 0, spacing: 1, before: 0, after: 0, runs } as unknown as Styled, index, pieces, all: true };
};

test("sizes go by the steps of PowerPoint", () => {
  expect([18, 19, 96, 104, 7].map((size) => stepSize(size, 1))).toEqual([20, 20, 100, 110, 8]);
  expect([18, 19, 100, 110, 8, 1].map((size) => stepSize(size, -1))).toEqual([16, 18, 96, 100, 7, 1]);
});
test("what is mixed is said by nobody", () => {
  const now = summary([taken([{ text: "a", bold: true }, { text: "b" }])]);
  expect([now.bold, now.italic, now.size, now.color]).toEqual([null, false, 18, ""]);
  // An empty line among others says nothing.
  expect(summary([taken([{ text: "a" }], 0, { size: 30 }), taken([], 1)]).size).toBe(30);
  expect(summary([{ ...taken([], 0, { size: 24 }), pieces: [{ wear: { bold: false, italic: false, look: null }, from: 0, to: 0 }] }]).size).toBe(24);
});
test("a text that shrinks says what is seen, in whole points", () => {
  const line = taken([{ text: "a" }], 0, { size: 32, scale: 0.475 });
  expect(summary([line]).size).toBe(15);
  expect(sizeSeen({ ...PLAIN, size: 38.6 })).toBe(38.6);
});
test("what the place puts on has to be taken off aloud", () => {
  expect(lettersOf({ ...PLAIN, bold: true }, {}, () => ({ bold: false }))).toEqual({ bold: false, given: ["bold"] });
  expect(lettersOf(PLAIN, { bold: true }, () => ({ bold: false }))).toEqual({ bold: false });
  expect(lettersOf({ ...PLAIN, bold: true }, {}, () => ({ bold: true }))).toEqual({ bold: true });
});
test("a change is said in the fewest words", () => {
  const lines = [taken([{ text: "ab", bold: true }, { text: "c" }]), taken([{ text: "d" }], 1)];
  expect(placesOf(256, lines, true, () => ({ size: 20 }))).toEqual([{ slide: 256, id: 7, nth: 0, letters: { size: 20 } }]);
  expect(placesOf(256, lines, false, () => ({ size: 20 }))).toEqual([{ slide: 256, id: 7, nth: 0, para: 0, letters: { size: 20 } }, { slide: 256, id: 7, nth: 0, para: 1, letters: { size: 20 } }]);
  expect(placesOf(256, [lines[0]], true, ({ bold }) => ({ size: bold ? 1 : 2 }))).toEqual([
    { slide: 256, id: 7, nth: 0, para: 0, from: 0, to: 2, letters: { size: 1 } }, { slide: 256, id: 7, nth: 0, para: 0, from: 2, to: 3, letters: { size: 2 } },
  ]);
});
test("a copied look says only what the other place would change", () => {
  const wear = { bold: true, italic: false, look: null };
  const change = copyLetters({ ...PLAIN, bold: true, size: 40 }, wear);
  expect(change(PLAIN, PLAIN)).toEqual({ wear, size: 40 });
  expect(change(PLAIN, { ...PLAIN, size: 40 })).toEqual({ wear });
});
test("colors of the theme are seen as PowerPoint shows them", () => {
  const names = new Map([["accent1", "4472C4"], ["bg1", "FFFFFF"], ["tx1", "000000"]]);
  expect(seen("accent1", names)).toBe("4472C4");
  // Those of PowerPoint for the theme of Office: "lighter 40 %" and "darker 25 %".
  expect(seen("accent1 60000 40000", names)).toBe("8FAADC");
  expect(seen("accent1 75000", names)).toBe("2F5597");
  expect(seen("accent9", names)).toBeNull();
  const rows = themeColors(names);
  expect(rows[0]).toEqual(["bg1", "tx1", "accent1"]);
  expect(rows[1].map((color) => seen(color, names))).toEqual(["F2F2F2", "808080", "DAE3F3"]);
});
