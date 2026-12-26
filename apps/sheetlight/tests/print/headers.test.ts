import { describe, expect, it } from "vitest";
import { readHeader, type HeaderParts } from "@/print/headers";

const VALUES = { page: 2, pages: 5, date: "26/12/2026", time: "9:30", file: "Book.xlsx", folder: "C:\\x\\", sheet: "Sheet1" };
const read = (code: string) => readHeader(code, VALUES);
const text = (parts: HeaderParts) => Object.fromEntries(Object.entries(parts).map(([side, lines]) => [side, lines.map((runs) => runs.map((run) => run.text).join(""))]));

describe("headers", () => {
  it("puts each part in its place, with its lines", () => expect(text(read("&LL1\nL2&C&A&RUno && dos"))).toEqual({ L: ["L1", "L2"], C: ["Sheet1"], R: ["Uno & dos"] }));
  it("is in the middle without a place", () => expect(text(read("Page &P of &N"))).toEqual({ L: [], C: ["Page 2 of 5"], R: [] }));
  it("writes what it is asked for", () => expect(text(read("&L&P+1 &P-1&C&Z&F&R&D &T"))).toEqual({ L: ["3 1"], C: ["C:\\x\\Book.xlsx"], R: ["26/12/2026 9:30"] }));
  it("knows the looks", () => {
    expect(read('&"Arial,Bold Italic"&14A&"-,Negrita"B&KFF0000C&K01+000D').C[0]).toMatchObject([
      { text: "A", font: "Arial", size: 14, bold: true, italic: true }, { text: "B", font: null, bold: true, italic: false }, { text: "C", color: "#ff0000" }, { text: "D" },
    ]);
    expect(read("&B&Ex&By&E&Xz").C[0]).toMatchObject([{ bold: true, underline: 2 }, { bold: false, underline: 2 }, { underline: 0, raised: 1 }]);
  });
  it("ends the look with the place", () => expect(read("&L&Ba&Cb").C[0][0].bold).toBe(false));
  it("takes a size with a space from the number that follows", () => expect(read("&12 3").C[0]).toMatchObject([{ text: " 3", size: 12 }]));
  it("leaves out pictures, and is not lost with a code that is cut", () => {
    expect(text(read("&L&Ga&C&\"Arial"))).toEqual({ L: ["a"], C: [], R: [] });
    expect(text(read("a&")).C).toEqual(["a&"]);
  });
});
