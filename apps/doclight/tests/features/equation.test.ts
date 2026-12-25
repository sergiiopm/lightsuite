// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { parseLatex, toLatex } from "@/features/equation/latex";
import { fromOmml, toOmml } from "@/features/equation/omml";
import { ommlToMathml } from "@/editor/core";

const SAMPLES = [
  "x=\\frac{-b\\pm \\sqrt{b^2-4ac}}{2a}",
  "\\sum_{i=1}^n{i^2}=\\frac{n(n+1)(2n+1)}{6}",
  "\\int_0^{\\infty }{e^{-x^2}dx}",
  "\\lim_{x\\to 0}{\\frac{\\sin{x}}{x}}=1",
  "\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}",
  "f(x)=\\begin{cases}0 & x<0 \\\\ 1 & x\\geq 0\\end{cases}",
  "\\sqrt[3]{x}+\\overline{AB}+\\vec{v}",
  "\\left\\lfloor \\frac{a}{b} \\right\\rfloor ",
  "\\binom{n}{k}", "\\mathbb{R}^n", "\\underbrace{a+b}_{\\text{dos sumas}}", "x_i^2",
  "\\mathbf{xy1}+\\mathbf{\\alpha }", "\\mathbb{RCN1}", "\\mathcal{LFA}", "\\mathfrak{gC}", "\\ell +\\Re +\\Im ", "\\boldsymbol{x+y}=z",
  "\\mathsf{A1}\\mathsfit{b}\\mathbfsf{C}\\mathbfsfit{d}\\mathtt{e2}\\mathbfcal{F}\\mathbffrak{g}", "\\mathrm{d}x+\\mathrm{kg}",
];

const word = (text: string, format: string) => `<m:r><m:rPr>${format}</m:rPr><m:t>${text}</m:t></m:r>`;
const scr = (name: string, sty = "p") => `<m:scr m:val="${name}"/><m:sty m:val="${sty}"/>`;

describe("alphabets as Word stores them", () => {
  it.each([
    ["R", scr("double-struck"), "\\mathbb{R}"], ["LF", scr("script"), "\\mathcal{LF}"], ["g", scr("fraktur"), "\\mathfrak{g}"],
    ["l", scr("script"), "\\ell"], ["R", scr("fraktur"), "\\Re"], ["I", scr("fraktur"), "\\Im"],
    ["xy1", '<m:sty m:val="b"/>', "\\mathbf{xy1}"], ["x", '<m:sty m:val="bi"/>', "\\boldsymbol{x}"],
    ["x+y", '<m:sty m:val="bi"/>', "\\boldsymbol{x+y}"], ["α", '<m:sty m:val="b"/>', "\\mathbf{\\alpha }"],
    ["B", scr("script", "b"), "\\mathbfcal{B}"], ["B", scr("double-struck", "b"), "\\mathbb{B}"], ["a", '<m:scr m:val="sans-serif"/>', "\\mathsfit{a}"],
    ["d", '<m:sty m:val="p"/>', "\\mathrm{d}"], ["2+", '<m:sty m:val="p"/>', "2+"], ["f", '<m:sty m:val="i"/>', "f"],
  ])("%s with %s", (text, format, latex) => {
    expect(toLatex(fromOmml(`<m:oMath>${word(text, format)}</m:oMath>`)).latex).toBe(latex);
  });

  it("writes plain letters and the alphabet as a property", () => {
    const omml = toOmml(parseLatex("a\\mathbf{xy1}\\mathbb{R}").row, false).replace(/<w:rPr>.*?<\/w:rPr>| xml:space="preserve"/g, "");
    expect(omml).toBe(`<m:oMath><m:r><m:t>a</m:t></m:r>${word("xy1", '<m:sty m:val="b"/>')}${word("R", scr("double-struck"))}</m:oMath>`);
  });
});

describe("LaTeX", () => {
  it.each(SAMPLES)("%s survives the trip through Office Math", (source) => {
    const parsed = parseLatex(source);
    expect(parsed.error).toBeNull();
    const omml = toOmml(parsed.row, true);
    const back = toLatex(fromOmml(omml));
    expect(back.raw).toEqual([]);
    expect(toOmml(parseLatex(back.latex).row, true)).toBe(omml);
    expect(ommlToMathml(omml, true)).toMatch(/^<math.+<\/math>$/s);
  });

  it("writes what a person would write", () => {
    const again = (source: string) => toLatex(parseLatex(source).row).latex;
    expect(again("x = {-b} \\over")).toContain("x=-b");
    expect(again("a_1+\\alpha x")).toBe("a_1+\\alpha x");
    expect(again("\\sin x")).toBe("\\sin{x}");
    expect(again("a=1 \\\\ b=2")).toBe("a=1 \\\\\nb=2");
  });

  it("stops the operand of a sum at the next term", () => {
    const { row } = parseLatex("\\sum_i a_i + b");
    expect(row[0]).toMatchObject({ t: "nary", e: [{ t: "script" }] });
    expect(row[1]).toEqual({ t: "run", text: "+b" });
    expect(parseLatex("\\sum (a+b) + c").row[0]).toMatchObject({ e: [{ t: "run", text: "(a+b)" }] });
  });

  it("reports the first problem and keeps the rest", () => {
    expect(parseLatex("\\frca{1}{2}").error).toEqual({ kind: "unknown", text: "\\frca", at: 0 });
    expect(parseLatex("\\sqrt{x").error).toMatchObject({ kind: "unclosed", text: "{" });
    expect(parseLatex("a}b")).toMatchObject({ error: { kind: "unexpected" }, row: [{ text: "ab" }] });
    for (const broken of ["^", "_", "x^", "\\frac", "\\left(", "\\begin{pmatrix}a&", "\\", "{{", "&&", "\\right)", "\\end{x}", "\\sum", "\\sin(", "\\middle|"]) {
      expect(() => toOmml(parseLatex(broken).row, false)).not.toThrow();
    }
  });

  it("keeps Office Math without a LaTeX form", () => {
    const pre = '<m:oMath><m:sPre><m:sub><m:r><m:t>1</m:t></m:r></m:sub><m:sup/><m:e><m:r><m:t>H</m:t></m:r></m:e></m:sPre></m:oMath>';
    const { latex, raw } = toLatex(fromOmml(pre));
    expect(latex).toBe("\\ooxml{1}");
    expect(toOmml(parseLatex(latex, raw).row, false)).toContain("<m:sPre>");
  });
});
