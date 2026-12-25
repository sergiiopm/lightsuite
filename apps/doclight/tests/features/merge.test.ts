import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { createListLevels, createParts } from "@/editor/core";
import { decodeText, findDelimiter, parseCsv } from "@/features/merge/csv";
import { fileNames, formatAmount, lookup, mergeText, parseAmount, parseDate, toDataSet } from "@/features/merge/data";
import { mergeAll, mergeFields, mergeOne } from "@/features/merge/merge";
import { readXlsx, serialToText } from "@/features/merge/xlsx";
import { numberNotes, type NoteRef } from "@/layout/note-numbers";
import type { NodeJson } from "@/model/document";
import { doc, footnote, p, section, text } from "../layout/harness/content";

const field = (name: string, extra = ""): NodeJson => ({ type: "field", attrs: { kind: "mergeField", instr: `MERGEFIELD "${name}"${extra}` }, content: [text(`«${name}»`, "bold")] });
const data = toDataSet([["Nombre", "Importe", "Nombre", ""], ["ana", "1234,5", "x", "y"], ["luis pérez", "", "", ""]], (n) => `Columna ${n}`);
const find = (record: number) => lookup(data, data.records[record]);

describe("csv", () => {
  it("reads quotes, line breaks, delimiters and old code pages", () => {
    expect(parseCsv('a;b\r\n"x;1";"di ""hola""\nya"\n\n;\n')).toEqual([["a", "b"], ["x;1", 'di "hola"\nya'], ["", ""]]);
    expect(findDelimiter("a,b,c\n1,2,3\n4;5,6,7")).toBe(",");
    expect(findDelimiter("precio;nota\n1,5;a\n2,5;b\n3,5;c")).toBe(";");
    expect(parseCsv("sep=|\na|b\n1|2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(decodeText(new Uint8Array([0x61, 0xf1, 0x6f]))).toBe("año");
    expect(parseCsv("\uFEFFuno\ndos")).toEqual([["uno"], ["dos"]]);
  });
});

/** A small workbook written with the zip of Python, as another program would. */
function workbook(files: Record<string, string>): Uint8Array {
  const script = "import sys,json,zipfile,io\nf=json.loads(sys.stdin.buffer.read());b=io.BytesIO();z=zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED)\n[z.writestr(k,v) for k,v in f.items()]\nz.close();sys.stdout.buffer.write(b.getvalue())";
  return new Uint8Array(execFileSync("python", ["-I", "-c", script], { input: JSON.stringify(files) }));
}
describe("xlsx", () => {
  it("reads shared and inline text, numbers, dates and gaps", async () => {
    const book = await readXlsx(workbook({
      "xl/workbook.xml": '<workbook><sheets><sheet name="Clientes &amp; más" sheetId="1" r:id="rId1"/><sheet name="oculta" state="hidden" r:id="rId2"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/sharedStrings.xml": "<sst><si><t>Nombre</t></si><si><r><t>Jo</t></r><r><t xml:space=\"preserve\">sé </t></r><rPh><t>no</t></rPh></si></sst>",
      "xl/styles.xml": '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="dd\\-mm\\-yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/></cellXfs></styleSheet>',
      "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Fecha</t></is></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>0.30000000000000004</v></c><c r="C3" s="1"><v>46381</v></c><c r="D3" s="2"><v>46381.5</v></c></row></sheetData></worksheet>',
    }), "es");
    expect(book.sheets).toEqual(["Clientes & más"]);
    expect(await book.read(0)).toEqual([["Nombre", "", "Fecha"], ["José ", "0.3", "25/12/2026", "25/12/2026 12:00"]]);
    expect([serialToText(1, false, "en"), serialToText(61, false, "es"), serialToText(0, true, "es"), serialToText(0.75, false, "es")]).toEqual(["1/1/1900", "01/03/1900", "01/01/1904", "18:00"]);
    await expect(readXlsx(new Uint8Array(100), "es")).rejects.toThrow();
  });
});

describe("fields", () => {
  it("names repeated and empty columns", () => expect(data.columns).toEqual(["Nombre", "Importe", "Nombre 2", "Columna 4"]));
  it("reads amounts and dates written by people", () => {
    expect(["1.234,50 €", "1,234.50", "1.234.567", "-3", "12,5", "abc"].map(parseAmount)).toEqual([1234.5, 1234.5, 1234567, -3, 12.5, null]);
    expect(parseDate("03/04/2026", "es")?.getMonth()).toBe(3);
    expect(parseDate("03/04/2026", "en-US")?.getMonth()).toBe(2);
    expect(parseDate("31/02/2026", "es")).toBeNull();
  });
  it("follows the pictures and the case of Word", () => {
    expect(formatAmount(1234.5, "#.##0,00 €", "es-ES")).toBe("1.234,50 €");
    expect(formatAmount(1234.5, "$#,##0.00;($#,##0.00)", "en-US")).toBe("$1,234.50");
    expect(formatAmount(-2, "$#,##0.00;($#,##0.00)", "en-US")).toBe("($2.00)");
    expect(formatAmount(7, "000", "es")).toBe("007");
    expect(mergeText('MERGEFIELD nombre \\* Caps \\b "Sr. " \\f ","', find(1), "es")).toBe("Sr. Luis Pérez,");
    expect(mergeText('MERGEFIELD importe \\b "x"', find(1), "es")).toBe("");
    expect(mergeText("MERGEFIELD otro", find(1), "es")).toBeNull();
    expect(mergeText('MERGEFIELD Importe \\# "#.##0,00"', find(0), "es")).toBe("1.234,50");
  });
  it("makes safe file names that never repeat", () => {
    const name = fileNames("Carta {nombre}/{#}", find);
    expect([name(0), name(1), name(0)]).toEqual(["Carta ana 1", "Carta luis pérez 2", "Carta ana 1"]);
    const same = fileNames("con", find);
    expect([same(0), same(1)]).toEqual(["con_", "con_ (2)"]);
  });
});

describe("letters", () => {
  const parts = createParts({
    numbering: { lists: { 1: { abstractId: "0", levels: createListLevels("decimal") } } },
    footnotes: { 1: doc(p([field("Nombre")])) }, stories: { h: { kind: "header", doc: doc(p([field("Nombre")])) }, f: { kind: "footer", doc: doc(p("Pie")) } },
    sections: { final: section("final", { headers: { default: "h" }, footers: { default: "f" } }) },
  });
  const body = doc(
    p([text("Hola "), field("Nombre"), text("."), footnote("1")]), p([field("Importe")]),
    p([{ type: "bookmarkStart", attrs: { id: "0", name: "A" } }, text("uno"), { type: "bookmarkEnd", attrs: { id: "0" } }], { numbering: { numId: "1", level: 0 } }),
    p([{ type: "field", attrs: { kind: "ref", instr: "REF A \\h" }, content: [text("uno")] }]),
  );
  it("finds the fields everywhere", () => expect(mergeFields(body, parts)).toEqual(["Nombre", "Importe"]));
  it("writes one, keeping the format and dropping empty lines", () => {
    const letter = mergeOne({ body, parts }, find(1), "es");
    expect(letter.body.content).toHaveLength(3);
    expect(letter.body.content![0].content![1]).toEqual({ type: "text", text: "luis pérez", marks: [{ type: "bold", attrs: { on: true } }] });
    expect(JSON.stringify([letter.parts.stories, letter.parts.footnotes])).not.toContain("MERGEFIELD");
  });
  it("writes all in one, each in its own section with its lists, notes and headers", () => {
    const all = mergeAll({ body, parts }, [find(0), find(1), find(0)], "es");
    const blocks = all.body.content!;
    expect(blocks).toHaveLength(11);
    expect(blocks.map((block) => block.attrs?.sectionId ?? null).filter(Boolean)).toEqual(["m0_final", "m1_final"]);
    expect(all.parts.finalSectionId).toBe("final");
    expect(Object.keys(all.parts.sections)).toEqual(["m0_final", "m1_final", "final"]);
    expect(all.parts.sections.m1_final).toMatchObject({ type: "nextPage", pageNumbers: { start: 1 }, headers: { default: "m1_h" }, footers: { default: "f" } });
    expect(Object.keys(all.parts.stories).sort()).toEqual(["f", "m0_h", "m1_h", "m2_h"]);
    expect(Object.keys(all.parts.footnotes)).toEqual(["1", "2", "3"]);
    const numbered = blocks.filter((block) => block.attrs?.numbering).map((block) => (block.attrs!.numbering as { numId: string }).numId);
    expect(numbered).toEqual(["1", "2", "3"]);
    expect(all.parts.numbering.lists[2].levels[0].startOverride).toBe(1);
    for (const id of ["m0_final", "m1_final", "final"]) expect(all.parts.sections[id]).toMatchObject({ footnotes: { restart: "eachSect", start: 1 }, endnotes: { restart: "eachSect", start: 1 } });
    expect(all.parts.settings.endnotes?.position).toBe("sectEnd");
    const flat = JSON.stringify(blocks);
    expect(flat).toContain("REF A_2 \\\\h");
    expect(new Set([...flat.matchAll(/"bookmarkStart","attrs":\{"id":"(\d+)"/g)].map(([, id]) => id)).size).toBe(3);
  });
  it("goes on counting notes in the sections of one letter, and starts again in the next", () => {
    const starred: NodeJson = { type: "footnoteRef", attrs: { noteId: "3", customMark: "*" } };
    const sections = { a: section("a"), b: section("b"), final: { ...section("final"), footnotes: { restart: "eachPage" as const } } };
    const long = doc(p([footnote("1"), footnote("2"), starred], { sectionId: "a" }), p([footnote("4")], { sectionId: "b" }), p("Fin"));
    const all = mergeAll({ body: long, parts: createParts({ sections }) }, [find(0), find(1)], "es");
    const starts = Object.values(all.parts.sections).map((item) => item.footnotes);
    const letter = [{ restart: "eachSect", start: 1 }, { restart: "eachSect", start: 3 }, { restart: "eachPage" }];
    expect(starts).toEqual([...letter, ...letter]);
  });

  it("starts the captions again in each letter, with references to its own", () => {
    const code = (instr: string): NodeJson => ({ type: "field", attrs: { kind: "other", instr }, content: [text("1")] });
    const long = doc(p([
      { type: "bookmarkStart", attrs: { id: "0", name: "_Ref1" } }, code(" SEQ Figura \\* ARABIC "), { type: "bookmarkEnd", attrs: { id: "0" } },
      code("SEQ Figura \\* ARABIC"), code("SEQ Tabla"), code("SEQ Figura \\c"), code("SEQ Otra \\r 5"), code(" REF _Ref1 \\h "), code('HYPERLINK \\l "_Ref1"'), code('HYPERLINK "https://a.es" \\o "x"'),
    ]));
    const { body: all } = mergeAll({ body: long, parts: createParts() }, [find(0), find(1)], "es");
    const codes = all.content!.map((node) => node.content!.filter((child) => child.type === "field").map((child) => child.attrs!.instr));
    expect(codes).toEqual([
      [" SEQ Figura \\* ARABIC ", "SEQ Figura \\* ARABIC", "SEQ Tabla", "SEQ Figura \\c", "SEQ Otra \\r 5", " REF _Ref1 \\h ", 'HYPERLINK \\l "_Ref1"', 'HYPERLINK "https://a.es" \\o "x"'],
      [" SEQ Figura \\* ARABIC \\r 1 ", "SEQ Figura \\* ARABIC", "SEQ Tabla \\r 1 ", "SEQ Figura \\c", "SEQ Otra \\r 5", " REF _Ref1_2 \\h ", 'HYPERLINK \\l "_Ref1_2"', 'HYPERLINK "https://a.es" \\o "x"'],
    ]);
  });

  it("numbers the notes of sections with different settings as in the document of one letter", () => {
    const end = (noteId: string): NodeJson => ({ type: "endnoteRef", attrs: { noteId } });
    const notes = [footnote("1"), footnote("2"), end("1"), end("2")];
    const sections = {
      a: { ...section("a"), footnotes: { format: "upperLetter" } },
      b: { ...section("b"), footnotes: { restart: "eachSect" as const, start: 5 }, endnotes: { restart: "eachSect" as const } },
      c: { ...section("c"), footnotes: { start: 3 }, endnotes: { restart: "eachPage" as const } },
      d: { ...section("d"), footnotes: { restart: "eachPage" as const } },
      final: section("final"),
    };
    const long = doc(...["a", "b", "c", "d"].map((sectionId) => p(notes, { sectionId })), p(notes));
    const parts = createParts({ sections });
    // Word does not look at these.
    parts.settings = { ...parts.settings, footnotes: { format: "lowerRoman", start: 9, restart: "eachPage" }, endnotes: { start: 9 } };
    const labels = ({ body: root, parts: { sections: all, finalSectionId } }: { body: NodeJson; parts: typeof parts }) => {
      const order: string[] = [];
      const refs: NoteRef[] = [];
      for (const block of root.content!) {
        for (const { type, attrs } of block.content ?? []) {
          if (type === "footnoteRef" || type === "endnoteRef") refs.push({ id: `${refs.length}`, kind: type === "footnoteRef" ? "footnote" : "endnote", section: order.length, custom: null });
          expect(attrs?.noteId).toBeTruthy();
        }
        if (block.attrs?.sectionId) order.push(String(block.attrs.sectionId));
      }
      order.push(finalSectionId);
      return numberNotes(refs, order.map((id) => all[id]), (id) => refs[Number(id)].section).labels;
    };
    const one = labels({ body: long, parts });
    expect(one.join(" ")).toBe("A B i ii 5 6 i ii 7 8 v vi 1 2 vii viii 9 10 ix x");
    expect(labels(mergeAll({ body: long, parts }, [find(0), find(1)], "es"))).toEqual([...one, ...one]);
  });
});
