import { describe, expect, it } from "vitest";
import { addComment, replyToComment, resolveComment, setTrackChanges, toggleRun } from "@/editor/core";
import { getReviewItems, itemAt, nextItem, resolveItem, type ChangeItem } from "@/features/review/items";
import { placeNotes } from "@/features/review/place";
import { Harness, doc, p } from "../editor/helpers";

const items = (h: Harness) => getReviewItems(h.state);
const change = (h: Harness, index = 0) => items(h)[index] as ChangeItem;

describe("margin items", () => {
  it("reads threads in order and leaves resolved ones out", () => {
    const h = new Harness(doc(p("one two"), p("three four")));
    h.select("three").run(addComment("later", { name: "Ana" }));
    h.select("two").run(addComment("first", { name: "Luis" }), replyToComment("1", "yes", { name: "Ana" }));
    expect(items(h).map((item) => item.type === "comment" && [item.comment.author, item.replies.length])).toEqual([["Luis", 1], ["Ana", 0]]);
    h.run(resolveComment("1"));
    expect(items(h)).toHaveLength(1);
    expect(getReviewItems(h.state, { resolved: true })).toHaveLength(2);
  });

  it("joins a deletion and the text that replaces it, and undoes both at once", () => {
    const h = new Harness(doc(p("the old text")));
    h.run(setTrackChanges(true));
    h.select("old");
    h.dispatch(h.state.tr.insertText("new"));
    expect(items(h)).toHaveLength(1);
    expect(change(h)).toMatchObject({ kind: "replacement", inserted: "new", deleted: "old" });
    h.undoable(() => h.run(resolveItem(change(h), true)));
    expect(h.texts).toEqual(["the new text"]);
    h.undo();
    h.run(resolveItem(change(h), false));
    expect(h.texts).toEqual(["the old text"]);
  });

  it("joins a deletion across paragraphs and keeps formats apart", () => {
    const h = new Harness(doc(p("aaa bbb"), p("ccc ddd"), p("eee")));
    h.run(setTrackChanges(true));
    h.select("bbb", "ccc");
    h.dispatch(h.state.tr.deleteSelection());
    h.select("eee").run(toggleRun("bold"));
    expect(items(h).map((item) => item.type === "change" && item.kind)).toEqual(["deletion", "format"]);
    h.run(resolveItem(change(h), true));
    expect(h.texts).toEqual(["aaa  ddd", "eee"]);
  });

  it("finds the narrowest item and goes round", () => {
    const h = new Harness(doc(p("one two three")));
    h.select("one", "three").run(addComment("all", { name: "A" }));
    h.select("two").run(addComment("word", { name: "A" }));
    const list = items(h);
    expect(itemAt(list, h.find("two", 1))).toMatchObject({ comment: { id: "1" } });
    expect(itemAt(list, h.find("one", 1))).toMatchObject({ comment: { id: "0" } });
    expect(nextItem(list, h.find("two"), 1)).toBe(list[0]);
  });
});

describe("placement", () => {
  it("leaves room between notes and holds the active one", () => {
    expect(placeNotes([10, 20, 200], [50, 50, 50], -1, 10)).toEqual([10, 70, 200]);
    expect(placeNotes([100, 110, 120], [50, 50, 50], 1, 10)).toEqual([50, 110, 170]);
    expect(placeNotes([0, 10], [50, 50], 1, 10)).toEqual([0, 60]);
  });
  it("never overlaps", () => {
    let seed = 7;
    const rnd = (max: number) => (seed = (seed * 16807) % 2147483647) % max;
    for (let round = 0; round < 200; round += 1) {
      const anchors = Array.from({ length: 1 + rnd(40) }, () => rnd(1500)).sort((a, b) => a - b);
      const heights = anchors.map(() => 20 + rnd(150));
      const active = rnd(anchors.length + 1) - 1;
      const tops = placeNotes(anchors, heights, active, 8);
      tops.forEach((top, index) => expect(top).toBeGreaterThanOrEqual(index ? tops[index - 1] + heights[index - 1] + 8 : 0));
    }
  });
});
