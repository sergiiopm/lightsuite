import { GapCursor } from "@tiptap/pm/gapcursor";
import { closeHistory, redoDepth, undoDepth } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import { AllSelection, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it, vi } from "vitest";
import {
  addColumn, addComment, addRow, backspace, bringState, bringVersion, deleteRow, enter, getParts, insertNote, insertPageBreak, insertTable, keepState, keepVersion,
  mergeCells, replaceParts, setParagraph, setPart, setTrackChanges, toggleList, toggleRun,
} from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { Harness, doc, p, t, table } from "./helpers";

const ana = { name: "Ana", initials: "A" };
const change = (editor: Harness, ...work: (() => unknown)[]) => work.forEach((one) => {
  editor.dispatch(closeHistory(editor.state.tr));
  one();
});
/** As it goes: only what JSON has. */
const sent = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The same document in another window. */
function moved(editor: Harness, limit?: number): Harness {
  const { body, parts, kept } = sent({ body: editor.state.doc.toJSON() as NodeJson, parts: editor.parts, kept: keepState(editor.state, limit) });
  const other = new Harness(body, parts);
  other.dispatch(bringState(other.state, kept));
  return other;
}

const seen = (editor: Harness) => ({ doc: editor.state.doc.toJSON() as unknown, parts: sent(editor.parts), selection: editor.state.selection.toJSON() as unknown });
/** Everything back and then everything again, step by step, in both. */
function sameHistory(editor: Harness, other: Harness): void {
  expect(seen(other)).toEqual(seen(editor));
  expect([undoDepth(other.state), redoDepth(other.state)]).toEqual([undoDepth(editor.state), redoDepth(editor.state)]);
  for (const step of ["undo", "redo"] as const) {
    for (let more = true; more;) {
      more = editor[step]();
      expect(other[step]()).toBe(more);
      expect(seen(other)).toEqual(seen(editor));
      other.state.doc.check();
    }
  }
}

describe("a document in another window", () => {
  it("undoes and does again the same changes", () => {
    const editor = new Harness(doc(p("One two three"), p("Four five"), table([["a", "b"], ["c", "d"]]), p("End")));
    change(
      editor,
      () => editor.cursor("two").type("new "),
      () => editor.select("Four").run(toggleRun("bold")),
      () => editor.cursor("five").run(enter),
      () => editor.cursor("a").run(addRow("after")),
      () => editor.selectCells([0, 0], [0, 1]).run(mergeCells),
      () => editor.select("three").run(addComment("Why three", ana)),
      () => editor.cursor("End").run(insertNote("footnote"), insertPageBreak),
      () => editor.select("One", "three").run(toggleList("bullet"), setParagraph({ align: "center" })),
      () => editor.select("new two").run(backspace),
    );
    expect(undoDepth(editor.state)).toBeGreaterThan(8);
    sameHistory(editor, moved(editor));
  });

  it("goes with something undone, and typing there forgets it as always", () => {
    const editor = new Harness(doc(p("One")));
    change(editor, () => editor.cursor("One", 3).type(" two"), () => editor.type(" three"), () => editor.run(enter));
    editor.undo();
    editor.undo();
    const other = moved(editor);
    sameHistory(editor, other);
    other.undo();
    other.undo();
    other.type("!");
    expect([other.texts, redoDepth(other.state)]).toEqual([["One two!"], 0]);
    other.undo();
    expect(other.texts).toEqual(["One two"]);
  });

  it("does not join what is typed there with what was typed before", () => {
    const editor = new Harness(doc(p("")));
    editor.type("before");
    const other = moved(editor);
    other.type(" after");
    other.undo();
    expect(other.texts).toEqual(["before"]);
  });

  it("goes on twice", () => {
    const editor = new Harness(doc(p("One"), p("Two")));
    change(editor, () => editor.cursor("One").type("a"), () => editor.cursor("Two").type("b"));
    const second = moved(editor);
    change(second, () => second.cursor("Two").type("c"));
    const third = moved(second);
    third.undo();
    third.undo();
    third.undo();
    expect(third.texts).toEqual(["One", "Two"]);
  });

  it("keeps what moved the text without being undone", () => {
    const editor = new Harness(doc(p("One"), p("Two")));
    change(editor, () => editor.cursor("Two", 3).type(" more"));
    const add = (text: string) => editor.dispatch(editor.state.tr.insertText(text, 1).setMeta("addToHistory", false));
    add("First. ");
    change(editor, () => editor.cursor("Two").type("And "));
    add("Zero. ");
    editor.undo();
    add("Minus. ");
    sameHistory(editor, moved(editor));
  });

  it("undoes tracked changes and what is outside the text", () => {
    const editor = new Harness(doc(p("One two")));
    change(
      editor,
      () => editor.run(setTrackChanges(true)),
      () => editor.select("two").type("three"),
      () => editor.dispatch(setPart(editor.state, editor.state.tr, ["settings", "evenAndOddHeaders"], true)),
      () => editor.dispatch(setPart(editor.state, editor.state.tr, ["stories", "h1"], { kind: "header", doc: doc(p("Header")) })),
      () => editor.dispatch(setPart(editor.state, editor.state.tr, ["stories", "h1"], undefined)),
    );
    editor.dispatch(replaceParts(editor.state.tr, { ...editor.parts, finalSectionId: "other" }));
    sameHistory(editor, moved(editor));
  });

  it("keeps every kind of selection", () => {
    const editor = new Harness(doc(p([t("One "), { type: "image", attrs: { mediaId: "m", width: 10, height: 10 } }]), table([["a", "b"], ["c", "d"]]), p("End")));
    const places: (() => unknown)[] = [
      () => editor.select("One", "End"),
      () => editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4, 1))),
      () => editor.selectNode("image"),
      () => editor.selectCells([0, 1], [1, 0]),
      () => editor.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc))),
    ];
    for (const place of places) {
      place();
      const other = moved(editor);
      expect(other.state.selection.toJSON()).toEqual(editor.state.selection.toJSON());
      expect(other.state.selection.constructor).toBe(editor.state.selection.constructor);
    }
    // Before a table that begins the document.
    const alone = new Harness(doc(table([["a"]]), p("")));
    alone.dispatch(alone.state.tr.setSelection(new GapCursor(alone.state.doc.resolve(0))));
    expect(moved(alone).state.selection).toBeInstanceOf(GapCursor);
  });

  it("leaves the oldest changes when there are too many, and never half of one", () => {
    const editor = new Harness(doc(p("One")));
    for (let round = 0; round < 6; round += 1) change(editor, () => editor.cursor("One").run(insertTable({ rows: 2, cols: 2 })), () => editor.cursor("One").run(enter));
    const all = JSON.stringify(keepState(editor.state).done).length;
    const other = moved(editor, all / 2);
    const depth = undoDepth(other.state);
    expect(depth).toBeGreaterThan(2);
    expect(depth).toBeLessThan(undoDepth(editor.state));
    for (let step = 0; step < depth; step += 1) {
      editor.undo();
      expect(other.undo()).toBe(true);
      expect(other.state.doc.toJSON()).toEqual(editor.state.doc.toJSON());
    }
    expect(other.undo()).toBe(false);
  });

  it("arrives even if what can be undone cannot be read", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const editor = new Harness(doc(p("One")));
    editor.cursor("One", 3).type(" two");
    const kept = sent(keepState(editor.state));
    kept.done[0].step = { stepType: "of another version" };
    const other = new Harness(editor.state.doc.toJSON() as NodeJson);
    other.dispatch(bringState(other.state, kept));
    expect([other.texts, undoDepth(other.state), quiet.mock.calls.length]).toEqual([["One two"], 0, 1]);
    quiet.mockRestore();
    other.type("!");
    other.undo();
    expect(other.texts).toEqual(["One two"]);
  });

  it("goes the same after many changes in any order", () => {
    // Always the same numbers, so that a failure can be seen again.
    let seed = 7;
    const dice = (sides: number) => ((seed = (seed * 48271) % 2147483647) % sides);
    for (let round = 0; round < 25; round += 1) {
      const editor = new Harness(doc(p("One two three"), p("Four five six"), table([["a", "b"], ["c", "d"]]), p("Seven eight")));
      const anywhere = () => {
        const { doc: now } = editor.state;
        const [a, b] = [dice(now.content.size), dice(now.content.size)];
        editor.dispatch(editor.state.tr.setSelection(TextSelection.between(now.resolve(a), now.resolve(dice(3) ? a : b))));
      };
      const work: (() => unknown)[] = [
        () => editor.type("abc"), () => editor.run(enter), () => editor.run(backspace), () => editor.run(toggleRun("bold")), () => editor.run(toggleList("decimal")),
        () => editor.run(addColumn("after")), () => editor.run(deleteRow), () => editor.run(insertTable({ rows: 2, cols: 2 })), () => editor.run(addComment("x", ana)),
        () => editor.undo(), () => editor.undo(), () => editor.redo(), () => editor.run(setTrackChanges(dice(2) > 0)),
        () => editor.dispatch(editor.state.tr.insertText("z", 1).setMeta("addToHistory", false)),
      ];
      for (let count = 0; count < 30; count += 1) {
        anywhere();
        change(editor, work[dice(work.length)]);
      }
      sameHistory(editor, moved(editor));
    }
  });
});

describe("what the file has", () => {
  it("shares with the document the blocks that did not change", () => {
    const editor = new Harness(doc(p("One"), p("Two"), p("Three"), p("Four")));
    const file = editor.state.doc;
    change(editor, () => editor.cursor("Two").type("new "), () => editor.cursor("new Two").run(insertTable({ rows: 1, cols: 1 })), () => editor.cursor("Four").run(enter));
    const kept = sent(keepVersion(file, editor.state.doc));
    expect(kept.map((block) => typeof block)).toEqual(["number", "object", "number", "object"]);

    const other = moved(editor);
    const there = bringVersion(kept, other.state.doc);
    expect(there.toJSON()).toEqual(file.toJSON());
    const shared = (a: PmNode, b: PmNode) => a.children.filter((block) => b.children.includes(block)).length;
    expect(shared(there, other.state.doc)).toBe(2);
    // Undone until it is what the file has.
    while (other.undo());
    expect(other.state.doc.eq(there)).toBe(true);
    expect(getParts(other.state)).toEqual(sent(editor.parts));
  });
});
