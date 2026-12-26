import { describe, expect, it } from "vitest";
import { likelyFunction, notHere, otherFunctions, readFormula, showFormula, shownWord } from "@/editor/language";
import EXCEL from "@/editor/excel-names.json";
import { argumentsOf } from "@/editor/limits";
import { EN_US, ES_ES, makeLocale, SPAIN, UNITED_STATES, type Locale } from "@/lib/locale";
import OF_EXCEL from "./excel-formulas.json";

/** Without the functions `TRUE()` and `FALSE()`: the engine keeps `TRUE` as one of them, so both are shown as `TRUE`. */
const FORMULAS = OF_EXCEL.filter(([english]) => !/\b(TRUE|FALSE)\(\)/.test(english));

/** Spanish functions with the region of the United States, as the Excel that wrote `excel-formulas.json`. */
const MIXED = makeLocale(UNITED_STATES, "es");
const ENGLISH_IN_SPAIN = makeLocale(SPAIN, "en");

const read = (text: string, locale: Locale = ES_ES, known?: ReadonlySet<string>): string => {
  const reading = readFormula(text, locale, known);
  return "formula" in reading ? reading.formula : `! ${reading.message.split("\n")[0]}`;
};
const wrong = (text: string, locale: Locale = ES_ES) => {
  const reading = readFormula(text, locale);
  if ("formula" in reading) throw new Error(`it was read: ${reading.formula}`);
  return { ...reading, part: text.slice(reading.start, reading.end) };
};

describe("formulas in the language of the functions", () => {
  it.each([
    ["=SUM(1,2)", "=SUMA(1;2)"],
    ['=IF(A1>1.5,"sí, 1.5","no")', '=SI(A1>1,5;"sí, 1.5";"no")'],
    ["=VLOOKUP(B2,Tabla1,3,FALSE)", "=BUSCARV(B2;Tabla1;3;FALSO)"],
    ["={1,2;3,4}", "={1\\2;3\\4}"],
    ["=SUM({1.5,-2;3,4},A1)", "=SUMA({1,5\\-2;3\\4};A1)"],
    ["=IFERROR(#N/A,TRUE)", "=SI.ERROR(#N/D;VERDADERO)"],
    ["=SUM((A1:A2,C1))", "=SUMA((A1:A2;C1))"],
    ["=ROWS(Ventas[[#Headers],[Importe, neto]])", "=FILAS(Ventas[[#Encabezados];[Importe, neto]])"],
    ["=SUM(Hoja1!#REF!)", "=SUMA(Hoja1!#¡REF!)"],
    ["=SUM(A1:A3 A2:B2)*2%", "=SUMA(A1:A3 A2:B2)*2%"],
    ["=LET(x,1.5,x*2)", "=LET(x;1,5;x*2)"],
    ["=1E-3+.5", "=1E-3+,5"],
  ])("%s is shown as %s, and read back", (english, spanish) => {
    expect(showFormula(english, ES_ES)).toBe(spanish);
    expect(read(spanish)).toBe(english);
  });

  it("shows the booleans that the engine keeps as functions as what they are", () => {
    expect(showFormula("=IF(TRUE(),1,FALSE())", ES_ES)).toBe("=SI(VERDADERO;1;FALSO)");
    expect(showFormula("=TRUE()", EN_US)).toBe("=TRUE");
    expect(showFormula("=ISTRUE()", EN_US)).toBe("=ISTRUE()");
  });

  it("keeps apart the marks of the region and the language of the functions", () => {
    const formula = "=IF(A1>1.5,SUM({1,2}),TRUE)";
    expect(showFormula(formula, MIXED)).toBe("=SI(A1>1.5,SUMA({1,2}),VERDADERO)");
    expect(showFormula(formula, ENGLISH_IN_SPAIN)).toBe("=IF(A1>1,5;SUM({1\\2});TRUE)");
    expect(showFormula(formula, EN_US)).toBe(formula);
    for (const locale of [MIXED, ENGLISH_IN_SPAIN, EN_US]) expect(read(showFormula(formula, locale), locale)).toBe(formula);
  });

  it("writes what Excel writes, for every formula of the test files", () => {
    expect(FORMULAS.length).toBeGreaterThan(400);
    // What Excel puts in front of a name that it does not know as a function of its own is not for the user.
    const different = FORMULAS.filter(([english, spanish]) => showFormula(english, MIXED) !== spanish);
    expect(different).toEqual([]);
  });

  it.each([["Spain", ES_ES], ["United States", MIXED], ["English in Spain", ENGLISH_IN_SPAIN]] as const)("reads back every formula of the test files (%s)", (_, locale) => {
    const different = FORMULAS.map(([english]) => [english, showFormula(english, locale), read(showFormula(english, locale), locale, otherFunctions(english))])
      .filter(([english, , back]) => back.toUpperCase() !== english.toUpperCase());
    expect(different).toEqual([]);
  });

  it("knows every function in both languages", () => {
    for (const [english, spanish] of Object.entries(EXCEL.functions)) {
      const [least = 1] = argumentsOf(english) ?? [];
      const given = Array(least).fill("A1");
      expect(read(`=${spanish}(${given.join(";")})`), spanish).toBe(`=${english}(${given.join()})`);
      expect(read(`=${english}(${given.join()})`, EN_US), english).toBe(`=${english}(${given.join()})`);
    }
  });
});

describe("what is typed in English", () => {
  it.each([
    ["=SUM(A1,B1)", "=SUM(A1,B1)"],
    ["=SUM(1,2)", "=SUM(1,2)"],
    ["=VLOOKUP(A1,B1:C9,2,FALSE)", "=VLOOKUP(A1,B1:C9,2,FALSE)"],
    ["=SUM(A1;A2)", "=SUM(A1,A2)"],
    ["=A1*1.21", "=A1*1.21"],
    ["=IF(A1>1.5,TRUE,FALSE)", "=IF(A1>1.5,TRUE,FALSE)"],
    ["=SUMA(A1,A2)", "=SUM(A1,A2)"],
    ["={1,2;3.5,4}", "={1,2;3.5,4}"],
  ])("%s is understood", (typed, english) => expect(read(typed)).toBe(english));

  it("means the Spanish thing when it can be read in both ways", () => {
    expect(read("=MAX(1,2)")).toBe("=MAX(1.2)");
    expect(read("=A1*1,5")).toBe("=A1*1.5");
    // A Spanish name that is another function in English.
    expect(read("=DECIMAL(A1;2)")).toBe("=FIXED(A1,2)");
    expect(read("=DECIMAL(A1,2)", EN_US)).toBe("=DECIMAL(A1,2)");
  });

  it("works the other way round with settings in English", () => {
    expect(read("=SUMA(A1;A2)", EN_US)).toBe("=SUM(A1,A2)");
    expect(read("=SI(A1>1,5;VERDADERO;FALSO)", EN_US)).toBe("=IF(A1>1.5,TRUE,FALSE)");
    expect(read("=SUMA(1;2)", MIXED)).toBe("=SUM(1,2)");
  });
});

describe("what is not understood", () => {
  it("says which name does not exist, and offers the likely one", () => {
    expect(wrong("=1+SUMAA(A1;2)")).toMatchObject({ part: "SUMAA", instead: "SUMA", message: "No hay ninguna función que se llame SUMAA.\n\n¿Querías decir SUMA?" });
    expect(wrong("=BSUCARV(A1;B:C;2;0)").instead).toBe("BUSCARV");
    expect(wrong("=DÍA(A1)").instead).toBe("DIA");
    expect(wrong("=VLOKUP(A1;B:C;2;0)").instead).toBe("BUSCARV");
    expect(wrong("=VLOKUP(A1,B:C,2,0)", EN_US).instead).toBe("VLOOKUP");
    expect(likelyFunction("PRESUPUESTO", "es")).toBeNull();
    expect(wrong("=PRESUPUESTO(A1)").instead).toBeUndefined();
  });

  it.each([
    ["=A1+", "+", /Falta algo detrás de \+/],
    ["=SUMA(A1+)", "+", /Falta algo detrás de \+/],
    ["=*2", "*", /Falta algo delante de \*/],
    ["=A1**2", "*", /Falta algo detrás de \*/],
    ["=SUMA(A1))", ")", /Sobra un \)/],
    ["=1 2", "2", /Falta algo delante de 2/],
    ["=SUMA(A1 5)", "5", /Falta algo delante de 5/],
    ["=1;2", ";", /El separador ; solo va dentro de una función/],
    ["=A1+¿", "¿", /No se entiende ¿/],
    ["=", "=", /Hay un problema con esta fórmula/],
  ])("%s points at %s", (text, part, message) => {
    expect(wrong(text)).toMatchObject({ part });
    expect(wrong(text).message).toMatch(message);
  });

  it.each(["=SUM(A1:A3)", "=-A1", "=A1*-2", "=10%", "=A1 B1", "=SUM(Tabla1[Uno dos] Tabla1[#Data])", "=TODAY()", "={1,2;3,4}", "=IF(A1,,1)", '=""', "=+A1", "=SUM(Uno:Dos!A1)", "=Hoja1!Total", "='Mi hoja'!Total*2", "=[@Precio]*2"])(
    "%s is right",
    (formula) => expect(read(formula, EN_US)).toBe(formula),
  );

  it("takes the functions that the cell already had, and those of LET", () => {
    expect(read("=MACRO1(1,5;2)", ES_ES, otherFunctions("=MACRO1(1.5,2)"))).toBe("=MACRO1(1.5,2)");
    expect(read("=LET(doble;LAMBDA(x;x*2);doble(3))")).toBe("=LET(doble,LAMBDA(x,x*2),doble(3))");
  });
});

it("knows the references that are not calculated here", () => {
  const part = (formula: string) => { const found = notHere(formula); return found && formula.slice(found.start, found.end); };
  expect(["=SUMA(Ene:Dic!A1)", "=SUMA('Ene 25:Dic 25'!A1)", "=[Libro.xlsx]Hoja1!A1", "='C:\\Datos\\[Mi libro.xlsx]Hoja 1'!A1*2", "=[1]Hoja1!$A$1"].map(part))
    .toEqual(["Ene:Dic!", "'Ene 25:Dic 25'!", "[Libro.xlsx]Hoja1!", "'C:\\Datos\\[Mi libro.xlsx]Hoja 1'!", "[1]Hoja1!"]);
  expect(["=A1:Hoja1!B2", "=Hoja1!A1:Hoja1!B2", "=SUMA(Tabla1[Total])+Hoja1!A1", "=[@Precio]*Hoja1!B2", '="Ene:Dic!A1"', "=SUMA('Mi hoja'!A1:B2)", "=Tabla1[[#Todo];[Uno]]+Hoja1!A1", "=$A$1:Hoja1!B2"].map(part))
    .toEqual(Array(8).fill(null));
});

it("says errors and booleans as Excel", () => {
  expect(["#N/A", "#DIV/0!", "TRUE"].map((word) => shownWord(word, "es"))).toEqual(["#N/D", "#¡DIV/0!", "VERDADERO"]);
  expect(shownWord("#N/A", "en")).toBe("#N/A");
});
