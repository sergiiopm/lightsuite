import { describe, expect, it } from "vitest";
import EXCEL from "@/editor/excel-names.json";
import COUNTS from "@/editor/excel-counts.json";
import { FUNCTIONS } from "@/editor/functions";
import { argumentsOf, MAX_CELL, refuseLong, takes } from "@/editor/limits";
import { readFormula, showFormula } from "@/editor/language";
import { EN_US, ES_ES } from "@/lib/locale";
import OF_EXCEL from "./excel-formulas.json";

const said = (text: string, locale = ES_ES): string => {
  const reading = readFormula(text, locale);
  return "formula" in reading ? "" : `${text.slice(reading.start, reading.end)}: ${reading.message.split("\n")[0]}`;
};

describe("what Excel does not let anybody write", () => {
  it.each([
    "=SUMA()", "=SI()", "=BUSCARV(A1)", "=REDONDEAR(1)", "=HOY(1)", "=CONTAR.SI(A1:A3)", "=SI(1;2;3;4)", "=ABS(1;2)", "=PROMEDIO()",
    "=LET(x;1)", "=SI.ERROR(1)", "=FILTRAR(A1:A3)", "=BUSCARX(1;A1:A2)", "=INDICE(A1:A3)", "=1+SUMA(A1;ABS( ))", "=SUMAR.SI.CONJUNTO(A1;B1;C1;D1)",
    "=ORDENARPOR(A1;B1;C1;D1)", "=REDUCE(A1:A3;LAMBDA(a;b;a+b))", `=SUMA(${"1;".repeat(255)}1)`, `="${"a".repeat(256)}"`, `=1${"+1".repeat(4096)}`,
  ])("%s", (formula) => expect(said(formula)).not.toBe(""));

  it("says what is wrong, and where", () => {
    expect(said("=1+SUMA()")).toBe("SUMA: A SUMA le faltan argumentos. Necesita al menos 1.");
    expect(said("=si(1;2;3;4)")).toBe("si: SI tiene demasiados argumentos. Admite 3 como máximo.");
    expect(said("=HOY(1)")).toBe("HOY: HOY no lleva argumentos.");
    expect(said("=SI.CONJUNTO(A1;1;A2)")).toBe("SI.CONJUNTO: A SI.CONJUNTO le falta o le sobra un argumento, porque van por parejas.");
    expect(said(`=A1&"${"x".repeat(300)}"`)).toMatch(/255 caracteres como máximo/);
  });

  it.each([
    "=SUMA(;)", "=SI(A1;;)", "=SUMA((A1;B1;C1))", "=ABS(SUMA(1;2;3))", "=SUMA({1\\2;3\\4})", "=HOY( )", "=LET(ABSX;1;ABSX)", "=LAMBDA(x;x+1)(3)",
    "=LET(f;LAMBDA(a;b;a+b);f(1;2))", "=ORDENARPOR(A1;B1)", "=ORDENARPOR(A1;B1;1)", "=SUMA(Ventas[[#Encabezados];[Importe]])", `="${"a".repeat(255)}"`,
    `="${'""'.repeat(255)}"`, `=SUMA(${"1;".repeat(254)}1)`, `=1${"+1".repeat(4095)}`, "=FILA()", "=SI(A1=\"(;;\";1;2)", "=REDUCE(;A1:A3;LAMBDA(a;b;a+b))",
  ])("%s is right", (formula) => expect(said(formula)).toBe(""));

  it("takes every formula that Excel wrote in the test files", () => {
    const refused = OF_EXCEL.flatMap(([english]) => [ES_ES, EN_US].map((locale) => said(showFormula(english, locale), locale)));
    // Names of the workbook that are functions, which this test does not know.
    expect(refused.filter((one) => one && !/^\S+: (No hay ninguna función|There is no function)/.test(one))).toEqual([]);
  });

  it("takes each function with every number of arguments that Excel takes", () => {
    for (const [name, spanish] of Object.entries(EXCEL.functions)) {
      const count = argumentsOf(name);
      for (let given = 0; count && given < 12 && name in COUNTS; given += 1) {
        const formula = `=${spanish}(${Array(given).fill(name === "LET" ? "x" : "A1").join(";")})`;
        if (takes(count, given)) expect(said(formula), formula).toBe("");
        else expect(said(formula), formula).not.toBe("");
      }
    }
  });

  it("agrees with the help of the functions", () => {
    const wrong = FUNCTIONS.flatMap(({ name, args }) => {
      const count = argumentsOf(name);
      const least = args.filter(({ optional }) => !optional).length;
      const given = args.some(({ repeating }) => repeating) ? [least] : [least, args.length];
      return count ? given.filter((n) => !takes(count, n)).map((n) => `${name} ${n}, not ${count}`) : [];
    });
    expect(wrong).toEqual([]);
  });

  it("does not leave a cell longer than those of Excel", () => {
    const fits = "a".repeat(MAX_CELL);
    const target = { r0: 0, c0: 0, r1: 0, c1: 0 };
    const typed = (input: string) => () => refuseLong([{ type: "setCells", sheet: 1, cells: [{ row: 0, col: 0, input }] }]);
    const pasted = (text: string) => () => refuseLong([{ type: "paste", sheet: 1, target, source: { kind: "text", text }, mode: "all" }]);
    for (const right of [typed(fits), typed(`'${fits}`), pasted(`${fits}\t${fits}\n${fits}`), pasted(`"${fits.slice(9)}\n"\tb`), pasted("a\"b\n".repeat(20_000))]) expect(right).not.toThrow();
    for (const wrong of [typed(`${fits}a`), pasted(`b\t${fits}a\nc`), pasted(`"${"a\n".repeat(20_000)}"\tb`)]) expect(wrong).toThrow(/32\D?767/);
  });
});
