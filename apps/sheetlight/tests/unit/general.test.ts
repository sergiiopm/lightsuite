import { describe, expect, it } from "vitest";
import { shorterForms } from "@/grid/render/general";

const fit = (text: string, chars: number): string => {
  if (text.length <= chars) return text;
  for (const form of shorterForms(text)) if (form.length <= chars) return form;
  return "#".repeat(chars);
};

describe("a number with the General format in a narrow column", () => {
  // What Excel shows. Its column has room for that many digits, and a point or a sign is narrower than one.
  it.each([
    ["3.141592654", { 10: "3.14159265", 8: "3.141593", 7: "3.14159", 6: "3.1416", 5: "3.142", 4: "3.14", 3: "3.1", 2: "3" }],
    ["1234567.891", { 10: "1234567.89", 9: "1234567.9", 8: "1234568", 5: "1E+06", 4: "####" }],
    ["1.23457E+11", { 8: "1.23E+11", 7: "1.2E+11", 6: "1E+11", 5: "1E+11", 4: "####" }],
    ["123456789.1", { 9: "123456789", 8: "1.23E+08", 7: "1.2E+08", 6: "1E+08", 4: "####" }],
    ["-12345678901", { 11: "-1.2346E+10", 8: "-1.2E+10", 7: "-1E+10", 5: "#####" }],
    ["0.333333333", { 8: "0.333333", 5: "0.333", 4: "0.33", 3: "0.3", 2: "0" }],
    ["0.000123457", { 10: "0.00012346", 8: "0.000123", 7: "0.00012", 6: "0.0001", 5: "1E-04", 4: "0", 1: "0" }],
    ["1.23457E-05", { 8: "1.23E-05", 7: "1.2E-05", 6: "1E-05", 4: "0" }],
    ["1E+20", { 5: "1E+20", 4: "####" }],
  ] as const)("%s", (text, widths) => {
    for (const [chars, shown] of Object.entries(widths)) expect(fit(text, Number(chars)), chars).toBe(shown);
  });

  it("keeps the mark of the region, and what is not a number", () => {
    expect(fit("0,333333333", 5)).toBe("0,333");
    expect(fit("1,23457E+11", 8)).toBe("1,23E+11");
    expect([...shorterForms("25/12/2026")]).toEqual([]);
  });
});
