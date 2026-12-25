import { Fragment, Slice } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import {
  acceptAllChanges, addColumn, addRow, backspace, batch, deleteColumn, deleteForward, deleteRow, deleteTable, enter, getChanges, insertBlocks, insertSectionBreak, mergeCells, replaceAll, replaceCurrent, setCells, setColumnWidth, setFindQuery,
  setParagraph, setRows, splitCell, setTrackChanges, toggleRun, updateFields,
} from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { Harness, doc, p, t, table } from "./helpers";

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

describe("locked controls", () => {
  const lock = (kind: string) => `<w:lock w:val="${kind}"/>`;
  const inLine = (kind: string) => new Harness(doc(line(lock(kind))));
  const around = (kind: string) =>
    new Harness(doc(p("Before"), { ...block(p("First"), p("Last")), attrs: { rawSdtPr: `<w:sdtPr>${lock(kind)}</w:sdtPr>` } }, p("After")));
  /** The change is refused, and so nothing at all happens. */
  const refused = (h: Harness, change: () => unknown) => {
    const { doc: before } = h.state;
    change();
    expect(h.state.doc).toBe(before);
  };

  it.each(["contentLocked", "sdtContentLocked"])("%s keeps its content", (kind) => {
    const h = inLine(kind);
    h.cursor("Ada", 1);
    for (const change of [() => h.type("x"), () => h.run(backspace), () => h.run(deleteForward), () => h.run(enter), () => paste(h, p("x")), () => paste(h, p("x"), p("y"))]) refused(h, change);
    h.select("Ada");
    for (const change of [() => h.type("x"), () => h.run(backspace), () => h.run(toggleRun("bold")), () => paste(h, p("x"))]) refused(h, change);
    h.select("me: ", "Ada");
    for (const change of [() => h.type("x"), () => h.run(backspace), () => h.run(toggleRun("bold"))]) refused(h, change);
    h.undoable(() => h.run(setParagraph({ align: "center" })));
  });

  it("only those locked against it cannot be deleted", () => {
    for (const [kind, stays] of [["contentLocked", false], ["sdtLocked", true], ["sdtContentLocked", true]] as const) {
      const h = inLine(kind).select("me: ", " o");
      if (stays) refused(h, () => h.run(backspace));
      else h.undoable(() => h.run(backspace));
      expect(shape(h)).toBe(stays ? "Name: [Ada King] ok" : "Nak");
    }
  });

  it("sdtLocked can be edited", () => {
    const h = inLine("sdtLocked").select("Ada King");
    h.undoable(() => h.type("Eva"));
    expect(shape(h)).toBe("Name: [Eva] ok");
    h.select("Eva", " o");
    h.run(backspace);
    expect(shape(h)).toBe("Name: []k");
  });

  it("what is typed or pasted at the edges goes outside", () => {
    const h = inLine("contentLocked").cursor("King", 4);
    paste(h, p("!"));
    expect(shape(h)).toBe("Name: [Ada King]! ok");
    h.cursor("Ada");
    paste(h, p("dear "));
    expect(shape(h)).toBe("Name: dear [Ada King]! ok");
  });

  it("around paragraphs", () => {
    let h = around("sdtContentLocked").cursor("First", 2);
    for (const change of [() => h.type("x"), () => h.run(enter), () => h.run(setParagraph({ align: "center" }))]) refused(h, change);
    h.select("fore", "Af");
    refused(h, () => h.run(backspace));
    h.select("fore", "Fi");
    refused(h, () => h.run(backspace));
    h.cursor("After", 2).type("x");
    h.selectRange(h.find("Before")).run(enter);
    expect(shape(h)).toBe("|Before|{First|Last}|Afxter");
    h = around("contentLocked").select("fore", "Af");
    h.run(backspace);
    expect(shape(h)).toBe("Beter");
    h = around("sdtLocked").select("fore", "Af");
    refused(h, () => h.run(backspace));
    h.cursor("First", 5).type("!");
    expect(shape(h)).toBe("Before|{First!|Last}|After");
  });

  it("replacing skips them", () => {
    const h = new Harness(doc(p("Ada"), line(lock("contentLocked")), p("Ada")));
    h.selectRange(1).run(setFindQuery({ text: "Ada" }));
    h.run(replaceCurrent("Eva"), replaceCurrent("Eva"));
    expect(shape(h)).toBe("Eva|Name: [Ada King] ok|Ada");
    h.undoable(() => h.run(replaceAll("Eva")));
    expect(shape(h)).toBe("Eva|Name: [Ada King] ok|Eva");
    expect(h.run(replaceAll("Eva"))).toBe(false);
  });

  it("fields inside are not updated, the rest are", () => {
    const field: NodeJson = { type: "field", attrs: { instr: "DATE", kind: "date" }, content: [t("old")] };
    const h = new Harness(doc(p([start(lock("contentLocked")), field, end, t(" "), field])));
    h.run(batch(updateFields(() => "new")));
    expect(h.texts.join("")).toContain("old new");
  });

  it("with tracked changes", () => {
    for (const kind of ["contentLocked", "sdtLocked", "sdtContentLocked"]) {
      const h = inLine(kind);
      h.run(setTrackChanges(true));
      h.select("King");
      if (kind === "sdtLocked") h.undoable(() => h.run(backspace));
      else refused(h, () => h.run(backspace));
      h.select("me: ", " o");
      if (kind !== "contentLocked") {
        refused(h, () => h.run(backspace));
        continue;
      }
      h.undoable(() => h.run(backspace));
      expect(getChanges(h.state).length).toBeGreaterThan(0);
      h.run(acceptAllChanges);
      expect(shape(h)).toBe("Nak");
    }
  });

  it("undo and the reviewing of changes pass", () => {
    const h = inLine("contentLocked");
    h.undoable(() => h.dispatch(h.state.tr.insertText("x", h.find("Ada", 1)).setMeta("skipTracking", true)));
    expect(shape(h)).toBe("Name: [Axda King] ok");
  });
});

describe("locked rows and cells", () => {
  type Attrs = Record<string, unknown>;
  /** Three by three, a1 to c3, with attributes for some rows ("2") and cells ("b2"). */
  const grid = (attrs: Record<string, Attrs>) => {
    const node = table([1, 2, 3].map((row) => ["a", "b", "c"].map((col) => ({ type: "tableCell", attrs: attrs[`${col}${row}`] ?? {}, content: [p(`${col}${row}`)] }))));
    node.content!.forEach((row, index) => { row.attrs = attrs[String(index + 1)] ?? {}; });
    return new Harness(doc(node, p("After")));
  };
  const cells = (h: Harness) => h.table.content.content.map((row) => row.content.content.map((cell) => cell.textContent || "-").join(" "));
  const all = ["a1 b1 c1", "a2 b2 c2", "a3 b3 c3"];
  type Case = [string, import("@/editor/core").Command, string];
  /** Whether each command is offered, and that running it does what it said. */
  const check = (make: () => Harness, cases: [...Case, boolean][]) => {
    for (const [name, command, at, allowed] of cases) {
      const h = make().cursor(at);
      expect(command(h.state), `${name} offered`).toBe(allowed);
      const { doc: before } = h.state;
      if (allowed) h.undoable(() => h.run(command));
      else {
        h.run(command);
        expect(h.state.doc === before, `${name} refused`).toBe(true);
      }
    }
  };

  it("contentLocked cells cannot be written, formatted, merged or split", () => {
    const make = () => grid({ b2: { lock: "contentLocked", colspan: 1 } });
    const h = make().cursor("b2", 1);
    const { doc: before } = h.state;
    h.type("x").run(backspace, enter);
    expect(h.state.doc).toBe(before);
    h.cursor("a2").type("x");
    expect(cells(h)[1]).toBe("xa2 b2 c2");
    check(make, [
      ["shading", setCells({ shading: "FF0000" }), "b2", false], ["shading beside", setCells({ shading: "FF0000" }), "a2", true],
      ["row below", addRow("after"), "b2", true], ["column beside", addColumn("after"), "b2", true], ["width", setColumnWidth(900), "b2", true],
      ["delete row", deleteRow, "a2", true], ["delete column", deleteColumn, "b1", true], ["height", setRows({ height: { value: 500, rule: "exact" } }), "b2", true],
    ]);
    h.selectCells([1, 0], [1, 1]);
    expect(mergeCells(h.state)).toBe(false);
    const { doc: written } = h.state;
    h.run(mergeCells);
    expect(h.state.doc).toBe(written);
    h.selectCells([0, 0], [0, 1]);
    h.undoable(() => h.run(mergeCells));
  });

  it("cannot be split either", () => {
    const wide = (lock: string | null) => {
      const node = table([["a", { type: "tableCell", attrs: { colspan: 2, lock }, content: [p("wide")] }], ["x", "y", "z"]]);
      return new Harness(doc(node)).cursor("wide");
    };
    for (const lock of ["contentLocked", "sdtLocked", null]) {
      const h = wide(lock);
      expect(splitCell(h.state)).toBe(lock === null);
      h.run(splitCell);
      expect(h.table.firstChild!.childCount).toBe(lock ? 2 : 3);
    }
  });

  it("deleting them is refused with changes tracked too", () => {
    for (const [attrs, at, allowed] of [
      [{ 2: { lock: "sdtLocked" } }, "a2", false], [{ b2: { lock: "sdtLocked" } }, "a2", false], [{ b2: { lock: "sdtLocked" } }, "a1", true],
    ] as const) {
      const h = grid(attrs);
      h.run(setTrackChanges(true));
      h.cursor(at).run(deleteRow);
      expect(h.table.children.some((row) => row.attrs.change?.deletion)).toBe(allowed);
      expect(h.table.childCount).toBe(3);
    }
  });

  it("sdtLocked cells and rows cannot be deleted with their row, column or table", () => {
    check(() => grid({ b2: { lock: "sdtLocked" } }), [
      ["row", deleteRow, "a2", false], ["column", deleteColumn, "b1", false], ["table", deleteTable, "a1", false],
      ["other row", deleteRow, "a1", true], ["other column", deleteColumn, "a1", true],
    ]);
    check(() => grid({ 1: { lock: "sdtLocked" }, 2: { lock: "sdtLocked" }, 3: { lock: "sdtLocked" } }), [
      ["first row", deleteRow, "a1", false], ["middle row", deleteRow, "a2", false], ["last row", deleteRow, "a3", false],
      ["column", deleteColumn, "a1", true], ["row between", addRow("after"), "a1", true], ["formatting", setCells({ shading: "FF0000" }), "a1", true],
    ]);
    const h = grid({ b2: { lock: "sdtLocked" } }).cursor("b2").type("x");
    expect(cells(h)[1]).toBe("a2 xb2 c2");
  });

  it("contentLocked rows keep their cells, and take no row between them", () => {
    const lock = { lock: "contentLocked" };
    check(() => grid({ 1: lock, 2: lock }), [
      ["column", addColumn("after"), "a3", false], ["delete column", deleteColumn, "a3", false], ["row between", addRow("after"), "a1", false],
      ["row after", addRow("after"), "a2", true], ["delete", deleteRow, "a1", true], ["height", setRows({ height: { value: 500, rule: "exact" } }), "a1", false],
      ["width", setColumnWidth(900), "a3", true],
    ]);
    const h = grid({ 1: lock, 2: lock }).cursor("a1");
    h.type("x");
    expect(cells(h)).toEqual(all);
  });

  it("the new rows and cells are in a control only when it is on both sides", () => {
    const control = (id: string, kind = "sdtLocked") => ({ id, xml: `<w:sdt><w:sdtPr><w:lock w:val="${kind}"/></w:sdtPr><w:sdtContent/></w:sdt>` });
    const [one, two] = [control("1"), control("2")];
    const h = grid({ 1: { lock: "sdtLocked", controls: [one] }, 2: { lock: "sdtLocked", controls: [one, two] } });
    const ids = () => h.table.content.content.map((row) => `${row.attrs.lock ?? ""}:${(row.attrs.controls ?? []).map((item: { id: string }) => item.id).join()}`);
    h.cursor("a1").run(addRow("after"));
    expect(ids()).toEqual(["sdtLocked:1", "sdtLocked:1", "sdtLocked:1,2", ":"]);
    h.cursor("a2").run(addRow("after"));
    expect(ids()).toEqual(["sdtLocked:1", "sdtLocked:1", "sdtLocked:1,2", ":", ":"]);
    const other = { lock: "contentLocked", controls: [control("3", "contentLocked")] };
    check(() => grid({ 1: other, 2: { ...other, controls: [control("4", "contentLocked")] } }), [["between two controls", addRow("after"), "a1", true]]);
    const cell = grid({ a1: other, b1: other }).cursor("a1");
    expect(addColumn("after")(cell.state)).toBe(false);
    expect(addColumn("before")(cell.state)).toBe(true);
  });
});
