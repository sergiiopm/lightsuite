import { expect, test } from "vitest";
import type { TextAt } from "~/app/model";
import { expression, hitsIn, replacementOf, type Query } from "~/find/search";

const text = (said: string, more: Partial<TextAt> = {}): TextAt => ({ id: 2, nth: 0, para: 0, role: "title", line: null, at: 0, text: said, ...more });
const find = (said: string, query: Query) => hitsIn(256, [text(said)], [], expression(query)!).map(({ from, to }) => said.slice(from, to)).join("|");

test("letters, words and expressions", () => {
  expect(find("Año, año y años", { text: "año" })).toBe("Año|año|año");
  expect(find("Año, año y años", { text: "año", matchCase: true })).toBe("año|año");
  expect(find("Año, año y años", { text: "año", wholeWord: true })).toBe("Año|año");
  expect(find("ñu y cañu", { text: "ñu", wholeWord: true })).toBe("ñu");
  expect(find("1.5 (a+b) 1x5", { text: "1.5" })).toBe("1.5");
  expect(find("1.5 (a+b) [c] a-b/c", { text: "(a+b) [c] a-b/c" })).toBe("(a+b) [c] a-b/c");
  expect(find("a\u00a0b a b", { text: "a b" })).toBe("a\u00a0b|a b");
  expect(find("a1 b22", { text: "\\d+", regex: true })).toBe("1|22");
  expect(find("abc", { text: "x*", regex: true })).toBe("");
  expect(expression({ text: "(", regex: true })).toBeNull();
});
test("in the order in which they are read", () => {
  const all = [text("x notas", { role: "notes" }), text("x otra", { role: "other", id: 9 }), text("x segunda", { role: "line", line: 7 }), text("x celda", { role: "line", line: 5, at: 4 }), text("x primera", { role: "line", line: 5 }), text("x título")];
  expect(hitsIn(256, all, [5, 7], expression({ text: "x" })!).map(({ text: { text: said } }) => said.slice(2))).toEqual(["título", "primera", "celda", "segunda", "otra", "notas"]);
});
test("what goes in its place", () => {
  const [hit] = hitsIn(256, [text("De 12 a 34")], [], expression({ text: "(\\d+) a (?<fin>\\d+)", regex: true })!);
  expect(replacementOf(hit, "$2-$1 $<fin> $& $$ $9", true)).toBe("34-12 34 12 a 34 $ $9");
  expect(replacementOf(hit, "$1", false)).toBe("$1");
});
