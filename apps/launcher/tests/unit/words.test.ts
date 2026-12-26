import { describe, expect, it } from "vitest";
import { cutFolder, cutName, shortFolder } from "~/cut";
import { en } from "~/locales.en";
import { es } from "~/locales.es";
import { when } from "~/when";

const upTo = (size: number) => (text: string) => [...text].length <= size;

describe("names that do not fit", () => {
  it("keep their end and their extension", () => {
    expect(cutName("Acta.docx", upTo(20))).toBe("Acta.docx");
    expect(cutName("Propuesta de colaboración versión 3.docx", upTo(20))).toBe("Propuesta…ón 3.docx");
    expect(cutName("Propuesta de colaboración versión 3.docx", upTo(2))).toBe("…ón 3.docx");
    expect(cutName("Informe👩‍👩‍👧 muy largo de verdad.txt", (text) => text.length < 28)).not.toMatch(/\u200d…/);
  });
  it("cut the folder once, from the left", () => {
    expect(cutFolder("Documents\\Comunidad de vecinos", upTo(24))).toBe("…\\Comunidad de vecinos");
    expect(cutFolder("\\\\servidor\\compartida\\Ventas\\2026", upTo(14))).toBe("…\\Ventas\\2026");
    expect(cutFolder("Documents\\Comunidad de vecinos", upTo(10))).toBe("…e vecinos");
    expect(cutFolder("D:\\", upTo(3))).toBe("D:\\");
  });
  it("leave out the folder of the user", () => {
    const home = "C:\\Users\\ana";
    expect(shortFolder("C:\\Users\\ana\\Documents\\Cuentas", home)).toBe("Documents\\Cuentas");
    expect(shortFolder("c:\\users\\ANA\\Desktop", home)).toBe("Desktop");
    expect(shortFolder("C:\\Users\\ana", home)).toBe("ana");
    expect(shortFolder("C:\\Users\\anabel\\Desktop", home)).toBe("C:\\Users\\anabel\\Desktop");
    expect(shortFolder("D:\\", home)).toBe("D:\\");
    expect(shortFolder("D:\\x", "")).toBe("D:\\x");
  });
});

describe("when a document was opened", () => {
  const now = new Date(2026, 11, 26, 10, 0).getTime();
  const at = (...date: [number, number, number, number, number]) => when(new Date(...date).getTime(), "es", "ahora mismo", now);
  it("is said in words", () => {
    expect(at(2026, 11, 26, 9, 59)).toBe("hace 1 minuto");
    expect(at(2026, 11, 26, 10, 0)).toBe("ahora mismo");
    expect(at(2026, 11, 26, 10, 30)).toBe("ahora mismo");
    expect(at(2026, 11, 26, 7, 10)).toBe("hace 2 horas");
    expect(at(2026, 11, 25, 23, 0)).toBe("ayer");
    expect(at(2026, 11, 20, 10, 0)).toBe("hace 6 días");
    expect(at(2026, 11, 12, 10, 0)).toBe("12 dic");
    expect(at(2025, 11, 12, 10, 0)).toBe("12 dic 2025");
  });
  it("says yesterday also when it was minutes ago", () => {
    const early = new Date(2026, 11, 26, 0, 20).getTime();
    expect(when(early - 30 * 60_000, "es", "", early)).toBe("hace 30 minutos");
    expect(when(early - 90 * 60_000, "es", "", early)).toBe("ayer");
  });
});

it("both languages say the same things, with the same blanks", () => {
  const blanks = (texts: Record<string, string>) => Object.entries(texts).map(([key, text]) => [key, ...(text.match(/\{\w+\}/g) ?? [])].join(" "));
  expect(blanks(en)).toEqual(blanks(es));
});
