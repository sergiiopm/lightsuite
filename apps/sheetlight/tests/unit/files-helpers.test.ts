import { describe, expect, it } from "vitest";

import { AUTO_CSV_OPTIONS, csvSaveOptions, describeCsvOptions } from "@/files/csv";
import type { DocumentInfo } from "@/engine/contract";
import { EN_US, ES_ES, setCurrentLocale } from "@/lib/locale";
import { describeWarning, summarizeFidelity } from "@/files/fidelity";

describe("csv options", () => {
  it("describes detected and automatic options in Spanish", () => {
    expect(describeCsvOptions({ delimiter: ";", encoding: "windows-1252", decimal: "," })).toBe(
      "Punto y coma (;) · Europeo occidental (Windows-1252) · Coma (1.234,56)",
    );
    expect(describeCsvOptions(AUTO_CSV_OPTIONS)).toContain("Detectar automáticamente");
  });

  it("saves a CSV as it was read, and anything else with the delimiter of the settings", () => {
    const info = { csv: { delimiter: ",", encoding: "utf-8", decimal: "." } } as DocumentInfo;
    expect(csvSaveOptions(info, ";")).toBeUndefined();
    expect(csvSaveOptions({ ...info, csv: null }, ";")).toEqual({ delimiter: ";", decimal: "," });
  });

  it("without a delimiter, one with those of the region", () => {
    const info = { csv: null } as DocumentInfo;
    expect(csvSaveOptions(info, null)).toEqual({ delimiter: ";", decimal: "," });
    setCurrentLocale(EN_US);
    expect(csvSaveOptions(info, null)).toEqual({ delimiter: ",", decimal: "." });
    setCurrentLocale(ES_ES);
  });
});

describe("fidelity", () => {
  it("summarizes warnings by what happens on save", () => {
    const summary = summarizeFidelity([
      { feature: "charts", count: 2, onSave: "preserved" },
      { feature: "autoFilter", count: 1, onSave: "editable" },
      { feature: "pivotTables", count: 1, onSave: "lost" },
      { feature: "macros", count: 1, onSave: "lost" },
    ]);
    expect(summary.preserved).toEqual(["2 gráficos"]);
    expect(summary.editable).toEqual(["1 autofiltro"]);
    expect(summary.message).toBe(
      "Este archivo contiene 1 tabla dinámica y macros que Sheetlight no admite y que se perderán al guardarlo.",
    );
    const images = summarizeFidelity([{ feature: "images", count: 1, onSave: "preserved" }]);
    expect([images.message, images.limits]).toEqual([null, null]);
    expect(summarizeFidelity([{ feature: "shapes", count: 2, onSave: "preserved" }, { feature: "pivotTables", count: 1, onSave: "preserved" }]).limits)
      .toBe("En este libro hay 2 formas que Sheetlight no muestra. Aquí no se puede editar ni actualizar 1 tabla dinámica. Al guardar no se pierde nada de eso.");
    expect(describeWarning({ feature: "comments", count: 1, onSave: "preserved" })).toBe("1 comentario");
  });

  it("says which results are not the ones of Excel", () => {
    const formulas = (count: number, onSave: "preserved" | "lost") => summarizeFidelity([{ feature: "formulas", count, onSave }]);
    expect(formulas(3, "preserved").message).toContain("3 fórmulas no dan aquí el mismo resultado que en Excel");
    expect(formulas(3, "preserved").preserved).toEqual([]);
    expect(formulas(1, "lost").message).toContain("Una fórmula se ha abierto como un valor fijo");
    expect(summarizeFidelity([{ feature: "formatting", count: 1, onSave: "lost" }]).message).toContain(".xls");
  });
});
