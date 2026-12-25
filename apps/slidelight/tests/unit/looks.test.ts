import { EditorState, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { describe, expect, test } from "vitest";
import { backspace, enter, paste, typed } from "~/script/commands";
import { inline, newLineId, runsOf, schema, slideNode } from "~/script/schema";

/** A line where "one" has a look, " two" has none and " three" has another. */
function state(at: number): EditorState {
  const doc = schema.node("doc", null, [slideNode({ id: 256, title: [{ text: "T" }], notes: "", lines: [
    { id: newLineId(), list: "none", level: 0, runs: [{ text: "one", look: "a" }, { text: " two" }, { text: " three", look: "b", bold: true }] },
  ] })]);
  // The slide, its title and the line come before.
  return EditorState.create({ doc, selection: TextSelection.create(doc, 5 + at) });
}
const after = (now: EditorState, ...commands: Command[]): EditorState => {
  for (const command of commands) command(now, (tr: Transaction) => { now = now.apply(tr); });
  return now;
};
const lines = (now: EditorState) => now.doc.firstChild!.children.filter((node) => node.type === schema.nodes.line).map((node) => runsOf(node).map(({ text, look, bold }) => `${bold ? "*" : ""}${text}${look ? `{${look}}` : ""}`).join("|"));

describe("the look of letters", () => {
  test("goes with both halves of a line and comes back with them", () => {
    const split = after(state(9), enter);
    expect(lines(split)).toEqual(["one{a}| two|* t{b}", "*hree{b}"]);
    expect(lines(after(split, backspace))).toEqual(["one{a}| two|* three{b}"]);
  });
  test("what is typed has that of the letter before", () => {
    const now = state(3);
    expect(lines(now.apply(typed(now, "s")))).toEqual(["ones{a}| two|* three{b}"]);
  });
  test("a text pasted from elsewhere takes the one around it, and one with its own keeps it", () => {
    const now = state(2);
    const put = (look?: string) => lines(now.apply(paste(now, { slides: [{ lines: [{ text: "X", runs: [{ text: "X", ...(look && { look }) }], list: "none", level: 0 }], notes: "" }] }, "X")!));
    expect(put()).toEqual(["onXe{a}| two|* three{b}"]);
    expect(put("c")).toEqual(["on{a}|X{c}|e{a}| two|* three{b}"]);
  });
  test("a look is part of what makes two runs different", () => {
    expect(inline([{ text: "a", look: "a" }, { text: "b" }])).toHaveLength(2);
  });
});
