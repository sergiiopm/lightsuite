import { describe, expect, it } from "vitest";
import { parseLatex } from "@/features/equation/latex";
import { PALETTE, nextGap, writePiece } from "@/features/math/palette";

describe("palette", () => {
  it("only has pieces the parser understands", () => {
    for (const piece of Object.values(PALETTE).flat()) expect([piece.snippet, parseLatex("sample" in piece && piece.sample ? piece.sample : piece.snippet).error]).toEqual([piece.snippet, null]);
  });
  it("goes to the first gap and puts the selection in it", () => {
    const frac = { snippet: "\\frac{}{}" };
    expect(writePiece({ source: "a+", from: 2, to: 2 }, frac)).toEqual({ source: "a+\\frac{}{}", from: 8, to: 8 });
    expect(writePiece({ source: "x+1", from: 0, to: 3 }, frac)).toEqual({ source: "\\frac{x+1}{}", from: 11, to: 11 });
    expect(writePiece({ source: "x", from: 1, to: 1 }, { snippet: "{}^{}" })).toEqual({ source: "x^{}", from: 3, to: 3 });
    expect(nextGap("\\frac{a}{}", 0)).toBe(9);
    expect(nextGap("abc", 0)).toBe(-1);
  });
});
