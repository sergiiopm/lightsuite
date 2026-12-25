import { EditorState, TextSelection } from "prosemirror-state";
import { expect, test } from "vitest";
import { addressIn, linkAt, linkFromTyping, paste, setLink } from "~/script/commands";
import { inline, newLineId, runsOf, schema, slideNode } from "~/script/schema";
import type { Run } from "~/app/model";

const runs: Run[] = [{ text: "ve a " }, { text: "la ", link: "https://a.es" }, { text: "web", bold: true, link: "https://a.es" }, { text: " ya" }];
/** One slide with one line, and the selection inside it. */
function line(said: Run[], from: number, to = from): EditorState {
  const doc = schema.node("doc", null, [slideNode({ id: 256, title: [], notes: "nota", lines: [{ id: newLineId(), runs: said, list: "none", level: 0 }] })]);
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, 4 + from, 4 + to)));
}
const said = (state: EditorState) => runsOf(state.doc.child(0).child(1));
const typed = (text: string) => {
  const state = line([{ text }], text.length);
  const tr = linkFromTyping(state);
  return tr ? said(state.apply(tr)).filter(({ link }) => link).map(({ text: word, link }) => `${word} > ${link}`).join() : null;
};

test("runs keep their links on the way in and out", () => {
  expect(runsOf(schema.nodes.line.create(null, inline(runs)))).toEqual(runs);
});
test("a link is found at its ends and in the middle, whatever its style", () => {
  expect(linkAt(line(runs, 4))).toBeNull();
  for (const at of [5, 7, 8, 11]) expect(linkAt(line(runs, at))).toMatchObject({ href: "https://a.es", from: 9, to: 15 });
  expect(linkAt(line(runs, 12))).toBeNull();
  expect(linkAt(line(runs, 2, 7))).toBeNull();
});
test("setting, changing and taking away", () => {
  const run = (state: EditorState, href: string | null, text?: string) => {
    let next = state;
    setLink(href, text)(state, (tr) => { next = state.apply(tr); });
    return said(next);
  };
  expect(run(line(runs, 7), null)).toEqual([{ text: "ve a la " }, { text: "web", bold: true }, { text: " ya" }]);
  expect(run(line(runs, 7), "#257").map(({ link }) => link)).toEqual([undefined, "#257", "#257", undefined]);
  expect(run(line([{ text: "hola" }], 0, 2), "https://b.es")).toEqual([{ text: "ho", link: "https://b.es" }, { text: "la" }]);
  expect(run(line([{ text: "hola" }], 4), "https://b.es", " aquí")).toEqual([{ text: "hola" }, { text: " aquí", link: "https://b.es" }]);
  expect(run(line([{ text: "hola" }], 4), "https://b.es")).toEqual([{ text: "hola" }]);
});
test("an address just written, without what ends the phrase", () => {
  expect(typed("mira https://a.es/x")).toBe("https://a.es/x > https://a.es/x");
  expect(typed("mira (www.a.es).")).toBe("www.a.es > https://www.a.es");
  expect(typed("https://a.org/x_(y)")).toBe("https://a.org/x_(y) > https://a.org/x_(y)");
  for (const text of ["hola", "https://", "www.", "www...", "esto.es"]) expect(typed(text)).toBeNull();
});
test("only one address is an address", () => {
  expect(addressIn(" https://a.es/x \n")).toBe("https://a.es/x");
  for (const text of ["https://a.es y más", "a.es", "", "javascript:x"]) expect(addressIn(text)).toBeNull();
});
test("a link goes in the middle of a text, and what is typed after it is not part of it", () => {
  const state = line([{ text: "ab" }], 1);
  const next = state.apply(paste(state, { slides: [{ lines: [{ text: "x", runs: [{ text: "x", link: "https://x.es" }], list: "none", level: 0 }], notes: "" }] }, "x")!);
  expect(said(next)).toEqual([{ text: "a" }, { text: "x", link: "https://x.es" }, { text: "b" }]);
  expect(said(next.apply(next.tr.insertText("y")))).toEqual([{ text: "a" }, { text: "x", link: "https://x.es" }, { text: "yb" }]);
});
