import { Fragment, Slice } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { backspace, deleteForward, enter, insertBlocks, insertSectionBreak, setTrackChanges } from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { Harness, doc, p, t } from "./helpers";

const start = (props = "<w:text/>", tag = "w:sdt"): NodeJson => ({
  type: "rawInline", attrs: { label: "wrapStart", text: "", xml: `<${tag}><w:sdtPr>${props}</w:sdtPr><w:sdtContent/></${tag}>` },
});
const end: NodeJson = { type: "rawInline", attrs: { label: "wrapEnd", text: "", xml: "" } };
const line = (props?: string, tag?: string) => p([t("Name: "), start(props, tag), t("Ada King"), end, t(" ok")]);
const block = (...content: NodeJson[]): NodeJson => ({ type: "sdtBlock", attrs: { rawSdtPr: "<w:sdtPr/>" }, content });

/** The document as text: [ ] are the markers, { } a block control, ⏎ a line break. */
function shape(h: Harness): string {
  const show = (node: import("@tiptap/pm/model").Node): string => {
    if (node.isText) return node.text!;
    if (node.type.name === "rawInline") return node.attrs.label === "wrapStart" ? "[" : "]";
    if (node.type.name === "hardBreak") return "⏎";
    const inner: string[] = [];
    node.forEach((child) => inner.push(show(child)));
    if (node.isTextblock) return inner.join("");
    return node.type.name === "sdtBlock" ? `{${inner.join("|")}}` : inner.join("|");
  };
  return show(h.state.doc);
}
const paste = (h: Harness, ...content: NodeJson[]) => h.dispatch(insertBlocks(h.state, h.state.tr, content));

describe("a control inside a line", () => {
  it.each([
    ["<w:text/>", "Name: [Ada King] ok"], ['<w:text w:multiLine="1"/>', "Name: [Ada⏎ King] ok"], ["", "Name: [Ada⏎ King] ok"],
    ["<w:date/>", "Name: [Ada King] ok"],
  ])("Enter in the middle of %s", (props, expected) => {
    const h = new Harness(doc(line(props))).cursor("Ada", 3);
    expect(h.run(enter)).toBe(true);
    expect(shape(h)).toBe(expected);
  });

  it("Enter at its edges splits outside", () => {
    let h = new Harness(doc(line())).cursor("King", 4);
    h.undoable(() => h.run(enter));
    expect(shape(h)).toBe("Name: [Ada King]| ok");
    h.run(backspace);
    expect(shape(h)).toBe("Name: [Ada King] ok");
    h = new Harness(doc(line())).cursor("Ada");
    h.run(enter);
    expect(shape(h)).toBe("Name: |[Ada King] ok");
  });

  it("smart tags are split in two and joined again", () => {
    const h = new Harness(doc(line("", "w:smartTag"))).cursor("Ada", 3);
    h.undoable(() => h.run(enter));
    expect(shape(h)).toBe("Name: [Ada]|[ King] ok");
    h.run(backspace);
    expect(shape(h)).toBe("Name: [Ada King] ok");
  });

  it("Backspace and Delete pass its edges without removing it", () => {
    const h = new Harness(doc(line())).cursor(" ok");
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe("Name: [Ada Kin] ok");
    h.cursor("Ada");
    h.run(backspace);
    expect(shape(h)).toBe("Name:[Ada Kin] ok");
    h.cursor("Name", 5);
    h.run(deleteForward);
    expect(shape(h)).toBe("Name:[da Kin] ok");
    h.cursor("Kin", 3);
    h.run(deleteForward);
    expect(shape(h)).toBe("Name:[da Kin]ok");
  });

  it("stays when it is emptied, and joins paragraphs around it", () => {
    const h = new Harness(doc(p("One"), p([start(), t("x"), end]), p("Two"))).cursor("x", 1);
    h.run(backspace);
    expect(shape(h)).toBe("One|[]|Two");
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe("One[]|Two");
    h.undoable(() => h.run(deleteForward));
    expect(shape(h)).toBe("One[]Two");
  });

  it.each([
    ["the end", "King", " o", "Name: [Ada ]k"], ["the start", "me: ", "Ada", "Na[ King] ok"], ["both", "me: ", " o", "Nak"],
  ])("deleting over %s", (_name, from, to, expected) => {
    const h = new Harness(doc(line())).select(from, to);
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe(expected);
  });

  it("typing over one of its edges writes inside", () => {
    const h = new Harness(doc(line())).select("King", " o");
    h.undoable(() => h.type("XY"));
    expect(shape(h)).toBe("Name: [Ada XY]k");
  });

  it("deleting from one control to another keeps both", () => {
    const h = new Harness(doc(line("<w:alias/>"), p([start(), t("Second"), end]))).select("King", "Sec");
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe("Name: [Ada ][ond]");
    expect(h.paragraph(0).child(1).attrs.xml).toContain("alias");
    expect(h.paragraph(0).child(4).attrs.xml).not.toContain("alias");
  });

  it("takes pasted paragraphs in its line", () => {
    let h = new Harness(doc(line())).cursor("King");
    h.undoable(() => paste(h, p("one"), p([t("two", { bold: true })])));
    expect(shape(h)).toBe("Name: [Ada one twoKing] ok");
    expect(JSON.stringify(h.state.doc)).not.toContain("bold");
    h = new Harness(doc(line(""))).cursor("King");
    paste(h, p("one"), p([t("two", { bold: true })]));
    expect(shape(h)).toBe("Name: [Ada one⏎twoKing] ok");
    expect(JSON.stringify(h.state.doc)).toContain("bold");
    h = new Harness(doc(line())).cursor("King", 4);
    paste(h, p("one"), p("two"));
    expect(shape(h)).toBe("Name: [Ada King]one|two ok");
  });

  it("survives any other edit that splits it or brings half of one", () => {
    let h = new Harness(doc(line())).cursor("King");
    h.undoable(() => h.dispatch(h.state.tr.split(h.state.selection.from)));
    expect(shape(h)).toBe("Name: [Ada ]|King ok");
    h = new Harness(doc(line())).cursor("King");
    h.run(insertSectionBreak());
    expect(shape(h)).toBe("Name: [Ada ]|King ok");
    h = new Harness(doc(p("Plain"), line())).cursor("Plain", 5);
    const { doc: before } = h.state;
    h.dispatch(h.state.tr.replaceSelection(new Slice(Fragment.from(before.slice(h.find("Ada") - 1, h.find("Ada") + 3).content), 0, 0)));
    expect(shape(h)).toBe("PlainAda|Name: [Ada King] ok");
  });

  it("never leaves a marker selected", () => {
    const h = new Harness(doc(line())).cursor("Name: ", 6);
    h.dispatch(h.state.tr.setSelection(NodeSelection.create(h.state.doc, h.state.selection.from)));
    expect(h.state.selection.empty).toBe(true);
    expect(h.state.selection.from).toBe(h.find("Ada"));
  });

  it("works with tracked changes", () => {
    const h = new Harness(doc(line(""), p("Next")));
    h.run(setTrackChanges(true));
    h.select("King", " o");
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe("Name: [Ada King] ok|Next");
    h.cursor("Ada", 3);
    h.undoable(() => h.run(enter));
    expect(shape(h)).toBe("Name: [Ada⏎ King] ok|Next");
  });
});

describe("a control around paragraphs", () => {
  const body = () => new Harness(doc(p("Before"), block(p("First"), p("Last")), p("After")));

  it("splits and joins inside", () => {
    const h = body().cursor("First", 2);
    h.undoable(() => h.run(enter));
    expect(shape(h)).toBe("Before|{Fi|rst|Last}|After");
    h.run(backspace);
    expect(shape(h)).toBe("Before|{First|Last}|After");
  });

  it("is not joined with what is around it", () => {
    for (const [text, offset, key] of [["First", 0, backspace], ["After", 0, backspace], ["Before", 6, deleteForward], ["Last", 4, deleteForward]] as const) {
      const h = body().cursor(text, offset);
      expect(h.run(key)).toBe(true);
      expect(shape(h)).toBe("Before|{First|Last}|After");
    }
  });

  it("loses empty paragraphs at its edges, inside and outside", () => {
    const h = new Harness(doc(p("Before"), block(p("First"), p("")), p(""), p("After")));
    h.selectRange(h.find("After") - 2);
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe("Before|{First|}|After");
    h.undoable(() => h.run(deleteForward));
    expect(shape(h)).toBe("Before|{First}|After");
    expect(h.state.selection.from).toBe(h.find("First", 5));
  });

  it.each([
    ["into it", "fore", "Fi", "Be|{rst|Last}|After"], ["out of it", "ast", "Af", "Before|{First|L}|ter"],
    ["all of it", "First", "Last", "Before|{}|After"], ["it and more", "fore", "Af", "Beter"],
    ["from its start", "First", "Af", "Before|ter"], ["to its end", "fore", "Last", "Be|After"],
  ])("deleting %s", (_name, from, to, expected) => {
    const h = body().select(from, to);
    h.undoable(() => h.run(backspace));
    expect(shape(h)).toBe(expected);
  });

  it("pasting over one of its edges keeps it", () => {
    const h = body().select("fore", "Fi");
    h.undoable(() => paste(h, p("one"), p("two")));
    expect(shape(h)).toBe("Beone|two|{rst|Last}|After");
  });

  it("plain text ones take no more paragraphs", () => {
    const h = new Harness(doc({ ...block(p("Plain")), attrs: { rawSdtPr: "<w:sdtPr><w:text/></w:sdtPr>" } }, p("After"))).cursor("Plain", 2);
    h.run(enter);
    expect(shape(h)).toBe("{Plain}|After");
    h.cursor("Plain", 5);
    h.undoable(() => h.run(enter));
    h.type("x");
    expect(shape(h)).toBe("{Plain}|x|After");
  });
});
