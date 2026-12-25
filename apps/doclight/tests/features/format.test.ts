import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { createParts, createStatePlugins, doclightSchema, getParts, listLabelAt, undo, type Command } from "@/editor/core";
import { headingList, presetLevels, saveList } from "@/features/format/lists";
import { comesFrom, freeName, saveStyles, withDraft } from "@/features/format/styles";
import { ownTabs } from "@/features/format/tabs";
import { doc, p } from "../layout/harness/content";
import type { DocumentParts, NodeJson, Style } from "@/model/document";

const open = (json: NodeJson, parts: DocumentParts = createParts()) => {
  const state = EditorState.create({ doc: doclightSchema().nodeFromJSON(json), plugins: createStatePlugins(parts) });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
};
function apply(state: EditorState, command: Command) {
  let next = state;
  expect(command(state, (tr) => { next = state.apply(tr); })).toBe(true);
  return next;
}
const labels = (state: EditorState) => {
  const all: (string | null)[] = [];
  state.doc.forEach((_node, pos) => all.push(listLabelAt(state, pos)));
  return all;
};

describe("tab stops", () => {
  it("keeps only what differs from the style, and clears what was removed", () => {
    const style = [{ pos: 100, align: "left" as const }, { pos: 200, align: "right" as const, leader: "dot" as const }];
    expect(ownTabs(style, style)).toBeNull();
    expect(ownTabs([style[0], { pos: 300, align: "center" }], style)).toEqual([{ pos: 200, align: "clear" }, { pos: 300, align: "center" }]);
    expect(ownTabs([{ pos: 100, align: "center" }, style[1]], style)).toEqual([{ pos: 100, align: "center" }]);
  });
});

describe("styles", () => {
  const custom = (id: string, basedOn: string): Style => ({ id, name: id, type: "paragraph", basedOn });
  it("saves new and deleted styles in one step, handing text over to the parent", () => {
    const parts = createParts();
    parts.styles.styles = { ...parts.styles.styles, A: custom("A", "Normal"), B: custom("B", "A"), C: custom("C", "B") };
    let state = open(doc(p("uno", { styleId: "B" }), p("dos", { styleId: "C" })), parts);
    expect(comesFrom(parts.styles, "C", "A")).toBe(true);
    expect(freeName(parts.styles, "A")).toBe("A 2");
    expect(withDraft(parts.styles, { B: null }).styles.B).toBeUndefined();
    const before = state;
    state = apply(state, saveStyles({ B: null, D: custom("D", "Normal") }, "D"));
    const { styles } = getParts(state).styles;
    expect([styles.B, styles.C.basedOn, styles.D.dirty]).toEqual([undefined, "A", true]);
    expect([state.doc.child(0).attrs.styleId, state.doc.child(1).attrs.styleId]).toEqual(["D", "C"]);
    state = apply(state, undo);
    expect(getParts(state).styles).toEqual(getParts(before).styles);
    expect(state.doc.eq(before.doc)).toBe(true);
  });
});

describe("multilevel lists", () => {
  it("numbers the headings and stops doing it", () => {
    let state = open(doc(p("a", { styleId: "Heading1" }), p("b", { styleId: "Heading2" }), p("c", { styleId: "Heading2" }), p("d", { styleId: "Heading1" }), p("e", { styleId: "Heading2" })));
    const levels = presetLevels("legal", "Artículo");
    state = apply(state, saveList({ levels, numId: null, headings: true }));
    expect(labels(state)).toEqual(["Artículo 1.", "1.1", "1.2", "Artículo 2.", "2.1"]);
    const numId = headingList(getParts(state))!;
    state = apply(state, saveList({ levels: levels.map((level, index) => (index ? level : { ...level, format: "upperRoman" })), numId, headings: true }));
    expect(labels(state)[3]).toBe("Artículo II.");
    state = apply(state, saveList({ levels, numId, headings: false }));
    expect(labels(state)).toEqual([null, null, null, null, null]);
  });
});
