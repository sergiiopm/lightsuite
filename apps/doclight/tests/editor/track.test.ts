import type { Node as PmNode, ResolvedPos } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import {
  acceptAllChanges, acceptAtSelection, acceptChange, addColumn, addComment, addRow, backspace, blocksToText, deleteForward, deleteRow, enter, getChanges,
  getDocumentCounts, getParts, goToChange, mergeCells, rejectAllChanges, rejectChange, setParagraph, setParagraphStyle, setRun,
  insertColumnBreak, insertNote, insertPageBreak, insertSectionBreak, setTrackChanges, splitCell, toggleList, toggleRun,
} from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { Harness, doc, p, t, table } from "./helpers";

function tracked(...content: NodeJson[]): Harness {
  const editor = new Harness(doc(...content));
  editor.run(setTrackChanges(true));
  return editor;
}
/** "a[+b+][-c-]" */
function shown(editor: Harness): string[] {
  const all: string[] = [];
  editor.state.doc.descendants((node) => {
    if (!node.isTextblock) return true;
    let text = "";
    node.descendants((child) => {
      if (!child.isText) return;
      let piece = child.text!;
      const names = child.marks.map((mark) => mark.type.name);
      if (names.includes("formatChange")) piece = `{${piece}}`;
      if (names.includes("insertion")) piece = `[+${piece}+]`;
      if (names.includes("deletion")) piece = `[-${piece}-]`;
      text += piece;
    });
    const { change } = node.attrs;
    all.push(text + (change?.insertion ? "+¶" : "") + (change?.deletion ? "-¶" : "") + (change?.format ? "~" : ""));
    return false;
  });
  return all;
}
const backspaceChar = (editor: Harness) => {
  const { from } = editor.state.selection;
  if (editor.state.selection.$from.parentOffset === 0) editor.run(backspace);
  else editor.dispatch(editor.state.tr.delete(from - 1, from));
};

describe("typing", () => {
  it("marks what is typed as one insertion", () => {
    const editor = tracked(p("hello world"));
    editor.cursor("world").type("big ");
    expect(shown(editor)).toEqual(["hello [+big +]world"]);
    expect(getChanges(editor.state)).toHaveLength(1);
    expect(getChanges(editor.state)[0]).toMatchObject({ kind: "insertion", author: "Ana", text: "big " });
  });

  it("keeps deleted text and moves the cursor over it", () => {
    const editor = tracked(p("hello"));
    editor.cursor("hello", 5);
    backspaceChar(editor);
    backspaceChar(editor);
    expect(shown(editor)).toEqual(["hel[-lo-]"]);
    expect(editor.state.selection.from).toBe(4);
    editor.cursor("hello", 0);
    editor.dispatch(editor.state.tr.delete(1, 2));
    editor.dispatch(editor.state.tr.delete(2, 3));
    expect(shown(editor)).toEqual(["[-he-]l[-lo-]"]);
    expect(editor.state.selection.from).toBe(3);
    expect(getChanges(editor.state)).toHaveLength(2);
  });

  it("really deletes the author's own insertions", () => {
    const editor = tracked(p("ab"));
    editor.cursor("b").type("xyz");
    backspaceChar(editor);
    expect(shown(editor)).toEqual(["a[+xy+]b"]);
    editor.select("axyb").dispatch(editor.state.tr.deleteSelection());
    expect(shown(editor)).toEqual(["[-ab-]"]);
  });

  it("puts a replacement after the deleted text", () => {
    const editor = tracked(p("one two three"));
    editor.select("two").type("2x");
    expect(shown(editor)).toEqual(["one [-two-][+2x+] three"]);
    editor.run(acceptAllChanges);
    expect(editor.texts).toEqual(["one 2x three"]);
  });

  it("replaces the whole word, also when the new one has letters of the old", () => {
    const editor = tracked(p("es de 900 euros"));
    editor.select("900").type("950");
    expect(shown(editor)).toEqual(["es de [-900-][+950+] euros"]);
  });

  it("does not inherit another author's change", () => {
    const editor = tracked(p([t("old", {}, [{ type: "insertion", attrs: { id: "1", author: "Luis" } }])]));
    editor.cursor("old", 3).type("new");
    expect(getChanges(editor.state).map(({ author, text }) => [author, text])).toEqual([["Luis", "old"], ["Ana", "new"]]);
    backspaceChar(editor);
    editor.cursor("old", 3);
    backspaceChar(editor);
    expect(shown(editor)).toEqual(["[+ol+][-[+d+]-][+ne+]"]);
  });
});

describe("paragraphs", () => {
  it("tracks Enter as an inserted mark and rejects it", () => {
    const editor = tracked(p("onetwo", { styleId: "Quote" }));
    editor.cursor("two").run(enter);
    expect(shown(editor)).toEqual(["one+¶", "two"]);
    editor.run(rejectAllChanges);
    expect(editor.texts).toEqual(["onetwo"]);
    expect(editor.paragraph(0).attrs).toMatchObject({ styleId: "Quote", change: null });
  });

  it("undoes its own Enter with Backspace", () => {
    const editor = tracked(p("onetwo"));
    editor.cursor("two").run(enter, backspace);
    expect(shown(editor)).toEqual(["onetwo"]);
  });

  it("tracks joining, and joins on accept", () => {
    const editor = tracked(p("one"), p("two"));
    editor.cursor("two").run(backspace);
    expect(shown(editor)).toEqual(["one-¶", "two"]);
    expect(editor.state.selection.from).toBe(4);
    editor.run(acceptAllChanges);
    expect(editor.texts).toEqual(["onetwo"]);
  });

  it("deletes across paragraphs and removes them on accept", () => {
    const editor = tracked(p("one"), p("two"), p("three"));
    editor.select("ne", "thr").run(deleteForward);
    expect(shown(editor)).toEqual(["o[-ne-]-¶", "[-two-]-¶", "[-thr-]ee"]);
    const again = new Harness(editor.state.doc.toJSON(), editor.parts);
    again.run(rejectAllChanges);
    expect(again.texts).toEqual(["one", "two", "three"]);
    editor.run(acceptAllChanges);
    expect(editor.texts).toEqual(["oee"]);
  });

  it("tracks paragraph format and style, and restores them", () => {
    const editor = tracked(p("one", { align: "right", styleId: "Quote" }));
    editor.cursor("one").run(setParagraph({ align: "center" }), setParagraphStyle("Heading1"));
    expect(shown(editor)).toEqual(["one~"]);
    expect(editor.paragraph(0).attrs.change.format.before).toEqual({ align: "right", styleId: "Quote" });
    editor.run(rejectAllChanges);
    expect(editor.paragraph(0).attrs).toMatchObject({ align: "right", styleId: "Quote", change: null });
  });

  it("tracks turning paragraphs into a list", () => {
    const editor = tracked(p("one"), p("two"));
    editor.select("one", "two").run(toggleList("bullet"));
    expect(shown(editor)).toEqual(["one~", "two~"]);
    editor.run(rejectAllChanges);
    expect(editor.paragraph(1).attrs).toMatchObject({ numbering: null, styleId: null });
  });
});

describe("formatting", () => {
  it("remembers the previous formatting once, and forgets it when undone by hand", () => {
    const editor = tracked(p([t("abc", { color: "FF0000" })]));
    editor.select("b").run(toggleRun("bold"), setRun({ size: 40 }));
    expect(shown(editor)).toEqual(["a{b}c"]);
    const mark = editor.state.doc.nodeAt(2)!.marks.find((item) => item.type.name === "formatChange")!;
    expect(mark.attrs.before).toEqual({ color: "FF0000" });
    const other = new Harness(editor.state.doc.toJSON(), editor.parts);
    other.run(rejectAllChanges);
    expect(other.state.doc.firstChild!.childCount).toBe(1);
    editor.run(setRun({ size: null }), toggleRun("bold"));
    expect(shown(editor)).toEqual(["abc"]);
  });

  it("does not track formatting of text just inserted, nor comments", () => {
    const editor = tracked(p("abc"));
    editor.cursor("c").type("xx").select("xx").run(toggleRun("bold"));
    expect(shown(editor)).toEqual(["ab[+xx+]c"]);
    editor.select("ab").run(addComment("note", { name: "Ana" }));
    expect(getChanges(editor.state)).toHaveLength(1);
  });
});

describe("tables", () => {
  it("tracks added and deleted rows", () => {
    const editor = tracked(table([["a", "b"], ["c", "d"]]), p("end"));
    editor.cursor("a").run(addRow("after"));
    expect(editor.table.child(1).attrs.change.insertion.author).toBe("Ana");
    editor.cursor("c").run(deleteRow);
    expect(editor.table.childCount).toBe(3);
    expect(editor.table.child(2).attrs.change.deletion.author).toBe("Ana");
    const other = new Harness(editor.state.doc.toJSON(), editor.parts);
    other.run(rejectAllChanges);
    expect(other.texts).toEqual(["a", "b", "c", "d", "end"]);
    editor.run(acceptAllChanges);
    expect(editor.texts).toEqual(["a", "b", "", "", "end"]);
  });

  it("applies what Word cannot track either", () => {
    const editor = tracked(table([["a", "b"]]), p("end"));
    editor.cursor("a").run(addColumn("after"));
    expect(editor.table.firstChild!.childCount).toBe(3);
    editor.selectCells([0, 0], [0, 1]).run(mergeCells);
    expect(editor.table.firstChild!.childCount).toBe(2);
  });

  it("moves the paragraphs of a cell that is split without marking them", () => {
    const editor = tracked(table([["a", "b"]]), p("end"));
    editor.selectCells([0, 0], [0, 1]).run(mergeCells, splitCell);
    expect(editor.table.firstChild!.childCount).toBe(2);
    const before = editor.state.doc.toJSON();
    expect(editor.texts).toEqual(["a", "b", "end"]);
    expect(getChanges(editor.state)).toEqual([]);
    editor.run(rejectAllChanges);
    expect(editor.state.doc.toJSON()).toEqual(before);
  });
});

describe("selection ending inside a table", () => {
  it("is replaced where it starts and can be rejected", () => {
    const editor = tracked(p("before"), table([["one", "two"], ["three", "four"]]), p("end"));
    editor.selectRange(editor.find("fore"), editor.find("two", 1)).type("X");
    editor.run(rejectAllChanges);
    expect(editor.texts).toEqual(["before", "one", "two", "three", "four", "end"]);
  });
});

describe("review", () => {
  const reviewed = () => {
    const editor = tracked(p("alpha beta gamma"));
    editor.select("beta").type("B");
    return editor;
  };
  it("handles one change at a time", () => {
    const editor = reviewed();
    const [deletion, insertion] = getChanges(editor.state);
    editor.undoable(() => editor.run(rejectChange(insertion.id)));
    editor.undoable(() => editor.run(acceptChange(deletion.id)));
    expect(editor.texts).toEqual(["alpha  gamma"]);
  });
  it("walks through changes", () => {
    const editor = reviewed();
    editor.selectRange(1).run(goToChange(1));
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe("beta");
    editor.run(goToChange(1));
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe("B");
  });
  it("is one undo step per edit", () => {
    const editor = tracked(p("hello world"));
    editor.undoable(() => editor.select("world").type("w"));
    editor.undoable(() => editor.cursor("hello").run(enter));
    editor.undoable(() => editor.run(acceptAllChanges));
  });
  it("does not count or export deleted text", () => {
    const editor = reviewed();
    expect(getDocumentCounts(editor.state).words).toBe(3);
    expect(blocksToText(editor.state.doc.toJSON().content, editor.parts)).toBe("alpha B gamma");
  });
});

describe("tables with merged cells", () => {
  const merged = () => table([
    ["a1", { type: "tableCell", attrs: { rowspan: 3 }, content: [p("tall")] }, "a3"], ["b1", "b3"], ["c1", "c3"], ["d1", "d2", "d3"],
  ]);
  const spans = (editor: Harness) => editor.table.children.map((row) => row.children.map((cell) => cell.attrs.rowspan as number));

  it("rejects a new row and gives the merged cell its height back", () => {
    const editor = tracked(merged());
    const before = editor.state.doc;
    editor.cursor("b1").run(addRow("after"));
    expect(spans(editor)[0]).toEqual([1, 4, 1]);
    editor.undoable(() => editor.run(rejectAllChanges));
    expect(editor.state.doc.toJSON()).toEqual(before.toJSON());
  });

  it("tracks deleting a row the merged cell goes through", () => {
    const editor = tracked(merged());
    const before = editor.state.doc;
    editor.cursor("b1").undoable(() => editor.run(deleteRow));
    expect(getChanges(editor.state)[0]).toMatchObject({ kind: "deletion", target: "row" });
    expect(spans(editor)[0]).toEqual([1, 3, 1]);
    const other = new Harness(editor.state.doc.toJSON(), editor.parts);
    other.run(rejectAllChanges);
    expect(other.state.doc.toJSON()).toEqual(before.toJSON());
    editor.run(acceptAllChanges);
    expect(editor.texts).toEqual(["a1", "tall", "a3", "c1", "c3", "d1", "d2", "d3"]);
    expect(spans(editor)[0]).toEqual([1, 2, 1]);
  });

  it("takes away the author's new rows and marks the others", () => {
    const editor = tracked(merged());
    editor.cursor("b1").run(addRow("after"));
    editor.selectCells([1, 0], [2, 0]).run(deleteRow);
    expect(editor.table.childCount).toBe(4);
    expect(spans(editor)[0]).toEqual([1, 3, 1]);
    expect(editor.table.children.map((row) => Boolean(row.attrs.change?.deletion))).toEqual([false, true, false, false]);
  });
});

describe("changes made in Word", () => {
  const info = 'w:id="7" w:author="Luc&#237;a &amp; Co" w:date="2026-01-16T09:00:00Z"';
  const record = (name: string, before: string, id = "7") =>
    `<w:${name}Change ${info.replace("7", id)}><w:${name}>${before}</w:${name}></w:${name}Change>`;
  const cell = (id: string) => ({
    type: "tableCell", content: [p("x")],
    attrs: { width: 2000, shading: "FF0000", rawTcPr: `<w:noWrap/>${record("tcPr", '<w:tcW w:w="4536" w:type="dxa"/><w:vAlign w:val="center"/>', id)}` },
  });
  const formatted = () => tracked({
    type: "table",
    attrs: {
      styleId: "TableGrid", width: { type: "dxa", value: 9072 }, align: "center",
      rawTblPr: record("tblPr", '<w:tblStyle w:val="TableNormal"/><w:tblW w:w="0" w:type="auto"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>'),
    },
    content: [{ type: "tableRow", attrs: { header: true, rawTrPr: record("trPr", '<w:trHeight w:val="400" w:hRule="exact"/>', "8") }, content: [cell("9"), cell("10")] }],
  }, p("end"));

  it("lists the properties of a table as one change and accepts them", () => {
    const editor = formatted();
    expect(getChanges(editor.state)).toMatchObject([{ kind: "format", target: "table", id: "table7", date: "2026-01-16T09:00:00Z" }]);
    editor.undoable(() => editor.run(acceptChange("table7")));
    expect(getChanges(editor.state)).toEqual([]);
    expect(editor.table.attrs).toMatchObject({ styleId: "TableGrid", align: "center", rawTblPr: null });
    expect(editor.table.child(0).child(1).attrs).toMatchObject({ width: 2000, shading: "FF0000", rawTcPr: "<w:noWrap/>" });
  });

  it("rejecting them gives the old properties back", () => {
    const editor = formatted();
    editor.undoable(() => editor.run(rejectAllChanges));
    expect(editor.table.attrs).toMatchObject({
      styleId: "TableNormal", align: null, width: { type: "auto", value: 0 }, look: ["firstRow", "firstCol", "band1Horz", "band2Horz"],
    });
    expect(editor.table.child(0).attrs).toMatchObject({ header: null, height: { value: 400, rule: "exact" } });
    expect(editor.table.child(0).child(0).attrs).toMatchObject({ width: 4536, shading: null, vAlign: "center" });
    expect(getChanges(editor.state)).toEqual([]);
  });

  describe("in the column widths", () => {
    const before = (...widths: number[]) =>
      `<w:tblGridChange w:id="5"><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid></w:tblGridChange>`;
    const cells = (rawTcPr: string | null = null) => ["x", "y"].map((text) => (
      { type: "tableCell", content: [p(text)], attrs: { colwidth: [200], rawTcPr } }));
    const resized = (rawTblGridChange: string, attrs = {}, rawTcPr: string | null = null) => tracked(
      { type: "table", attrs: { grid: [3000, 6000], rawTblGridChange, ...attrs }, content: [{ type: "tableRow", content: cells(rawTcPr) }] }, p("end"));

    it("are listed, accepted and rejected on their own", () => {
      const editor = resized(before(4000, 5000));
      expect(getChanges(editor.state)).toMatchObject([{ kind: "format", target: "table", id: "table5" }]);
      editor.undoable(() => editor.run(acceptAllChanges));
      expect(editor.table.attrs).toMatchObject({ grid: [3000, 6000], rawTblGridChange: null });
      expect(getChanges(editor.state)).toEqual([]);

      const other = resized(before(4000, 5000));
      other.undoable(() => other.run(rejectChange("table5")));
      expect(other.table.attrs).toMatchObject({ grid: [4000, 5000], rawTblGridChange: null });
      expect(other.table.child(0).children.map((cell) => cell.attrs.colwidth)).toEqual([null, null]);
    });

    it("go with the other properties of the table or its cells", () => {
      for (const editor of [
        resized(before(4000, 5000), { rawTblPr: record("tblPr", '<w:jc w:val="center"/>') }),
        resized(before(4000, 5000), {}, record("tcPr", '<w:tcW w:w="4000" w:type="dxa"/>')),
      ]) {
        expect(new Set(getChanges(editor.state).map((change) => change.id))).toEqual(new Set(["table7"]));
        editor.undoable(() => editor.run(rejectChange("table7")));
        expect(editor.table.attrs).toMatchObject({ grid: [4000, 5000], rawTblGridChange: null });
        expect(getChanges(editor.state)).toEqual([]);
      }
    });

    it("stay as they are when the old ones do not fit the table", () => {
      for (const old of [before(9000), before(), '<w:tblGridChange w:id="5"/>']) {
        const editor = resized(old);
        editor.run(rejectAllChanges);
        expect(editor.table.attrs).toMatchObject({ grid: [3000, 6000], rawTblGridChange: null });
      }
    });

    it("are kept by other edits and never drawn", () => {
      const editor = resized(before(4000, 5000));
      editor.cursor("x").type("more");
      editor.run(addRow("after"));
      expect(editor.table.attrs.rawTblGridChange).toBe(before(4000, 5000));
      expect(JSON.stringify(editor.table.type.spec.toDOM!(editor.table))).not.toContain("GridChange");
    });
  });

  it("new rows and cells do not repeat them", () => {
    const editor = formatted();
    editor.run(setTrackChanges(false));
    editor.cursor("x").run(addRow("after"));
    expect(editor.table.child(1).attrs.rawTrPr).toBeNull();
    expect(editor.table.child(1).children.map((cell) => cell.attrs.rawTcPr)).toEqual(["<w:noWrap/>", "<w:noWrap/>"]);
  });

  it("keeps a pending format change when the paragraph is split", () => {
    const format = { id: "3", author: "Luis", before: { align: "center" } };
    for (const command of [enter, insertSectionBreak()]) {
      for (const on of [true, false]) {
        const editor = tracked(p("onetwo", { change: { format, deletion: { id: "4", author: "Luis" } } }));
        editor.run(setTrackChanges(on));
        editor.cursor("two").run(command);
        expect(shown(editor)).toEqual([on && command === enter ? "one+¶~" : expect.stringMatching(/^one(\+¶)?~$/), "two-¶~"]);
      }
    }
  });

  it("a picture keeps the letters of its paragraph when the join is settled, as Word does", () => {
    for (const [change, settle] of [["deletion", acceptAllChanges], ["insertion", rejectAllChanges]] as const) {
      const image = { type: "image", attrs: { mediaId: "a", width: 9, height: 9 }, marks: [{ type: "italic", attrs: { on: true } }] };
      const editor = tracked(
        p([t("one "), image as never], { styleId: "Title", change: { [change]: { id: "7", author: "Luis" } } }), p([t("two"), image as never], { styleId: "Heading2" }),
      );
      const { styles } = getParts(editor.state).styles;
      editor.undoable(() => editor.run(settle));
      const [line] = editor.state.doc.children;
      expect(line.attrs.styleId).toBe("Heading2");
      const formats = line.children.map((node) => Object.fromEntries(node.marks.map((mark) => [mark.type.name, mark.attrs.value ?? mark.attrs.on ?? mark.attrs.name])));
      expect(formats[1].size).toBe(styles.Title.run!.size);
      expect(formats[1].italic).toBe(true);
      expect(formats.filter((_, index) => index !== 1).every((format) => !("size" in format))).toBe(true);
    }
  });

  it("a section break before a deleted mark leaves the deletion on the old mark, as Word does", () => {
    for (const command of [enter, insertSectionBreak()]) {
      const editor = tracked(p("one", { change: { deletion: { id: "8", author: "Luis" } } }), p("two"));
      editor.run(setTrackChanges(false));
      editor.cursor("one", 3).run(command);
      expect(editor.state.doc.children.map((node) => [node.textContent, node.attrs.change?.deletion?.id ?? null])).toEqual([["one", null], ["", "8"], ["two", null]]);
    }
  });

  it("a join keeps the format of the second paragraph", () => {
    const editor = tracked(p("one", { align: "center" }), p("two", { styleId: "Quote" }));
    editor.cursor("two").run(backspace, acceptAllChanges);
    expect(editor.paragraph(0).attrs).toMatchObject({ align: null, styleId: "Quote" });
  });

  it("the ends of a move go with it", () => {
    const marker = (name: string, id: string): NodeJson => ({ type: "rawInline", attrs: { label: "marker", text: "", xml: `<w:${name} w:id="${id}"/>` } });
    const by = (type: string) => [{ type, attrs: { id: "1", author: "Luis" } }];
    const content = [
      p([marker("moveFromRangeStart", "1"), t("moved", {}, by("deletion")), marker("moveFromRangeEnd", "1"), t(" a")]),
      p([marker("moveToRangeStart", "4"), t("moved", {}, by("insertion")), marker("moveToRangeEnd", "4"), t(" b")]),
    ];
    const editor = tracked(...content);
    editor.run(acceptAllChanges);
    expect(editor.state.doc.children.map((node) => node.childCount)).toEqual([1, 1]);
    const half = tracked(...content);
    half.select("moved").run(acceptAtSelection);
    expect(half.state.doc.children.map((node) => node.childCount)).toEqual([1, 4]);
  });
});

const tall = (): NodeJson => ({ type: "tableCell", attrs: { rowspan: 3 }, content: [p("tall"), p("cell", { styleId: "Quote" })] });
const field = (text: string, instr = "REF one"): NodeJson => ({ type: "field", attrs: { instr, kind: "ref" }, content: [t(text)] });
const mark = (edge: "Start" | "End", id: string): NodeJson => ({ type: `bookmark${edge}`, attrs: { id, name: edge === "Start" ? `b${id}` : null } });
const noted = (id: string): NodeJson => ({ type: "footnoteRef", attrs: { noteId: id } });
const commented = (text: string, id: string) => t(text, {}, [{ type: "comment", attrs: { id } }]);
const edge = (label: string): NodeJson => ({ type: "rawInline", attrs: { label, xml: `<w:r><w:t>${label}</w:t></w:r>`, text: "" } });

const ORIGINALS: Record<string, () => NodeJson[]> = {
  "merged cells, rows and styles": () => [
    p("alpha beta"), p("gamma", { align: "center" }),
    table([["a1", "a2"], ["b1", tall()], ["c1"], ["d1"], ["e1", "e2"]]),
    p("delta epsilon", { styleId: "Quote" }), p("zeta"),
  ],
  "fields, bookmarks, notes and comments": () => [
    p([mark("Start", "1"), t("alpha "), field("12"), t(" beta"), mark("End", "1")], { styleId: "Heading1" }),
    p([t("ga"), mark("Start", "2"), commented("mm", "7"), noted("1"), t("a "), field("see one")], { align: "center" }),
    p([commented("de", "7"), mark("End", "2"), field("3", "PAGE"), mark("Start", "3"), t("lta"), mark("End", "3"), noted("2")]),
    p([edge("fieldStart"), t("list "), mark("Start", "4"), t("one"), mark("End", "4")]),
    p([t("list two"), edge("fieldEnd")]),
    table([[{ type: "tableCell", content: [p([mark("Start", "5"), field("4"), t("cell")])] }, "a2"], ["b1", "b2"]]),
    p([t("ep"), mark("End", "5"), noted("3"), t("silon", { bold: true }), field("99")], { styleId: "Quote" }), p("zeta"),
  ],
};

/** Bookmarks and long fields have both ends, in order, and no field is left without text. */
function brokenPairs(root: PmNode): string[] {
  const broken: string[] = [];
  const open = new Set<string>();
  root.descendants((node) => {
    const { name } = node.type;
    if (name === "field" && node.content.size === 0) broken.push("empty field");
    const label = String(node.attrs.label ?? name);
    if (!/^(?:bookmark|field)(?:Start|End)$/.test(label)) return;
    const id = label.replace(/Start|End/, "") + (node.attrs.id ?? "");
    if (label.endsWith("Start")) open.add(id);
    else if (!open.delete(id)) broken.push(`${id} has no start`);
  });
  return [...broken, ...[...open].map((id) => `${id} has no end`)];
}

/** Whether both ends are in the same cell, or both outside tables. */
const blockDepth = ($from: ResolvedPos, to: number) => $from.sharedDepth(to) >= $from.depth - ($from.parent.isTextblock ? 1 : 2);

describe.each(Object.keys(ORIGINALS))("random edits with %s", (kind) => {
  // In groups, so that a slow computer has time for each.
  it.each([0, 1, 2, 3, 4])("reject gives back the original and accept leaves nothing pending, group %i", (group) => {
    const actions: Record<string, (editor: Harness, random: (limit: number) => number) => unknown> = {
      type: (editor) => editor.type("xy"),
      enter: (editor) => editor.run(enter),
      backspace: (editor) => editor.run(backspace),
      delete: (editor) => editor.run(deleteForward),
      bold: (editor) => editor.run(toggleRun("bold")),
      align: (editor, random) => editor.run(setParagraph({ align: random(2) ? "right" : null })),
      style: (editor, random) => editor.run(setParagraphStyle(random(2) ? "Heading1" : null)),
      section: (editor) => editor.run(insertSectionBreak()),
      page: (editor) => editor.run(insertPageBreak),
      column: (editor) => editor.run(insertColumnBreak),
      note: (editor) => editor.run(insertNote("footnote")),
      above: (editor) => editor.run(addRow("before")),
      below: (editor) => editor.run(addRow("after")),
      row: (editor) => editor.run(deleteRow),
    };
    const names = Object.keys(actions);
    for (let seed = group * 30 + 1; seed <= group * 30 + 30; seed += 1) {
      let value = seed * 104729;
      const random = (limit: number) => (value = (value * 16807) % 2147483647) % limit;
      const editor = tracked(...ORIGINALS[kind]());
      const start = editor.state.doc;
      const log: string[] = [];
      for (let step = 0; step < 20; step += 1) {
        const size = editor.state.doc.content.size;
        const $from = editor.state.doc.resolve(1 + random(size - 2));
        if (!$from.parent.inlineContent) continue;
        const $to = editor.state.doc.resolve(Math.min(size - 1, $from.pos + random(20)));
        const isWhole = $to.parent.inlineContent && blockDepth($from, $to.pos);
        editor.selectRange($from.pos, isWhole && random(2) ? $to.pos : $from.pos);
        const name = names[random(names.length)];
        log.push(`${name}@${editor.state.selection.from}-${editor.state.selection.to}`);
        actions[name](editor, random);
      }
      const about = `seed ${seed}: ${log.join(" ")}`;
      const accepted = new Harness(editor.state.doc.toJSON(), editor.parts);
      accepted.run(acceptAllChanges);
      expect(getChanges(accepted.state), about).toEqual([]);
      expect(brokenPairs(accepted.state.doc), about).toEqual([]);
      accepted.state.doc.descendants((node) => {
        if (node.type.name === "table") expect(TableMap.get(node).problems, about).toBeNull();
      });
      if (getChanges(editor.state).length) editor.run(rejectAllChanges);
      const plain = (node: typeof start) => node.toJSON().content.map((block: NodeJson) =>
        JSON.stringify(block, (key, item: unknown) => (key === "markRun" ? undefined : item)));
      expect(plain(editor.state.doc), about).toEqual(plain(start));
    }
  });
});

describe("random edits", () => {
  it("rejecting everything gives back the original, and accepting leaves no marks", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      let value = seed * 7919;
      const random = (limit: number) => (value = (value * 16807) % 2147483647) % limit;
      const original = [p("alpha beta"), p("gamma", { align: "center" }), table([["one", "two"], ["three", "four"]]), p("delta epsilon"), p("zeta")];
      const editor = tracked(...original);
      const start = editor.state.doc;
      const log: string[] = [];
      for (let step = 0; step < 25; step += 1) {
        const size = editor.state.doc.content.size;
        const $from = editor.state.doc.resolve(1 + random(size - 2));
        if (!$from.parent.isTextblock) continue;
        const $to = editor.state.doc.resolve(Math.min(size - 1, $from.pos + random(14)));
        const whole = $to.parent.isTextblock && $from.depth === $to.depth && $from.sharedDepth($to.pos) >= $from.depth - 1;
        editor.selectRange($from.pos, whole && random(2) ? $to.pos : $from.pos);
        const action = random(8);
        log.push(`${action}@${editor.state.selection.from}-${editor.state.selection.to}`);
        if (action < 3) editor.type("xy");
        else if (action === 3) editor.run(enter);
        else if (action === 4) editor.run(backspace);
        else if (action === 5) editor.run(deleteForward);
        else if (action === 6) editor.run(toggleRun("bold"));
        else editor.run(setParagraph({ align: random(2) ? "right" : null }));
      }
      const accepted = new Harness(editor.state.doc.toJSON(), editor.parts);
      if (getChanges(editor.state).length) editor.run(rejectAllChanges);
      // The format of the paragraph mark itself is not a tracked change (see README, known gaps).
      const plain = (node: typeof start) => node.toJSON().content.map((block: NodeJson) =>
        JSON.stringify(block, (key, item: unknown) => (key === "markRun" ? undefined : item)));
      expect(plain(editor.state.doc), `seed ${seed}: ${log.join(" ")}`).toEqual(plain(start));
      accepted.run(acceptAllChanges);
      expect(getChanges(accepted.state)).toEqual([]);
    }
  });
});
