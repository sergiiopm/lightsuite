import { describe, expect, it } from "vitest";
import { doclightSchema } from "@/editor/core";
import { doc, p, t, table } from "./helpers";

const schema = doclightSchema();

describe("schema", () => {
  it("has the nodes and marks of the contract", () => {
    expect(Object.keys(schema.nodes).sort()).toEqual([
      "bookmarkEnd", "bookmarkStart", "columnBreak", "doc", "endnoteRef", "field", "footnoteRef", "hardBreak", "image",
      "math", "noBreakHyphen", "pageBreak", "paragraph", "rawBlock", "rawInline", "sdtBlock", "shape", "softHyphen",
      "tab", "table", "tableCell", "tableRow", "text",
    ]);
    expect(Object.keys(schema.marks).sort()).toEqual([
      "bold", "caps", "charStyle", "color", "comment", "deletion", "doubleStrike", "font", "formatChange", "hidden",
      "highlight", "insertion", "italic", "lang", "letterSpacing", "link", "rawRPr", "shading", "size", "smallCaps",
      "strike", "underline", "vertAlign",
    ]);
  });

  it("round-trips JSON without losing attributes", () => {
    const json = doc(
      p([t("a", { bold: false, size: 21 }), { type: "field", attrs: { instr: "PAGE", kind: "page" }, content: [t("1")] },
        { type: "image", attrs: { mediaId: "m", width: 9525, height: 9525 } }], { styleId: "Heading1", spaceBefore: 120, keepNext: false }),
      table([["a", "b"]], { grid: [100, 200] }),
      { type: "rawBlock", attrs: { xml: "<w:x/>", label: "x", text: "" } },
      { type: "sdtBlock", attrs: { kind: "toc" }, content: [p("x")] },
    );
    const node = schema.nodeFromJSON(json);
    node.check();
    expect(schema.nodeFromJSON(node.toJSON()).eq(node)).toBe(true);
    expect(node.firstChild!.attrs).toMatchObject({ spaceBefore: 120, keepNext: false, align: null });
  });

  it("lets comments overlap", () => {
    const { comment } = schema.marks;
    const marks = comment.create({ id: "2" }).addToSet([comment.create({ id: "1" })]);
    expect(marks).toHaveLength(2);
  });
});
