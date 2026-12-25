import { describe, expect, it } from "vitest";
import { acceptAllChanges, backspace, deleteForward, getChanges, insertField, insertNote, rejectAllChanges, setStory, setTrackChanges, toggleRun } from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { Harness, doc, p, t } from "./helpers";

const field = (text: string): NodeJson => ({ type: "field", attrs: { instr: "PAGE", kind: "page" }, content: [t(text)] });
const mark = (edge: "Start" | "End", id = "1"): NodeJson => ({ type: `bookmark${edge}`, attrs: { id, name: edge === "Start" ? "_Ref1" : null } });
const long = (edge: "Start" | "End"): NodeJson => ({ type: "rawInline", attrs: { label: `field${edge}`, xml: `<w:r><w:fldChar w:fldCharType="${edge}"/></w:r>`, text: "" } });
/** "a {field} [bookmark] <long field>" */
const shape = (editor: Harness) => Array.from({ length: editor.state.doc.childCount }, (_, index) => {
  let text = "";
  editor.state.doc.child(index).forEach((node) => {
    const label = String(node.attrs.label ?? node.type.name);
    text += node.isText ? node.text : label === "field" ? `{${node.textContent}}`
      : ({ bookmarkStart: "[", bookmarkEnd: "]", fieldStart: "<", fieldEnd: ">" }[label] ?? "*");
  });
  return text;
});

describe("a deletion that cuts a field", () => {
  const original = () => new Harness(doc(p([t("one "), field("1234"), t(" two")]), p([t("x "), field("5678"), t(" y")])));

  it.each([false, true])("keeps the rest of the field, and nothing enters it, tracking %s", (tracking) => {
    const cuts: [from: number, to: number, left: string[]][] = [
      [3, 8, ["on{34} two", "x {5678} y"]], // into the field
      [8, 12, ["one {12}two", "x {5678} y"]], // out of it
      [8, 23, ["one {12}{8} y"]], // from one to another
      [6, 10, ["one  two", "x {5678} y"]], // all of its text and nothing else
    ];
    for (const [from, to, left] of cuts) {
      const editor = original();
      const start = editor.state.doc;
      editor.run(setTrackChanges(tracking));
      editor.selectRange(from, to).run(backspace);
      if (tracking) {
        expect(getChanges(editor.state).length).toBeGreaterThan(0);
        const rejected = new Harness(editor.state.doc.toJSON(), editor.parts);
        rejected.run(rejectAllChanges);
        expect(rejected.state.doc.toJSON()).toEqual(start.toJSON());
        editor.run(acceptAllChanges);
      }
      expect(shape(editor), `${from}-${to}`).toEqual(left);
    }
  });

  it("is tracked when it comes from the browser", () => {
    const editor = original();
    editor.run(setTrackChanges(true));
    editor.selectRange(3, 8).dispatch(editor.state.tr.deleteSelection());
    editor.run(acceptAllChanges);
    expect(shape(editor)[0]).toBe("on{34} two");
  });

  it("Delete at the end of a field takes what follows it", () => {
    const editor = original();
    editor.selectRange(10).run(deleteForward);
    expect(shape(editor)).toEqual(["one {1234}two", "x {5678} y"]);
  });
});

describe("a field that is a change", () => {
  const marksOf = (editor: Harness, name = "field") => {
    const found: string[][] = [];
    editor.state.doc.descendants((node) => { if (node.type.name === name) found.push(node.marks.map((item) => item.type.name)); });
    return found;
  };
  it("is deleted code and all, at once or by letters, and comes back whole", () => {
    for (const cuts of [[[2, 13]], [[6, 8], [8, 10]]]) {
      const editor = new Harness(doc(p([t("one "), field("1234"), t(" two")])));
      const start = editor.state.doc;
      editor.run(setTrackChanges(true));
      for (const [from, to] of cuts) editor.selectRange(from, to).run(backspace);
      expect(marksOf(editor)).toEqual([["deletion"]]);
      expect(getChanges(editor.state)).toHaveLength(1);
      const accepted = new Harness(editor.state.doc.toJSON(), editor.parts);
      accepted.run(acceptAllChanges);
      expect(marksOf(accepted)).toEqual([]);
      editor.run(rejectAllChanges);
      expect(editor.state.doc.eq(start)).toBe(true);
    }
  });

  it("is new code and all, also when it has no text", () => {
    const editor = new Harness(doc(p("one")));
    editor.run(setTrackChanges(true));
    editor.cursor("one", 3).run(insertField("PAGE", "page", "4"), insertField("DATE", "date", ""));
    expect(marksOf(editor)).toEqual([["insertion"], ["insertion"]]);
    const accepted = new Harness(editor.state.doc.toJSON(), editor.parts);
    accepted.run(acceptAllChanges);
    expect(marksOf(accepted)).toEqual([[], []]);
    editor.run(rejectAllChanges);
    expect(shape(editor)).toEqual(["one"]);
  });
});

describe("a deletion that takes one end", () => {
  const marked = () => new Harness(doc(p([mark("Start"), t("one"), mark("End")]), p([mark("Start", "2"), t("two"), mark("End", "2")]), p([t("a"), long("Start"), t("b")]), p([t("c"), long("End")])));

  it.each([false, true])("shortens bookmarks and long fields, tracking %s", (tracking) => {
    const editor = marked();
    editor.run(setTrackChanges(tracking));
    editor.selectRange(3, 11).run(backspace); // "o" and "o" are left
    editor.selectRange(editor.find("a"), editor.find("b") + 1).run(backspace);
    if (tracking) editor.run(acceptAllChanges);
    expect(shape(editor)).toEqual(["[o][o]", "<", "c>"]);
  });

  it("takes a whole one away, and undo brings back what there was", () => {
    const editor = marked();
    const start = editor.state.doc;
    editor.selectRange(1, 6).run(backspace);
    expect(shape(editor)[0]).toBe("");
    editor.undo();
    expect(editor.state.doc.eq(start)).toBe(true);
    editor.selectRange(3, 11).run(backspace);
    editor.undo();
    expect(editor.state.doc.eq(start)).toBe(true);
  });
});

it("writing a note does not change what is typed after its mark", () => {
  const editor = new Harness(doc(p("Before")));
  editor.cursor("Before", 6).run(insertNote("footnote"));
  const [id] = Object.keys(editor.parts.footnotes);
  editor.run(setStory("footnotes", id, doc(p("The note"))));
  editor.type(" after");
  expect(editor.paragraph(0).lastChild!.text).toBe(" after");
  expect(editor.paragraph(0).lastChild!.marks).toEqual([]);
  editor.run(toggleRun("bold"), setStory("footnotes", id, doc(p("The note, longer"))));
  editor.type("!");
  expect(editor.paragraph(0).lastChild!.marks.map((item) => item.type.name)).toEqual(["bold"]);
});
