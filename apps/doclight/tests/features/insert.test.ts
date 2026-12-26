import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { createListLevels, createParts, createStatePlugins, doclightSchema, findToc, insertCaption, type Command } from "@/editor/core";
import { formatDate } from "@/features/insert/dates";
import { fieldText, isTocLocked, numberAt, parseField, refresh, relative, tocCommand, tocLevels } from "@/features/insert/fields";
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

describe("what Word does", () => {
  it("says before and after with its words", () => {
    expect([relative(9, 1, "es-ES"), relative(1, 9, "es"), relative(9, 1, "en"), relative(1, 9, "en-US")]).toEqual(["más atrás", "más adelante", "above", "below"]);
  });
  it.each([["%1.", "1"], ["%1)", "1)"], ["(%1)", "(1)"], ["%1.%1.", "1.1"]])("a number like %s is referred to as %s", (format, number) => {
    const levels = createListLevels("decimal").map((level, index) => (index ? level : { ...level, text: format }));
    const parts = createParts({ numbering: { lists: { 1: { abstractId: "0", levels } } } });
    const state = EditorState.create({ doc: doclightSchema().nodeFromJSON(doc(p("uno", { numbering: { numId: "1", level: 0 } }))), plugins: createStatePlugins(parts) });
    expect(numberAt(state, 1)).toBe(number);
  });

  const begin = (lock: string, code = "") => `<w:r><w:fldChar w:fldCharType="begin"${lock}/></w:r><w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
  const field = (instr: string, raw: string | null = null): NodeJson => ({ type: "field", attrs: { kind: "other", instr, raw }, content: [{ type: "text", text: "viejo" }] });
  it("leaves locked fields as they are, and counts them", () => {
    const state = open(doc(p([
      field("SEQ A", begin(' w:fldLock="true"')), field("SEQ A", begin(' w:fldLock="0"')), field("SEQ A", '<w:fldSimple w:instr="SEQ A" w:fldLock="1"/>'), field("SEQ A"),
      // The lock of a field inside the code is not the one of the field.
      field("SEQ A", begin("") + begin(' w:fldLock="1"')),
    ])));
    const texts: string[] = [];
    apply(state, refresh(() => null)).doc.descendants((node) => { if (node.type.name === "field") texts.push(node.textContent); });
    expect(texts).toEqual(["viejo", "2", "viejo", "4", "5"]);
  });

  /** As Word writes it without a content control: the field starts in one paragraph and ends in another. */
  const contents = (lock = "") => open(doc(
    p("Índice"),
    p([{ type: "rawInline", attrs: { label: "fieldStart", text: "", xml: begin(lock, ' TOC \\o "1-2" \\h ') } }, { type: "text", text: "Antiguo" }, field("PAGEREF _Toc1 \\h")]),
    p([{ type: "rawInline", attrs: { label: "fieldEnd", text: "", xml: '<w:r><w:fldChar w:fldCharType="end"/></w:r>' } }]),
    p([{ type: "bookmarkStart", attrs: { id: "0", name: "_Toc1" } }, { type: "text", text: "Uno" }, { type: "bookmarkEnd", attrs: { id: "0" } }], { styleId: "Heading1" }), p("Dos", { styleId: "Heading2" }), p("Texto"),
  ));
  it("updates a table of contents that has no content control", () => {
    const state = apply(contents(), tocCommand({ levels: 1 }, () => "4"));
    const blocks = state.doc.content.content.map((node) => node.textContent);
    expect(blocks).toEqual(["Índice", "Uno\t4", "Uno", "Dos", "Texto"]);
    expect(findToc(state.doc)!.node.attrs.instr).toBe('TOC \\o "1-1" \\h');
    expect(JSON.stringify(state.doc)).not.toContain("fieldStart");
  });
  it("takes the levels of a table that is there as Word does", () => {
    const levels: [string, number][] = [
      ['TOC \\o "1-3" \\h \\z \\u', 3], ['TOC \\h \\o "1-6"', 6], ["TOC \\o 1-2 \\h", 2], [" TOC \\o \\h \\z \\u ", 9], ["TOC \\h \\u \\z", 9], ["TOC", 9],
      ['TOC \\h \\u \\z \\t "Heading 1,1,Heading 2,2,Heading 3,3,Heading 4,4,Heading 5,5,Heading 6,6,"', 6], ['TOC \\t "Título 9;1;Anexo; 2"', 2],
      ['TOC \\o "1-3" \\t "Anexo,1"', 3],
    ];
    for (const [instr, wanted] of levels) expect([instr, tocLevels(instr)]).toEqual([instr, wanted]);
  });
  /** Headings as `[text, level]`, below a table with that instruction. */
  const deep = (instr: string, headings: [string, number][]) => open(doc(
    { type: "sdtBlock", attrs: { kind: "toc", instr }, content: headings.map(([text]) => p(`${text}\t1`)) },
    ...headings.map(([text, level]) => p(text, { styleId: `Heading${level}` })),
  ));
  const entries = (state: EditorState) => findToc(state.doc)!.node.children.map((node) => node.textContent.split("\t")[0]);
  it.each([
    ["testTOCFlag_u.docx", " TOC \\o \\h \\z \\u ", [1, 2, 3, 4, 5, 6, 1]],
    ["one of npm docx", "TOC \\h \\u \\z", [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6]],
    ["one of npm docx with its styles", 'TOC \\h \\u \\z \\t "Heading 1,1,Heading 2,2,Heading 3,3,Heading 4,4,Heading 5,5,Heading 6,6,"', [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6]],
  ])("updating keeps every entry of %s", (_name, instr, levels) => {
    const headings = levels.map((level, index): [string, number] => [`Title ${index + 1}`, level]);
    const state = apply(deep(instr, headings), tocCommand({ levels: tocLevels(instr) }, () => "1"));
    expect(entries(state)).toEqual(headings.map(([text]) => text));
    expect(findToc(state.doc)!.node.attrs.instr).toBe(instr);
    // Other levels chosen by hand are said in the instruction, so that the next update keeps them.
    const less = apply(state, tocCommand({ levels: 2 }, () => "1"));
    expect(tocLevels(findToc(less.doc)!.node.attrs.instr as string)).toBe(2);
    expect(entries(less)).toHaveLength(levels.filter((level) => level < 3).length);
  });
  it("knows a locked table of contents and keeps its pages", () => {
    const state = contents(' w:fldLock="1"');
    expect([isTocLocked(findToc(state.doc)), isTocLocked(findToc(contents().doc)), isTocLocked(null)]).toEqual([true, false, false]);
    expect(refresh(() => "9")(state)).toBe(false);
    expect(refresh(() => "9")(contents())).toBe(true);
  });
});
