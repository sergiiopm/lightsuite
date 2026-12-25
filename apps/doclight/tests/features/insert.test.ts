import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { createParts, createStatePlugins, doclightSchema, insertCaption, type Command } from "@/editor/core";
import { formatDate } from "@/features/insert/dates";
import { fieldText, parseField } from "@/features/insert/fields";
import { getTargets, insertReference } from "@/features/insert/references";
import { doc, p } from "../layout/harness/content";
import type { NodeJson } from "@/model/document";

globalThis.document ??= { documentElement: { lang: "es" } } as never;
const open = (json: NodeJson) => EditorState.create({ doc: doclightSchema().nodeFromJSON(json), plugins: createStatePlugins(createParts()) });
function apply(state: EditorState, command: Command) {
  let next = state;
  expect(command(state, (tr) => { next = state.apply(tr); })).toBe(true);
  return next;
}
const at = (state: EditorState, text: string) => {
  let found = 0;
  state.doc.descendants((node, pos) => { if (node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text) + text.length; });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, found)));
};
const date = new Date(2026, 2, 5, 15, 4, 9);

describe("dates", () => {
  it.each([
    ["d 'de' MMMM 'de' yyyy", "es", "5 de marzo de 2026"], ["dddd, d", "es", "jueves, 5"], ["dd/MM/yy H:mm", "es", "05/03/26 15:04"],
    ["MMMM d, yyyy h:mm AM/PM", "en", "March 5, 2026 3:04 PM"], ["MMM", "es", "mar"],
  ])("%s in %s", (picture, language, text) => expect(formatDate(date, picture, language)).toBe(text));
});

describe("field codes", () => {
  it("reads names, arguments and switches", () => {
    expect(parseField(' MERGEFIELD "First name" \\* Upper \\b "Dear " \\h')).toEqual({ name: "MERGEFIELD", argument: "First name", switches: { "*": "Upper", b: "Dear ", h: "" } });
    expect(parseField("REF _Ref1 \\h \\r")).toEqual({ name: "REF", argument: "_Ref1", switches: { h: "", r: "" } });
    expect(parseField('TOC \\o "1-3" \\h \\z \\u').switches.o).toBe("1-3");
  });
});

describe("references", () => {
  it("points to a caption by its label and keeps it up to date", () => {
    let state = at(open(doc(p("Uno"), p("Dos"), p("Ver "))), "Uno");
    state = apply(state, insertCaption("Figura", "Ventas"));
    state = at(state, "Ver ");
    const target = getTargets(state).find((item) => item.kind === "caption")!;
    expect(target.label).toBe("Figura 1. Ventas");
    state = apply(state, insertReference(target, "label", true, () => "1"));
    expect(state.doc.lastChild!.textContent).toBe("Ver Figura 1");
    // The second reference uses the same hidden bookmark.
    const again = getTargets(state).find((item) => item.kind === "caption")!;
    state = apply(state, insertReference(again, "label", true, () => "1"));
    const codes: string[] = [];
    state.doc.descendants((node) => { if (node.type.name === "field") codes.push(node.attrs.instr); });
    expect(codes).toEqual(["SEQ Figura \\* ARABIC", "REF _Ref100000001 \\h", "REF _Ref100000001 \\h"]);
    expect(fieldText(state, { instr: codes[1], pos: 1 }, () => "7", new Map())).toBe("Figura 1");
    expect(fieldText(state, { instr: "PAGEREF _Ref100000001 \\h", pos: 1 }, () => "7", new Map())).toBe("7");
    expect(fieldText(state, { instr: "REF gone", pos: 1 }, () => "7", new Map())).toBeNull();
  });

  it("counts sequences with their switches", () => {
    const state = open(doc(p("x")));
    const counts = new Map<string, number>();
    const next = (instr: string) => fieldText(state, { instr, pos: 1 }, () => null, counts);
    expect([next("SEQ A"), next("SEQ A \\* ROMAN"), next("SEQ A \\c"), next("SEQ A \\r 9"), next("SEQ A"), next("SEQ B")]).toEqual(["1", "II", "2", "9", "10", "1"]);
  });
});
