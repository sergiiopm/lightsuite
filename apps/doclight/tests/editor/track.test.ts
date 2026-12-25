import { describe, expect, it } from "vitest";
import {
  acceptAllChanges, acceptChange, addColumn, addComment, addRow, backspace, blocksToText, deleteForward, deleteRow, enter, getChanges,
  getDocumentCounts, goToChange, mergeCells, rejectAllChanges, rejectChange, setParagraph, setParagraphStyle, setRun,
  setTrackChanges, toggleList, toggleRun,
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
