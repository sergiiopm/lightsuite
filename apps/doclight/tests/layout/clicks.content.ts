/** One page or two with everything that can be clicked and is not text. */
import type { DocumentParts, NodeJson } from "@/model/document";
import * as c from "./harness/content";

const tab: NodeJson = { type: "tab" };
const field = (text: string, instr = "PAGEREF a"): NodeJson => ({ type: "field", attrs: { instr, kind: "other" }, content: [c.text(text)] });
const raw = (label: string, xml = "", text = ""): NodeJson => ({ type: "rawInline", attrs: { label, xml, text } });
const entry = (title: string, page: string) => c.p([c.text(title), tab, field(page)], { tabs: [{ pos: 8504, align: "right", leader: "dot" }] } as never);
const anchor = (more: object) => ({ hRel: "column", vRel: "paragraph", hOffset: 0, vOffset: 0, wrap: "square", behind: false, dist: { t: 0, b: 0, l: 114300, r: 114300 }, ...more });
const drop = { rawPPr: '<w:pPr><w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/></w:pPr>' };
const chart = '<w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="476250"/><c:chart/></wp:inline></w:drawing></w:r>';
const math = "<m:oMath><m:r><m:t>x+y=z</m:t></m:r></m:oMath>";
const long = "Some words that go on for more than one line so that there is room beside the object and below it as well. ".repeat(3);

export function clickable(media: string): { doc: NodeJson; parts: DocumentParts } {
  const list = { "1": { abstractId: "1", levels: [{ format: "decimal", text: "%1.", start: 1, align: "left", paragraph: { indentLeft: 720, firstLine: -360 } }] } };
  const parts = c.plainParts({
    footnotes: { "1": c.doc(c.p("The note itself")) },
    endnotes: { "1": c.doc(c.p("The endnote itself")) },
    stories: { h: { kind: "header", doc: c.doc(c.p([c.text("Header"), tab, c.text("right")])) }, f: { kind: "footer", doc: c.doc(c.p([c.text("Foot "), { type: "field", attrs: { kind: "page", instr: "PAGE" }, content: [c.text("1")] }])) } },
    numbering: { lists: list as never },
  });
  const border = (side: string) => `<w:${side} w:val="single" w:sz="8" w:space="24" w:color="auto"/>`;
  parts.sections.final = {
    ...parts.sections.final, headers: { default: "h" }, footers: { default: "f" },
    raw: `<w:sectPr><w:pgBorders w:offsetFrom="page">${["top", "left", "bottom", "right"].map(border).join("")}</w:pgBorders><w:lnNumType w:countBy="1"/></w:sectPr>`,
  };
  const doc = c.doc(
    c.p("START of the document"),
    entry("Entry one", "7"), entry("Entry two", "9"),
    c.p([c.text("left"), tab, c.text("after a plain tab")]),
    c.p("Item one", { numbering: { numId: "1", level: 0 } } as never), c.p("", { numbering: { numId: "1", level: 0 } } as never),
    c.p("", {}),
    c.p([c.text("Before note"), c.footnote("1"), c.text(" and endnote"), { type: "endnoteRef", attrs: { noteId: "1" } }, c.text(" end")]),
    c.p([c.text("Value "), field("12", "DATE"), c.text(" of field")]),
    c.p([c.text("Control "), raw("wrapStart", "<w:sdt><w:sdtPr/><w:sdtContent/></w:sdt>"), c.text("inside"), raw("wrapEnd"), c.text(" out")]),
    { type: "sdtBlock", attrs: { rawSdtPr: "<w:sdtPr/>" }, content: [c.p("In a block control")] },
    c.table([c.row(["cell a", ""]), c.row(["", { type: "tableCell", content: [c.p("cell d"), c.p("")] }], { height: { value: 1000, rule: "atLeast" } })], 2),
    c.p("After the table"),
    c.p([c.text("Chart "), raw("chart", chart), c.text(" after it")]),
    c.p([raw("chart", chart)]),
    c.p([c.text("Equation "), { type: "math", attrs: { omml: math, display: false } }, c.text(" after eq")]),
    { type: "rawBlock", attrs: { xml: "<w:altChunk/>", label: "altChunk", text: "" } },
    c.p([c.text("Inline picture "), { type: "image", attrs: { mediaId: media, width: 952500, height: 476250 } }, c.text(" after pic")]),
    c.p("S", drop as never), c.p(`o long a time. ${long}`),
    c.p([{ type: "image", attrs: { mediaId: media, width: 952500, height: 952500, anchor: anchor({}) } }, c.text(`Around. ${long}`)]),
    c.p([{ type: "shape", attrs: { geometry: "rect", width: 952500, height: 952500, fill: "CCDDEE", textDoc: c.doc(c.p("In shape")), anchor: anchor({ hOffset: 3000000 }) } }, c.text(`Shape. ${long}`)]),
    c.p([c.text("Cut here"), { type: "pageBreak" }]),
    c.p("Second page"), c.p([c.text("With "), { type: "hardBreak" }, c.text("two lines")]), c.p("Centered", { align: "center" }), c.p("END of the document"),
  );
  return { doc, parts };
}
