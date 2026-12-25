import type { Command } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import type { NodeJson } from "@/model/document";
import {
  BUILT_IN_STYLES, addColumn, addComment, addRow, applyStyle, backspace, batch, bookmarkText, changeCase, clearFormatting, columnWidths,
  copyFormat, createParts, createStyle, deleteColumn, deleteComment, deleteRow, deleteTable, distributeColumns, enter,
  findNext, findToc, getBookmarks, getCommentThreads, getContext, getDocumentCounts, getFind, getFormatting, getResolver,
  getSelectionCounts, insertBookmark, insertCaption, insertImage, insertLineBreak, insertMath, insertNote, insertPageBreak,
  insertSectionBreak, insertTable, insertToc, mergeCells, partsForSaving, pasteFormat, removeLink, replaceAll, replaceCurrent,
  replyToComment, resizeObject, resolveComment, sectionIdAt, setCellBorders, setCells, setColumnWidth, setFindQuery, setLink,
  setOrientation, setParagraph, setParagraphStyle, setRun, setTableStyle, setWrap, splitCell, stepFontSize, stepIndent,
  structureKey, tab, toggleHeaderRow, toggleRun, toggleTableRegion, updateFields, updateStyleToSelection, usedNotes,
  wrapBookmark,
} from "@/editor/core";
import { doc, Harness, p, t, table, withLists } from "./helpers";

const ana = { name: "Ana López" };
const marksAt = (editor: Harness, text: string) => editor.state.doc.nodeAt(editor.find(text))!.marks.map((mark) => mark.type.name);

describe("character formatting", () => {
  it("applies every run property and undoes it", () => {
    const props = {
      italic: true, underline: { style: "wave", color: "FF0000" }, strike: true, doubleStrike: true, color: "112233", highlight: "yellow",
      shading: "EEEEEE", font: "Georgia", size: 31, vertAlign: "subscript", caps: true, smallCaps: true, hidden: true, letterSpacing: 20, lang: "en-US", bold: true,
    } as const;
    const editor = new Harness(doc(p("some text")));
    editor.select("some").undoable(() => editor.run(setRun(props)));
    expect(getFormatting(editor.state).run).toMatchObject(props);
    editor.run(setRun(Object.fromEntries(Object.keys(props).map((key) => [key, null]))));
    expect(editor.paragraph(0).firstChild!.marks).toHaveLength(0);
  });

  it("types with the formatting chosen at a cursor, also after Enter", () => {
    const editor = new Harness(doc(p("a")));
    editor.cursor("a", 1).run(toggleRun("bold"));
    editor.type("b").run(enter);
    editor.type("c");
    expect(marksAt(editor, "c")).toEqual(["bold"]);
    expect(editor.paragraph(0).attrs.markRun).toEqual({ bold: true });
  });

  it("formats an empty paragraph through its mark", () => {
    const editor = new Harness(doc(p(), p("x")));
    editor.selectRange(1).run(setRun({ size: 40 }));
    editor.cursor("x").selectRange(1);
    expect(getFormatting(editor.state).run.size).toBe(40);
    editor.type("n");
    expect(marksAt(editor, "n")).toEqual(["size"]);
  });

  it("changes case across marks, keeping the selection", () => {
    const editor = new Harness(doc(p(["hello ", "big"].map((text, index) => t(text, index ? { bold: true } : {})))));
    editor.select("hello big").undoable(() => editor.run(changeCase("title")));
    expect(editor.texts).toEqual(["Hello Big"]);
    expect(marksAt(editor, "Big")).toEqual(["bold"]);
    editor.run(changeCase("upper"), changeCase("sentence"));
    expect(editor.texts).toEqual(["Hello big"]);
  });

  it("steps sizes run by run", () => {
    const editor = new Harness(doc(p([t("a", { size: 20 }), t("b", { size: 72 })])));
    editor.select("ab").run(stepFontSize(1));
    expect([0, 1].map((index) => editor.paragraph(0).child(index).marks[0].attrs.value)).toEqual([22, 96]);
  });
});

describe("paragraphs and styles", () => {
  it("applies every paragraph property and undoes it", () => {
    const props = {
      align: "justify", indentLeft: 100, indentRight: 50, firstLine: -20, spaceBefore: 10, spaceAfter: 0, line: { value: 300, rule: "exact" },
      contextualSpacing: true, keepNext: true, keepLines: true, pageBreakBefore: true, widowControl: false, outlineLevel: 3, shading: "ABCDEF",
      borders: { top: { style: "single", size: 8, color: "auto" } }, tabs: [{ pos: 500, align: "right", leader: "dot" }],
    } as const;
    const editor = new Harness(doc(p("a"), p("b")));
    editor.select("a", "b").undoable(() => editor.run(setParagraph(props as never)));
    expect(editor.paragraph(1).attrs).toMatchObject(props);
  });

  it("drops the formatting a new style replaces but keeps emphasis on a few words", () => {
    const editor = new Harness(doc(p([t("mostly big text", { size: 40 }), t(" bit", { italic: true })], { align: "center" })));
    editor.cursor("mostly").undoable(() => editor.run(applyStyle("Heading1")));
    expect(marksAt(editor, "mostly")).toEqual([]);
    expect(marksAt(editor, " bit")).toEqual(["italic"]);
    expect(editor.paragraph(0).attrs).toMatchObject({ styleId: "Heading1", align: null });
  });

  it("uses the next style after a heading, and splits keep the style in the middle", () => {
    const editor = new Harness(doc(p("title", { styleId: "Heading1", align: "center" })));
    editor.cursor("title", 5).run(enter);
    expect(editor.paragraph(1).attrs).toMatchObject({ styleId: null, align: null });
    editor.cursor("title", 2).run(enter);
    expect(editor.paragraph(1).attrs).toMatchObject({ styleId: "Heading1", align: "center" });
  });

  it("creates a style from the selection and applies it", () => {
    const editor = new Harness(doc(p([t("abc", { color: "FF0000" })], { align: "right" }), p("d")));
    editor.select("abc").undoable(() => editor.run(createStyle({ name: "Mi estilo" }, { fromSelection: true })));
    expect(editor.parts.styles.styles.Miestilo).toMatchObject({ name: "Mi estilo", run: { color: "FF0000" }, paragraph: { align: "right" }, dirty: true });
    expect(editor.paragraph(0).attrs.styleId).toBe("Miestilo");
    expect(editor.run(createStyle({ name: "mi ESTILO" }))).toBe(false);
  });

  it("updates a style from the selection", () => {
    const editor = new Harness(doc(p([t("abc", { size: 50 })], { styleId: "Heading1", align: "right" })));
    editor.select("abc").undoable(() => editor.run(updateStyleToSelection));
    expect(editor.parts.styles.styles.Heading1).toMatchObject({ run: { size: 50 }, paragraph: { align: "right", outlineLevel: 0 } });
    expect(editor.paragraph(0).attrs.align).toBeNull();
  });

  it("clears formatting but keeps links and comments", () => {
    const editor = new Harness(doc(p([t("abc", { bold: true, size: 50 })], { styleId: "Quote", align: "right" })));
    editor.select("abc").run(setLink({ href: "https://x.test" }), addComment("c", ana));
    editor.undoable(() => editor.select("abc").run(clearFormatting));
    expect(marksAt(editor, "abc")).toEqual(["link", "comment"]);
    expect(editor.paragraph(0).attrs).toMatchObject({ styleId: null, align: null });
  });

  it("paints formats", () => {
    const editor = new Harness(doc(p([t("from", { bold: true, color: "00FF00" })], { align: "right" }), p("to here", { styleId: "Quote" })));
    editor.select("from");
    const format = copyFormat(editor.state)!;
    editor.cursor("here", 1).run(pasteFormat(format));
    expect(marksAt(editor, "here").sort()).toEqual(["bold", "color"]);
    expect(marksAt(editor, "to")).toEqual([]);
    editor.select("to here").run(pasteFormat(format));
    expect(editor.paragraph(1).attrs).toMatchObject({ align: "right", styleId: null });
  });

  it("indents by tab stops", () => {
    const editor = new Harness(doc(p("a", { indentLeft: 100 })));
    editor.cursor("a").run(stepIndent(1));
    expect(editor.paragraph(0).attrs.indentLeft).toBe(708);
    editor.run(stepIndent(-1));
    expect(editor.paragraph(0).attrs.indentLeft).toBe(0);
  });

  it("runs a batch as one undo step", () => {
    const editor = new Harness(doc(p("abc")));
    editor.select("abc").undoable(() => editor.run(batch(setParagraphStyle("Title"), toggleRun("italic"), setParagraph({ align: "center" }))));
    expect(editor.paragraph(0).attrs).toMatchObject({ styleId: "Title", align: "center" });
    expect(marksAt(editor, "abc")).toEqual(["italic"]);
  });
});

describe("tables", () => {
  const grid = () => new Harness(doc(p("x"), table([["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"]], { grid: [1000, 2000, 3000], width: { value: 6000, type: "dxa" } }), p("end")));

  it("inserts one with a paragraph after it", () => {
    const editor = new Harness(doc(p("x")));
    editor.cursor("x").undoable(() => editor.run(insertTable({ rows: 2, cols: 3, headerRow: true })));
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.table.attrs).toMatchObject({ styleId: "TableGrid" });
    expect(editor.table.firstChild!.attrs.header).toBe(true);
    expect(editor.state.selection.$from.node(-1).type.name).toBe("tableCell");
  });

  it("adds rows and columns that look like their neighbours", () => {
    const editor = grid();
    editor.cursor("e").run(setCells({ shading: "FF0000" }));
    editor.undoable(() => editor.run(addRow("after")));
    expect(editor.table.child(2).child(1).attrs.shading).toBe("FF0000");
    editor.undoable(() => editor.run(addColumn("before")));
    const { grid: widths, width } = editor.table.attrs;
    expect(widths).toHaveLength(4);
    expect(Math.abs(width.value - 6000)).toBeLessThan(5);
    editor.undoable(() => editor.run(deleteColumn));
    editor.undoable(() => editor.run(deleteRow));
    expect(editor.table.childCount).toBe(3);
  });

  it("goes on in the row or the column that it adds, as Word does", () => {
    const rows = (command: Command, at: string) => {
      const editor = grid();
      editor.cursor(at).run(command);
      editor.type("X");
      return editor.table.children.map((row) => row.children.map((cell) => cell.textContent).join());
    };
    // Measured in Word 365 with the cursor in the cell of the middle.
    expect(rows(addRow("after"), "e")).toEqual(["a,b,c", "d,e,f", "X,,", "g,h,i"]);
    expect(rows(addRow("before"), "e")).toEqual(["a,b,c", "X,,", "d,e,f", "g,h,i"]);
    expect(rows(addColumn("after"), "e")).toEqual(["a,b,X,c", "d,e,,f", "g,h,,i"]);
    expect(rows(addColumn("before"), "e")).toEqual(["a,X,b,c", "d,,e,f", "g,,h,i"]);
    expect(rows(tab, "i")).toEqual(["a,b,c", "d,e,f", "g,h,i", "X,,"]);
  });

  it("merges, inserts through a merged cell and splits", () => {
    const editor = grid();
    editor.selectCells([0, 0], [1, 1]).undoable(() => editor.run(mergeCells));
    expect(editor.table.firstChild!.firstChild!.attrs).toMatchObject({ colspan: 2, rowspan: 2, width: 3000 });
    expect(getContext(editor.state).table).toMatchObject({ canSplit: true });
    editor.cursor("c").run(addRow("after"));
    expect(editor.table.firstChild!.firstChild!.attrs.rowspan).toBe(3);
    editor.cursor("a").run(addColumn("before"));
    editor.cursor("a").undoable(() => editor.run(splitCell));
    expect(TableMap.get(editor.table)).toMatchObject({ width: 4, height: 4, problems: null });
    expect(editor.table.child(0).childCount).toBe(4);
    editor.selectCells([0, 1], [0, 2]).run(setParagraph({ align: "right" }), mergeCells);
    editor.undoable(() => editor.run(splitCell));
    expect(editor.table.child(0).children.map((cell) => cell.firstChild!.attrs.align)).toEqual([null, "right", "right", null]);
  });

  it("a cell split again gives each paragraph back to its column, as Word does", () => {
    const paragraphs = (editor: ReturnType<typeof grid>) =>
      editor.table.child(0).children.map((cell) => cell.children.map((node) => `${node.textContent}:${node.attrs.align}`).join(" "));
    const editor = grid();
    editor.cursor("b").run(setParagraph({ align: "right" }));
    editor.cursor("c").run(setParagraph({ align: "center" }));
    const before = paragraphs(editor);
    editor.selectCells([0, 0], [0, 2]).run(mergeCells);
    editor.undoable(() => editor.run(splitCell));
    expect(paragraphs(editor)).toEqual(before);
    // More paragraphs than cells: the first ones take one more.
    editor.selectCells([0, 0], [0, 2]).run(mergeCells);
    editor.cursor("a").run(enter, splitCell);
    expect(paragraphs(editor)).toEqual([":null a:null", "b:right", "c:center"]);
    // Fewer: the last one gives its format to the empty ones.
    editor.selectCells([0, 1], [1, 1]).run(mergeCells, splitCell);
    expect(editor.table.child(1).child(1).firstChild!.attrs.align).toBe("right");
  });

  it("draws borders on both sides of a shared edge", () => {
    const editor = grid();
    editor.cursor("e").undoable(() => editor.run(setCellBorders("left", { style: "single", size: 8, color: "FF0000" })));
    expect(editor.table.child(1).child(1).attrs.borders.left.size).toBe(8);
    expect(editor.table.child(1).child(0).attrs.borders.right.size).toBe(8);
    expect(editor.table.child(1).child(2).attrs.borders).toBeNull();
    editor.selectCells([0, 0], [2, 2]).run(setCellBorders("none", null));
    expect(editor.table.child(1).child(1).attrs.borders.left.style).toBe("nil");
  });

  it("sizes columns, marks header rows, changes style and regions", () => {
    const editor = grid();
    editor.cursor("e").run(setColumnWidth(500));
    expect(columnWidths(editor.table)).toEqual([1000, 500, 3000]);
    editor.selectCells([0, 0], [0, 2]).run(distributeColumns, toggleHeaderRow);
    expect(columnWidths(editor.table)).toEqual([1500, 1500, 1500]);
    expect(editor.table.children.map((row) => row.attrs.header)).toEqual([true, null, null]);
    editor.run(setTableStyle("GridTable4-Accent1"), toggleTableRegion("lastRow"));
    expect(editor.parts.styles.styles["GridTable4-Accent1"].dirty).toBe(true);
    const classes = structureKey.getState(editor.state)!.entries[1].specs.map((spec) => spec.attrs.class);
    expect(classes[0]).toContain("tr-firstRow tr-firstCol tr-nwCell e-l e-t");
    expect(classes).toContainEqual(expect.stringContaining("tr-lastRow"));
  });

  it("moves with Tab and adds a row at the end", () => {
    const editor = grid();
    editor.cursor("h").run(tab, tab);
    expect(editor.table.childCount).toBe(4);
    editor.type("z");
    expect(editor.table.child(3).firstChild!.textContent).toBe("z");
  });

  it("is never deleted by Backspace after it", () => {
    const editor = grid();
    editor.cursor("end").run(backspace, backspace);
    expect(editor.table.childCount).toBe(3);
    editor.undoable(() => editor.cursor("a").run(deleteTable));
    expect(editor.texts).toEqual(["x", "end"]);
  });
});

describe("objects and references", () => {
  it("inserts, resizes and wraps an image", () => {
    const editor = new Harness(doc(p("ab")));
    editor.cursor("b").undoable(() => editor.run(insertImage({ media: { id: "img1", mime: "image/png", width: 2000, height: 1000 }, alt: "foto" })));
    const image = () => editor.paragraph(0).child(1);
    expect(editor.state.selection.from).toBe(editor.find("b"));
    editor.selectNode("image");
    expect(getContext(editor.state).kind).toBe("image");
    expect(image().attrs.width / image().attrs.height).toBeCloseTo(2, 2);
    expect(image().attrs.width).toBeLessThan(6_000_000);
    editor.run(resizeObject({ width: 1_000_000 }), setWrap("square"));
    expect(image().attrs).toMatchObject({ width: 1_000_000, height: 500_000, anchor: { wrap: "square", behind: false } });
    editor.run(setWrap("inline"));
    expect(image().attrs.anchor).toBeNull();
    expect(editor.parts.media.img1).toBeDefined();
  });

  it("numbers notes in order whatever their ids", () => {
    const editor = new Harness(doc(p("one two")));
    editor.cursor("two", 3).undoable(() => editor.run(insertNote("footnote")));
    editor.cursor("one", 3).run(insertNote("footnote"));
    expect(usedNotes(editor.state.doc).footnotes).toEqual(["2", "1"]);
    const marks = structureKey.getState(editor.state)!.entries[0].specs.map((spec) => spec.attrs["data-mark"]);
    expect(marks).toEqual(["1", "2"]);
    expect(Object.keys(editor.parts.footnotes)).toEqual(["1", "2"]);
  });

  it("bookmarks and links", () => {
    const editor = new Harness(doc(p("go to place now")));
    editor.select("place").undoable(() => editor.run(insertBookmark("sitio")));
    expect(bookmarkText(editor.state.doc, "sitio")).toBe("place");
    expect(editor.run(insertBookmark("1bad"))).toBe(false);
    editor.cursor("go").undoable(() => editor.run(setLink({ anchor: "sitio" })));
    expect(getContext(editor.cursor("go", 1).state).link).toMatchObject({ anchor: "sitio" });
    expect(marksAt(editor, "go")).toContain("link");
    editor.run(removeLink);
    expect(marksAt(editor, "go")).toEqual([]);
    expect(editor.run(setLink({ href: "javascript:alert(1)" }))).toBe(false);
  });

  it("builds and rebuilds the contents", () => {
    const editor = new Harness(doc(p(), p("One", { styleId: "Heading1" }), p("text"), p("Two", { styleId: "Heading2" }), p("Deep", { styleId: "Heading5" })));
    editor.selectRange(1).undoable(() => editor.run(insertToc({ title: "Contenido", pageOf: () => 3 })));
    const toc = () => findToc(editor.state.doc)!.node;
    expect(toc().children.map((node) => node.textContent)).toEqual(["Contenido", "One\t3", "Two\t3"]);
    expect(toc().children.map((node) => node.attrs.styleId)).toEqual(["TOCHeading", "TOC1", "TOC2"]);
    const names = getBookmarks(editor.state.doc).map((bookmark) => bookmark.name);
    expect(names).toHaveLength(2);
    editor.cursor("text").run(setParagraphStyle("Heading1"), insertToc({ pageOf: () => 4 }));
    expect(toc().children.map((node) => node.textContent)).toEqual(["Contenido", "One\t4", "text\t4", "Two\t4"]);
    expect(getBookmarks(editor.state.doc).map((bookmark) => bookmark.name)).toEqual(expect.arrayContaining(names));
  });

  it("a new section keeps what the model does not know of the one it was cut from", () => {
    const parts = createParts();
    const { final } = parts.sections;
    const raw = "<w:pgBorders/><w:lnNumType w:countBy=\"1\"/>";
    const editor = new Harness(doc(p("onetwo")), { ...parts, sections: { final: { ...final, raw } } });
    editor.cursor("two").run(insertSectionBreak());
    expect(Object.values(editor.parts.sections).map((section) => section.raw)).toEqual([raw, raw]);
  });

  it("rebuilds contents that are a field without a control", () => {
    const edge = (label: string, xml: string): NodeJson => ({ type: "rawInline", attrs: { label, text: "", xml } });
    const start = (instr: string) => edge("fieldStart", `<w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>`);
    const end = edge("fieldEnd", "<w:r/>");
    const field = (instr: string) => [p([start(instr), t("One 9")]), p([start("PAGEREF x"), t("9"), end, t("Two")]), p([end])];
    const editor = new Harness(doc(p("Contents"), ...field('TOC \\h \\c "Figure"'), ...field("TOC \\o &quot;1-2&quot; \\h"), p("One", { styleId: "Heading1" })));
    expect(findToc(editor.state.doc)!.node.attrs.instr).toBe('TOC \\o "1-2" \\h');
    editor.cursor("Contents").undoable(() => editor.run(insertToc({ pageOf: () => 3 })));
    expect(editor.state.doc.children.map((node) => node.type.name)).toEqual(["paragraph", "paragraph", "paragraph", "paragraph", "sdtBlock", "paragraph"]);
    expect(findToc(editor.state.doc)!.node.children.map((node) => node.textContent)).toEqual(["One\t3"]);
  });

  it("the title of the contents has no number", () => {
    const base = withLists({ "1": {} });
    const parts = { ...base, styles: { ...base.styles, styles: { ...base.styles.styles } } };
    const heading = { ...BUILT_IN_STYLES.Heading1, paragraph: { ...BUILT_IN_STYLES.Heading1.paragraph, numbering: { numId: "1", level: 0 } } };
    parts.styles.styles.Heading1 = heading;
    const editor = new Harness(doc(p(), p("One", { styleId: "Heading1" })), parts);
    editor.selectRange(1).run(insertToc({ title: "Contents", pageOf: () => 1 }));
    expect(findToc(editor.state.doc)!.node.children.map((node) => node.textContent)).toEqual(["Contents", "1.\tOne\t1"]);
    expect(getResolver(editor.parts).resolveParagraph({ styleId: "TOCHeading" }).indentLeft).toBeUndefined();
  });

  it("captions count by label, and fields update", () => {
    const editor = new Harness(doc(p("a"), p("b")));
    editor.cursor("a").run(insertCaption("Figura", "Uno"));
    editor.cursor("b").run(insertCaption("Figura"));
    expect(editor.texts).toEqual(["a", "Figura 1. Uno", "b", "Figura 2"]);
    editor.undoable(() => editor.run(updateFields(({ text }) => String(Number(text) + 10))));
    expect(editor.texts[3]).toBe("Figura 12");
    const locked = new Harness(doc(p([{ type: "field", attrs: { instr: "PAGE", kind: "page", locked: true }, content: [t("1")] }])));
    locked.run(updateFields(() => "2"));
    expect(locked.texts).toEqual(["1"]);
  });

  it("captions stay outside tables and renumber the ones after them", () => {
    const editor = new Harness(doc(p("a"), table([["x"]]), p("b")));
    editor.cursor("b").run(insertCaption("Tabla", "Two"));
    editor.cursor("x").undoable(() => editor.run(insertCaption("Tabla", "One")));
    expect(editor.texts).toEqual(["a", "Tabla 1. One", "x", "b", "Tabla 2. Two"]);
    expect(editor.state.selection.$from.parent.textContent).toBe("Tabla 1. One");
    editor.cursor("x").run(insertCaption("Tabla", "", "below"));
    expect(editor.texts).toEqual(["a", "Tabla 1. One", "x", "Tabla 2", "b", "Tabla 3. Two"]);
  });

  it("links take the Hyperlink style and give it back", () => {
    const editor = new Harness(doc(p("go here")));
    editor.select("here").run(setLink({ href: "https://a.test/" }));
    const names = () => editor.paragraph(0).lastChild!.marks.map((mark) => mark.attrs.styleId ?? mark.type.name).sort();
    expect(names()).toEqual(["Hyperlink", "link"]);
    editor.cursor("here", 1).run(removeLink);
    expect(names()).toEqual([]);
  });

  it("saving leaves out deleted notes and comments, and undo brings them back", () => {
    const parts = createParts();
    const note = (text: string) => ({ type: "doc", content: [p(text)] });
    parts.comments = { 7: { id: "7", author: "A", doc: note("no place since it was opened"), resolved: false } };
    const editor = new Harness(doc(p("one"), p("two")), parts);
    editor.cursor("one", 3).run(insertNote("footnote", note("first")));
    editor.cursor("two", 3).run(insertNote("footnote", note("second")));
    editor.select("two").run(addComment("hi", { name: "B" }));
    const [comment] = Object.keys(editor.parts.comments).filter((id) => id !== "7");
    editor.run(replyToComment(comment, "yes", { name: "A" }));
    expect(partsForSaving(editor.state)).toBe(editor.parts);
    const at = editor.find("two");
    editor.selectRange(at - 1, at + 4).undoable(() => editor.dispatch(editor.state.tr.delete(at, at + 4)));
    const saved = partsForSaving(editor.state);
    expect(Object.keys(saved.footnotes)).toEqual(["1"]);
    expect(Object.keys(saved.comments)).toEqual(["7"]);
    expect(Object.keys(editor.parts.footnotes)).toEqual(["1", "2"]);
  });

  it("wraps a range in a bookmark with a free id", () => {
    const editor = new Harness(doc(p("abc")));
    const { tr } = editor.state;
    expect(wrapBookmark(tr, "_Ref1", 2, 3)).toBe("0");
    expect(wrapBookmark(tr, "_Ref2", 1, 6)).toBe("1");
    editor.dispatch(tr);
    expect(bookmarkText(editor.state.doc, "_Ref1")).toBe("b");
    expect(bookmarkText(editor.state.doc, "_Ref2")).toBe("abc");
  });

  it("a section goes on showing its headers when the break before it goes, as in Word", () => {
    const parts = createParts();
    const { final } = parts.sections;
    const story = (text: string) => ({ kind: "footer" as const, doc: doc(p(text)) });
    const start = (middle: boolean) => new Harness(doc(p("Uno fin", { sectionId: "a" }), p("Dos fin", { sectionId: "b" }), p("Tres fin")), {
      ...parts, stories: { fa: story("Pie A"), fb: story("Pie B") },
      sections: { a: { ...final, id: "a", footers: { default: "fa" } }, b: { ...final, id: "b", footers: middle ? { default: "fb" } : {} }, final },
    });
    /** The footer of its own of each section. Without one, it shows that of the one before. */
    const footers = ({ state, parts: { sections, stories, finalSectionId } }: Harness) =>
      [...state.doc.children.flatMap((node) => (node.attrs.sectionId as string | null) ?? []), finalSectionId].map((id) => {
        const own = sections[id].footers.default;
        return own ? stories[own].doc.content![0].content![0].text : "";
      });
    const change = (editor: Harness, from: string, to: string) => {
      editor.selectRange(editor.find(from, 4), editor.find(to, to.length - 4)).undoable(() => editor.type("X"));
      expect(editor.texts).toContain(`${from.slice(0, 4)}X fin`);
      return footers(editor);
    };
    expect(change(start(true), "Dos fin", "Tres fin")).toEqual(["Pie A", "Pie B"]);
    expect(change(start(true), "Uno fin", "Dos fin")).toEqual(["Pie B", ""]);
    expect(change(start(true), "Uno fin", "Tres fin")).toEqual(["Pie B"]);
    // The middle one took it from the first, which goes.
    expect(change(start(false), "Uno fin", "Dos fin")).toEqual(["Pie A", ""]);
    // The first is still there, and shows it.
    expect(change(start(false), "Dos fin", "Tres fin")).toEqual(["Pie A", ""]);
  });

  it("breaks, sections and page setup", () => {
    const editor = new Harness(doc(p("onetwo"), p("three")));
    editor.cursor("two").undoable(() => editor.run(insertLineBreak, insertPageBreak));
    expect(editor.state.doc.children.map((node) => node.children.map((child) => child.text ?? child.type.name))).toEqual([["one", "hardBreak"], ["pageBreak"], ["two"], ["three"]]);
    editor.undoable(() => editor.run(insertSectionBreak("nextPage")));
    const first = sectionIdAt(editor.state, 1);
    expect(first).not.toBe("final");
    expect(sectionIdAt(editor.state, editor.find("two"))).toBe("final");
    editor.run(setOrientation("landscape"));
    expect(editor.parts.sections.final.page).toMatchObject({ width: 16838, height: 11906, orientation: "landscape" });
    expect(editor.parts.sections[first].page.orientation).toBe("portrait");
    editor.cursor("two", 3).run(enter);
    expect(editor.state.doc.children.map((node) => node.attrs.sectionId)).toEqual([null, null, first, null, null, null]);
    editor.cursor("two").run(backspace);
    expect(editor.state.doc.children.map((node) => node.attrs.sectionId)).toEqual([null, null, null, null, null]);
  });

  it("inserts math", () => {
    const editor = new Harness(doc(p("x")));
    editor.cursor("x").run(insertMath("<m:oMath/>"));
    expect(editor.paragraph(0).firstChild!.type.name).toBe("math");
  });
});

describe("comments", () => {
  it("adds, overlaps, replies, resolves and deletes", () => {
    const editor = new Harness(doc(p("one two three")));
    editor.select("one", "two").undoable(() => editor.run(addComment("primero", ana)));
    editor.select("two", "three").undoable(() => editor.run(addComment("segundo", ana)));
    expect(marksAt(editor, "two")).toEqual(["comment", "comment"]);
    editor.undoable(() => editor.run(replyToComment("0", "respuesta", { name: "Luis" })));
    const threads = getCommentThreads(editor.state);
    expect(threads.map(({ comment, replies }) => [comment.id, replies.length])).toEqual([["0", 1], ["1", 0]]);
    expect(threads[0].comment.initials).toBe("AL");
    editor.undoable(() => editor.run(resolveComment("2")));
    expect(editor.parts.comments["0"].resolved).toBe(true);
    editor.undoable(() => editor.run(deleteComment("0")));
    expect(Object.keys(editor.parts.comments)).toEqual(["1"]);
    expect(marksAt(editor, "two")).toEqual(["comment"]);
    expect(marksAt(editor, "one")).toEqual([]);
  });
});

describe("find and replace", () => {
  const text = () => new Harness(doc(p([t("Casa y "), t("ca", { bold: true }), t("sa, casado")]), table([["casa", "x"]]), p("CASA.")));
  const texts = (editor: Harness) => getFind(editor.state).matches.map(({ from, to }) => editor.state.doc.textBetween(from, to));

  it("matches across marks, with case, whole word and regex", () => {
    const editor = text();
    editor.run(setFindQuery({ text: "casa" }));
    expect(texts(editor)).toEqual(["Casa", "casa", "casa", "casa", "CASA"]);
    editor.run(setFindQuery({ text: "casa", matchCase: true, wholeWord: true }));
    expect(texts(editor)).toEqual(["casa", "casa"]);
    editor.run(setFindQuery({ text: "ca(s)a(?=d)", regex: true }));
    expect(texts(editor)).toEqual(["casa"]);
    editor.run(setFindQuery({ text: "(", regex: true }));
    expect(getFind(editor.state).error).toBeTruthy();
    editor.run(setFindQuery({ text: "y (" }));
    expect(getFind(editor.state).matches).toEqual([]);
  });

  it("follows edits", () => {
    const editor = text();
    editor.run(setFindQuery({ text: "casa" }), findNext());
    editor.cursor("Casa", 2).type("-");
    expect(texts(editor)).toEqual(["casa", "casa", "casa", "CASA"]);
  });

  it("replaces one, then all, as one undo step", () => {
    const editor = text();
    editor.cursor("Casa").run(setFindQuery({ text: "casa" }), replaceCurrent("piso"));
    expect(editor.texts[0]).toBe("piso y casa, casado");
    editor.undoable(() => editor.run(replaceAll("nido")));
    expect(editor.texts).toEqual(["piso y nido, nidodo", "nido", "x", "nido."]);
    editor.run(setFindQuery({ text: "(n)(ido)", regex: true }), replaceAll("$2$1"));
    expect(editor.texts[1]).toBe("idon");
  });

  it("finds the text of a box, and leaves it when replacing", () => {
    const box = (textDoc: NodeJson): NodeJson => ({ type: "shape", attrs: { textDoc } });
    const old: NodeJson = { type: "rawInline", attrs: { xml: "<w:pict/>", label: "textBox", text: "casa casa" } };
    const editor = new Harness(doc(p([t("una casa"), box(doc(p([t("ca"), t("sa", { bold: true })]))), old])));
    editor.run(setFindQuery({ text: "casa" }));
    expect(getFind(editor.state).matches.map(({ from, isInside }) => [from, Boolean(isInside)])).toEqual([[5, false], [9, true], [10, true], [10, true]]);
    editor.run(replaceAll("piso"));
    expect(editor.state.doc.child(0).childCount).toBe(3);
    expect(getFind(editor.state).matches).toHaveLength(3);
    editor.run(replaceCurrent("x"));
    expect(editor.state.doc.child(0).childCount).toBe(3);
  });
});

describe("counts", () => {
  it("counts words, characters and the selection", () => {
    const editor = new Harness(doc(p([t("Hola mun"), t("do", { bold: true }), t(" 日本 👍")]), p(), table([["uno", "dos"]])));
    expect(getDocumentCounts(editor.state)).toEqual({ words: 7, characters: 18, charactersWithSpaces: 21, paragraphs: 3 });
    editor.select("mundo");
    expect(getSelectionCounts(editor.state)).toMatchObject({ words: 1, characters: 5 });
  });
});
