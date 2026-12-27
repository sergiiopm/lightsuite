import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "@/app/i18n";
import type { FormatKind, SheetMeta } from "@/engine/contract";
import { MAX_COLS, MAX_ROWS, type CellRange } from "@/engine/types";
import { KINDS, PRESETS, describe as inWords, draftOf, newKind, plainNumber, prepare, presetOf, rangesText, readRanges, touches, usualLimits, withColors, type Draft, type KindName } from "@/formats/model";
import { EN_US, ES_ES } from "@/lib/locale";

const sheets = [{ id: 1, name: "Hoja1" }, { id: 2, name: "Mi; hoja" }] as unknown as SheetMeta[];
const range = (r0: number, c0: number, r1: number, c1: number): CellRange => ({ r0, c0, r1, c1 });
const draft = (kind: FormatKind, cells = "A1:A10"): Draft => ({ cells, kind, look: PRESETS.red, stop: true });
const read = (kind: FormatKind, cells?: string, locale = ES_ES) => prepare(draft(kind, cells), sheets, 1, locale);
const cell = (...values: string[]): FormatKind => ({ type: "cell", operator: values.length === 2 ? "between" : "equal", values });

afterEach(() => setLanguage("es"));

describe("cells of a conditional format", () => {
  it("writes and reads areas, whole columns and whole rows", () => {
    const ranges = [range(0, 0, 9, 0), range(2, 2, 2, 2), range(0, 1, MAX_ROWS - 1, 2), range(4, 0, 5, MAX_COLS - 1)];
    expect(rangesText(ranges, ES_ES)).toBe("A1:A10; C3; B:C; 5:6");
    expect(rangesText(ranges, EN_US)).toBe("A1:A10, C3, B:C, 5:6");
    expect(readRanges("A1:A10; C3, $B:$C ;5:6", sheets, 1)).toEqual(ranges);
    expect(readRanges("=$A$1:$A$10", sheets, 1)).toEqual([ranges[0]]);
  });

  it("takes no cells of other sheets, and nothing that is not cells", () => {
    expect(readRanges("Hoja1!A1", sheets, 1)).toEqual([range(0, 0, 0, 0)]);
    expect(readRanges("'Mi; hoja'!A1", sheets, 2)).toEqual([range(0, 0, 0, 0)]);
    for (const wrong of ["'Mi; hoja'!A1", "", "A1;", "hola", "A0", "XFE1"]) expect(readRanges(wrong, sheets, 1), wrong).toBeNull();
    expect(read(cell("1"), "hola").errors).toEqual({ cells: "Escribe celdas de esta hoja, como A1:A10; C1:C10." });
  });

  it("knows which rules touch the selection", () => {
    const rule = { ranges: [range(0, 0, 9, 0), range(20, 3, 30, 3)], kind: newKind("blank"), stop: false, look: {} };
    expect(touches(rule, [range(9, 0, 12, 5)])).toBe(true);
    expect(touches(rule, [range(10, 0, 19, 5)])).toBe(false);
  });
});

describe("a conditional format that is written", () => {
  it("is given to the engine with its formulas in English", () => {
    expect(read(cell("=SUMA(A1;2,5)")).rule?.kind).toEqual(cell("=SUM(A1,2.5)"));
    expect(read(cell("=SUM(A1,2.5)"), undefined, EN_US).rule?.kind).toEqual(cell("=SUM(A1,2.5)"));
    // The equals sign can be left out only where nothing else than a formula goes.
    expect(read({ type: "formula", formula: "Y($A1>2;VERDADERO)" }).rule?.kind).toEqual({ type: "formula", formula: "=AND($A1>2,TRUE)" });
    expect(read(cell("SUMA(A1)")).rule?.kind).toEqual(cell("SUMA(A1)"));
    expect(draftOf(read(cell("=SUMA(A1;2,5)")).rule!, ES_ES).kind).toEqual(cell("=SUMA(A1;2,5)"));
  });

  it("does not call wrong what is still to be written", () => {
    expect(read(cell(""))).toEqual({ errors: { value0: "Falta el valor." }, missing: true });
    expect(read(cell("1", ""))).toEqual({ errors: { value1: "Falta el valor." }, missing: true });
    expect(read({ type: "text", operator: "contains", value: " " }).rule).toBeDefined();
    expect(read({ type: "formula", formula: "=" })).toMatchObject({ missing: true });
  });

  it("says in its field what is wrong", () => {
    expect(read(cell("5", "=SUMA(")).errors).toHaveProperty("value1");
    expect(read(cell("5", "2,5"))).toEqual({ errors: { value0: "El mínimo es mayor que el máximo." }, missing: false });
    expect(read(cell("2,5", "5")).rule).toBeDefined();
    const [low, middle, high] = withColors(["#000000", "#111111", "#222222"]);
    const at = (kind: "num" | "percent", value: string) => ({ kind, value, above: false });
    expect(read({ type: "scale", stops: [{ ...low, limit: at("num", "10") }, { ...middle, limit: at("num", "2") }, high] }).errors).toHaveProperty("value0");
    expect(read({ type: "scale", stops: [{ ...low, limit: at("num", "90") }, { ...middle, limit: at("percent", "2") }, high] }).rule).toBeDefined();
    expect(read({ ...newKind("icons"), limits: [at("percent", "60"), at("percent", "40")] } as FormatKind).errors).toHaveProperty("value1");
  });

  it("keeps the format and the stop only for the kinds that have them", () => {
    expect(read(newKind("scale")).rule).toMatchObject({ look: {}, stop: false });
    expect(read(newKind("blank")).rule).toMatchObject({ look: PRESETS.red, stop: true });
  });

  it("can be accepted as each kind is offered, once its values are written", () => {
    const asks = (Object.keys(KINDS) as KindName[]).filter((name) => !read(newKind(name)).rule);
    expect(asks).toEqual(["cell", "text", "formula"]);
  });
});

it("reads numbers as they are typed", () => {
  expect(["1.234,5", "-3", "1e3", "x", "", "01/02/2026"].map((text) => plainNumber(text, ES_ES))).toEqual([1234.5, -3, 1000, null, null, null]);
});

it("knows the usual formats, and the limits of each set of icons", () => {
  expect(presetOf({ color: "#9C0006", fill: "#FFC7CE" })).toBe("red");
  expect(presetOf({ fill: "#ffc7ce", bold: true })).toBeNull();
  expect(usualLimits("3Flags").map(({ value }) => value)).toEqual(["33", "67"]);
  expect(usualLimits("5Rating").map(({ value }) => value)).toEqual(["20", "40", "60", "80"]);
  // Going to three colors and back keeps what was written in the ends.
  const stops = withColors(["#ffffff", "#000000"]).map((stop, i) => ({ ...stop, limit: { kind: "num" as const, value: String(i), above: false } }));
  expect(withColors(["#000000", "#111111", "#222222"], stops).map(({ limit }) => limit.value)).toEqual(["0", "50", "1"]);
});

it("says a rule in both languages", () => {
  const words = () => [cell("2", "=SUM(A1,1)"), newKind("top"), { type: "text", operator: "beginsWith", value: "a" } as FormatKind, { type: "other", name: "x" } as FormatKind];
  expect(words().map((kind) => inWords(kind, ES_ES))).toEqual(["Entre 2 y =SUMA(A1;1)", "Los 10 más altos", 'Empieza por "a"', "Regla no reconocida"]);
  setLanguage("en");
  expect(words().map((kind) => inWords(kind, EN_US))).toEqual(["Between 2 and =SUM(A1,1)", "The 10 highest", 'Begins with "a"', "Unknown rule"]);
});
