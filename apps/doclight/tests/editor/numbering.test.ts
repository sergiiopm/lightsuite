import { describe, expect, it } from "vitest";
import {
  changeListLevel, continueNumbering, createListLevels, enter, backspace, formatNumber, getContext, getOutline, listLabelAt,
  restartNumbering, setParagraph, structureKey, tab, toggleList,
} from "@/editor/core";
import type { NumberingLevel } from "@/model/document";
import { Harness, doc, li, p, table, withLists } from "./helpers";

function labels(editor: Harness): (string | null)[] {
  const all: (string | null)[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.isTextblock) all.push(listLabelAt(editor.state, pos));
    return !node.isTextblock;
  });
  return all;
}
/** What a fresh analysis of the same document gives. */
const recomputed = (editor: Harness) => labels(new Harness(editor.state.doc.toJSON(), editor.parts));

const outline = () => createListLevels("outline");
const patch = (levels: NumberingLevel[], at: number, change: Partial<NumberingLevel>) =>
  levels.map((level, index) => (index === at ? { ...level, ...change } : level));

describe("number formats", () => {
  it.each([
    [4, "lowerRoman", "iv"], [1994, "upperRoman", "MCMXCIV"], [27, "lowerLetter", "aa"], [28, "upperLetter", "BB"], [3, "decimalZero", "03"],
    [12, "decimalZero", "12"], [22, "ordinal", "22nd"], [13, "ordinal", "13th"], [21, "cardinalText", "Twenty-one"], [20, "ordinalText", "Twentieth"],
    [5, "chicago", "**"], [255, "hex", "FF"], [3, "decimalEnclosedCircle", "③"], [21, "decimalEnclosedCircle", "21"], [7, "numberInDash", "- 7 -"],
    [12, "japaneseCounting", "十二"], [105, "chineseCounting", "一百〇五"], [2, "russianLower", "б"], [9, "none", ""], [9, "somethingNew", "9"],
  ])("%i as %s is %s", (value, format, expected) => expect(formatNumber(value, format)).toBe(expected));
});

describe("labels", () => {
  it("counts levels and restarts the deeper ones", () => {
    const editor = new Harness(doc(li("a", "1"), li("b", "1", 1), li("c", "1", 1), li("d", "1"), li("e", "1", 1), li("f", "1", 2)), withLists({ 1: { levels: outline() } }));
    expect(labels(editor)).toEqual(["1.", "1.1.", "1.2.", "2.", "2.1.", "2.1.1."]);
  });

  it("defines the levels an item is demoted to", () => {
    const short = (text: string) => [{ ...createListLevels("decimal")[0], text, paragraph: { indentLeft: 800, firstLine: -440 } }];
    const editor = new Harness(doc(li("a", "1"), li("b", "1"), li("c", "1")), withLists({ 1: { levels: short("%1)") } }));
    editor.cursor("b").undoable(() => editor.run(changeListLevel(1)));
    expect(labels(editor)).toEqual(["1)", "a)", "2)"]);
    expect(editor.parts.numbering.lists["1"]).toMatchObject({ dirty: true, levels: { length: 9 } });
    expect(editor.parts.numbering.lists["1"].levels[1].paragraph).toEqual({ indentLeft: 1520, firstLine: -360 });
  });

  it("starts skipped levels at their first value", () => {
    const editor = new Harness(doc(li("a", "1", 2), li("b", "1", 0)), withLists({ 1: { levels: outline() } }));
    expect(labels(editor)).toEqual(["1.1.1.", "2."]);
  });

  it("continues lists that share the abstract definition, and restarts with startOverride", () => {
    const parts = withLists({
      1: { abstractId: "7" }, 2: { abstractId: "7" }, 3: { abstractId: "7", levels: patch(createListLevels("decimal"), 0, { startOverride: 5 }) },
    });
    const editor = new Harness(doc(li("a", "1"), li("b", "2"), li("c", "3"), li("d", "3"), li("e", "1")), parts);
    expect(labels(editor)).toEqual(["1.", "2.", "5.", "6.", "7."]);
  });

  it("honors restartAfter and legal numbering", () => {
    const levels = patch(patch(outline(), 0, { format: "upperRoman" }), 1, { restartAfter: 0, legal: true });
    const editor = new Harness(doc(li("a", "1"), li("b", "1", 1), li("c", "1"), li("d", "1", 1)), withLists({ 1: { levels } }));
    expect(labels(editor)).toEqual(["I.", "1.1.", "II.", "2.2."]);
  });

  it("numbers headings through their style and shows them in the outline", () => {
    const parts = withLists({ 1: { levels: outline() } }, [
      { id: "H1", name: "heading 1", type: "paragraph", paragraph: { outlineLevel: 0, numbering: { numId: "1", level: 0 } } },
      { id: "H2", name: "heading 2", type: "paragraph", paragraph: { outlineLevel: 1, numbering: { numId: "1", level: 1 } } },
    ]);
    const editor = new Harness(doc(p("A", { styleId: "H1" }), p("x"), p("B", { styleId: "H2" }), p("C", { styleId: "H1", numbering: { numId: "0", level: 0 } })), parts);
    expect(getOutline(editor.state).map(({ label, text, level }) => [label, text, level])).toEqual([["1.", "A", 0], ["1.1.", "B", 1], [null, "C", 0]]);
  });

  it("numbers inside tables in document order", () => {
    const editor = new Harness(doc(li("a", "1"), table([[{ type: "tableCell", content: [li("b", "1")] }, { type: "tableCell", content: [li("c", "1")] }]]), li("d", "1")), withLists({ 1: {} }));
    expect(labels(editor)).toEqual(["1.", "2.", "3.", "4."]);
  });
});

describe("incremental update", () => {
  it("keeps other entries when typing", () => {
    const editor = new Harness(doc(...Array.from({ length: 600 }, (_, index) => li(`item ${index}`, "1"))), withLists({ 1: {} }));
    const before = structureKey.getState(editor.state)!;
    editor.cursor("item 300", 4).type("x");
    const after = structureKey.getState(editor.state)!;
    expect(after.entries.filter((entry, index) => entry !== before.entries[index])).toHaveLength(1);
    expect(labels(editor)).toEqual(recomputed(editor));
  });

  it("matches a full recount after many random edits", () => {
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 16807) % 2147483647) % limit;
    const parts = withLists({ 1: { levels: outline() }, 2: {}, 3: { abstractId: "2" } });
    const editor = new Harness(doc(
      ...Array.from({ length: 40 }, (_, index) => (index % 3 ? li(`w${index}`, String(1 + (index % 3)), index % 2) : p(`w${index}`))),
      table([[{ type: "tableCell", content: [li("in", "1"), p("side")] }, "z"], ["y", "x"]]), li("end", "1"), p("last"),
    ), parts);
    for (let step = 0; step < 300; step += 1) {
      const pos = 1 + random(editor.state.doc.content.size - 2);
      const $pos = editor.state.doc.resolve(pos);
      if (!$pos.parent.isTextblock) continue;
      editor.selectRange(pos);
      const action = random(9);
      if (action < 3) editor.type("q");
      else if (action === 3) editor.run(enter);
      else if (action === 4) editor.run(backspace);
      else if (action === 5) editor.run(toggleList(random(2) ? "bullet" : "decimal"));
      else if (action === 6) editor.run(changeListLevel(random(2) ? 1 : -1));
      else if (action === 7) editor.undo();
      else editor.run(setParagraph({ contextualSpacing: random(2) === 1 }));
      expect(labels(editor)).toEqual(recomputed(editor));
    }
    const draw = (harness: Harness) => {
      const all: string[] = [];
      harness.state.doc.descendants((node, pos) => {
        for (const deco of structureKey.getState(harness.state)!.decorations.find(pos, pos + node.nodeSize)) {
          if (deco.from === pos && deco.to === pos + node.nodeSize) all.push(`${pos}${JSON.stringify((deco as unknown as { type: { attrs: object } }).type.attrs)}`);
        }
      });
      return all.sort();
    };
    expect(draw(editor)).toEqual(draw(new Harness(editor.state.doc.toJSON(), editor.parts)));
  });
});

describe("list commands", () => {
  it("toggles, joins the neighbouring list and undoes", () => {
    const editor = new Harness(doc(p("a"), p("b"), p("c")));
    editor.select("a", "b").undoable(() => editor.run(toggleList("decimal")));
    expect(labels(editor)).toEqual(["1.", "2.", null]);
    editor.cursor("c").run(toggleList("decimal"));
    expect(labels(editor)).toEqual(["1.", "2.", "3."]);
    expect(Object.keys(editor.parts.numbering.lists)).toHaveLength(1);
    editor.cursor("b").undoable(() => editor.run(toggleList("decimal")));
    expect(labels(editor)).toEqual(["1.", null, "2."]);
    expect(editor.paragraph(1).attrs.styleId).toBeNull();
  });

  it("indents with Tab and leaves the list with Enter on empty items", () => {
    const editor = new Harness(doc(li("a", "1"), li("b", "1")), withLists({ 1: {} }));
    editor.cursor("b").undoable(() => editor.run(tab));
    expect(labels(editor)).toEqual(["1.", "a."]);
    editor.cursor("b", 1).run(enter);
    expect(labels(editor)).toEqual(["1.", "a.", "b."]);
    editor.run(enter);
    expect(labels(editor)).toEqual(["1.", "a.", "2."]);
    editor.run(enter);
    expect(labels(editor)).toEqual(["1.", "a.", null]);
  });

  it("removes the number first with Backspace, then the indent, then joins", () => {
    const editor = new Harness(doc(li("a", "1"), li("b", "1")), withLists({ 1: {} }));
    editor.cursor("b").run(backspace);
    expect(labels(editor)).toEqual(["1.", null]);
    expect(editor.paragraph(1).attrs.indentLeft).toBe(720);
    editor.run(backspace, backspace);
    expect(editor.texts).toEqual(["ab"]);
  });

  it("restarts and continues", () => {
    const editor = new Harness(doc(li("a", "1"), li("b", "1"), li("c", "1")), withLists({ 1: {} }));
    editor.cursor("b").undoable(() => editor.run(restartNumbering()));
    expect(labels(editor)).toEqual(["1.", "1.", "2."]);
    editor.run(continueNumbering);
    expect(labels(editor)).toEqual(["1.", "2.", "3."]);
  });

  it("describes the list for the toolbar", () => {
    const editor = new Harness(doc(li("a", "1"), li("b", "1")), withLists({ 1: {} }));
    expect(getContext(editor.cursor("b").state)).toMatchObject({ kind: "list", list: { kind: "decimal", numId: "1", level: 0, label: "2." } });
  });
});
