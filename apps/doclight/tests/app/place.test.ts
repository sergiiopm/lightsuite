/** Where the cursor goes when another program changed the document. */
import { expect, it } from "vitest";
import { samePlace } from "@/app/place";
import { doclightSchema } from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { doc, p, t, table } from "../editor/helpers";

/** `|` in the first one is the cursor. */
function moved(before: NodeJson[], after: NodeJson[]): string {
  const schema = doclightSchema();
  const old = schema.nodeFromJSON(doc(...before));
  let at = -1;
  old.descendants((node, pos) => {
    if (node.isText && node.text!.includes("|")) at = pos + node.text!.indexOf("|");
  });
  const next = schema.nodeFromJSON(doc(...after));
  const place = samePlace(old.replace(at, at + 1, schema.nodes.doc.create().slice(0)), at, next);
  const $place = next.resolve(place);
  expect($place.parent.inlineContent).toBe(true);
  return next.textBetween(0, place, "/", "*") + "|" + next.textBetween(place, next.content.size, "/", "*");
}
const lines = (...texts: string[]) => texts.map((text) => p(text));

it.each([
  ["the same document", lines("one", "tw|o"), lines("one", "two"), "one/tw|o"],
  ["text before, in other paragraphs", lines("one", "puerto| fin"), lines("new", "other one", "puerto fin"), "new/other one/puerto| fin"],
  ["text before, in the same one", lines("Del puerto| al fin"), lines("Abc Del puerto al fin"), "Abc Del puerto| al fin"],
  ["text after it", lines("Del puerto| al fin", "x"), lines("Del puerto al fin y más", "x", "y"), "Del puerto| al fin y más/x/y"],
  ["changes at both sides", lines("a", "Del puerto| al fin", "b"), lines("a", "c", "Y del puerto al fin", "d", "b"), "a/c/Y del puerto| al fin/d/b"],
  ["the word where it was", lines("la pue|rta azul"), lines("la puente azul"), "la |puente azul"],
  ["its paragraph removed", lines("one", "some text he|re", "last one"), lines("one", "last one"), "one/|last one"],
  ["the last paragraph removed", lines("one", "some text he|re"), lines("one"), "|one"],
  ["the end of a line", lines("one", "two|", "three"), lines("zero", "one", "two", "three"), "zero/one/two|/three"],
  ["two that are the same", lines("x", "same", "sa|me", "y"), lines("new", "x", "same", "same", "y"), "new/x/same/sa|me/y"],
  ["an empty document", lines("te|xt"), lines(""), "|"],
] as [string, NodeJson[], NodeJson[], string][])("%s", (_name, before, after, wanted) => {
  expect(moved(before, after)).toBe(wanted);
});

it("counts objects, and finds its cell", () => {
  const field = { type: "field", attrs: { kind: "ref", instr: "REF a" }, content: [t("12")] };
  expect(moved([p([t("see "), field, t(" the te|xt")])], [p("new"), p([t("see "), field, t(" the text")])])).toBe("new/see 12 the te|xt");
  expect(moved([table([["a1", "b1"], ["a2", "b|2"]])], [p("new"), table([["a1", "b1"], ["new row", "x"], ["a2", "b2"]])])).toMatch(/b\|2$/);
});
