import { EditorState, NodeSelection, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { describe, expect, test } from "vitest";
import { backspace, bold, del, deleteSlide, enter, listFromTyping, moveSlide, newSlide, pasteText, shiftLevel, tab, toggleList } from "~/script/commands";
import { parseText, toText } from "~/script/paste";
import { newLineId, noteNode, pictureNode, runsOf, schema, slideNode, written } from "~/script/schema";

/** "|" is the caret, "§" separates slides, and lines go one below another. "> " is the note, "#" a picture and "#|" one selected. */
function script(source: string): EditorState {
  const slides = source.split("§").map((part, index) => {
    const [title, ...rest] = part.split("\n");
    const lines = rest.filter((line) => !line.startsWith("> "));
    const notes = rest.filter((line) => line.startsWith("> ")).map((line) => line.slice(2)).join("\n");
    return slideNode({
      id: 256 + index, title: title ? [{ text: title }] : [], notes,
      lines: lines.map((line) => ({ id: newLineId(), runs: line.replace("- ", "") ? [{ text: line.replace("- ", "") }] : [], list: line.startsWith("- ") ? "bullet" : "none", level: 0 })),
    });
  });
  const state = EditorState.create({ doc: schema.node("doc", null, slides) });
  const at: number[] = [];
  const { tr } = state;
  let picked = false;
  state.doc.descendants((node, pos) => {
    if (!/^#\|?$/.test(node.textContent) || node.type !== schema.nodes.line) return;
    const from = tr.mapping.map(pos);
    tr.replaceWith(from, from + node.nodeSize, pictureNode(node.attrs.id));
    if (node.textContent === "#") return;
    picked = true;
    tr.setSelection(NodeSelection.create(tr.doc, from));
  });
  if (picked) return state.apply(tr);
  tr.doc.descendants((node, pos) => { if (node.isText) [...node.text!].forEach((letter, index) => { if (letter === "|") at.push(pos + index); }); });
  for (const pos of [...at].reverse()) tr.delete(pos, pos + 1);
  const [from, to = from + 1] = at;
  return state.apply(tr.setSelection(TextSelection.create(tr.doc, from, to - 1)));
}
function say(state: EditorState): string {
  const { from } = state.selection;
  const picked = state.selection instanceof NodeSelection ? state.selection.node : null;
  const marked = picked ? state : state.apply(state.tr.insertText("|", from, from));
  return marked.doc.children.map((slide) => slide.children.map((node) => {
    if (node.type === schema.nodes.picture) return node === picked ? "\n#|" : "\n#";
    const text = runsOf(node).map((run) => run.text.replace("\v", "/")).join("");
    return node.type === schema.nodes.note ? text && `\n${text.split("\n").map((line) => `> ${line}`).join("\n")}` : node.type === schema.nodes.title ? text : `\n${node.attrs.list === "none" ? "" : "- "}${text}`;
  }).join("")).join("§");
}
function after(state: EditorState, ...commands: Command[]): EditorState {
  for (const command of commands) command(state, (tr: Transaction) => { state = state.apply(tr); });
  state.doc.check();
  return state;
}
const type = (text: string): Command => (state, dispatch) => { dispatch?.(state.tr.insertText(text)); return true; };

describe("keys of the script", () => {
  test.each<[string, string, string, Command[]]>([
    ["enter after the title", "One|\nline", "One\n|\nline", [enter]],
    ["twice makes a slide", "One|§Two", "One§|§Two", [enter, enter]],
    ["the lines below go with it", "One\na|\nb\n> n", "One\na\n> n§|\nb", [enter, enter]],
    ["the title is split", "One| more", "One\n| more", [enter]],
    ["a line is split", "One\nab|cd", "One\nab\n|cd", [enter]],
    ["a list goes on", "One\n- a|", "One\n- a\n- |", [enter]],
    ["twice in a list is a slide too", "One\n- a|", "One\n- a§|", [enter, enter]],
    ["a note takes lines", "One\n> n|", "One\n> n\n> |", [enter]],
    ["twice in a note is a slide", "One\n> n|", "One\n> n§|", [enter, enter]],
    ["a slide in the middle", "One|\na§Two", "One\na§|§Two", [newSlide]],
    ["backspace joins lines", "One\na\n|b", "One\na|b", [backspace]],
    ["and the first with the title", "One\n|b", "One|b", [backspace]],
    ["takes the list away first", "One\n- |b", "One\n|b", [backspace]],
    ["removes an empty slide", "One\na\n> n§|", "One\na|\n> n", [backspace]],
    ["joins slides, notes too", "One\n> n§|Two\nb\n> m", "One\n|Two\nb\n> n\n> m", [backspace]],
    ["does nothing at the start", "|One§Two", "|One§Two", [backspace]],
    ["delete brings the line below", "One\na|\nb", "One\na|b", [del]],
    ["and the slide below", "One\na|§Two\nb", "One\na|\nTwo\nb", [del]],
    ["over slides", "O|ne\na§Tw|o\nb", "O|o\nb", [backspace]],
    ["typing over slides", "O|ne\na§Two\nb|b", "Ox|b", [type("x")]],
    ["enter over a selection", "O|ne\na|b", "O\n|b", [enter]],
    ["enter over slides, twice", "O|ne\na§Two\nb|b", "O\n|b", [enter]],
    ["enter over the end of a slide", "One\na\n|b§Tw|\nz", "One\na§|\nz", [enter]],
    ["moves a slide down", "O|ne§Two§Three", "Two§O|ne§Three", [moveSlide(1)]],
    ["and up", "One§T|wo\nb", "T|wo\nb§One", [moveSlide(-1)]],
    ["deletes a slide", "One§T|wo§Three", "One§|Three", [deleteSlide]],
    ["empties the only one", "T|wo\nb", "|", [deleteSlide]],
    ["lists for every line of the selection", "One\n|a\nb|", "One\n- |a\n- b", [toggleList("bullet")]],
    ["enter on a picture is a line below", "One\n#|\na", "One\n#\n|\na", [enter]],
    ["and once more a slide", "One\n#|\na", "One\n#§|\na", [enter, enter]],
    ["typing after it", "One\n#|", "One\n#\nx|", [enter, type("x")]],
    ["backspace below a picture selects it", "One\n#\n|a", "One\n#|\na", [backspace]],
    ["and takes it the second time", "One\nb\n#\n|a", "One\nb\n|a", [backspace, backspace]],
    ["an empty line goes first", "One\n#\n|", "One\n#|", [backspace]],
    ["delete above a picture selects it", "One|\n#", "One\n#|", [del]],
    ["slides that join keep their pictures", "One\n#§|Two\n#", "One\n#\n|Two\n#", [backspace]],
    ["a slide with only a picture is not empty", "One§|\n#", "One|\n#", [backspace]],
    ["a slide moves with its picture", "One\n#|§Two", "Two§One\n#|", [moveSlide(1)]],
    ["tab separates cells", "One\na|", "One\na\t|", [tab]],
    ["and goes in a level in a list", "One\n- a|", "One\n- a|", [tab]],
    ["but not in a title", "One|", "One|", [tab]],
  ])("%s", (_name, before, expected, commands) => expect(say(after(script(before), ...commands))).toBe(expected));

  test("splitting at the start leaves the number with the text", () => {
    const before = script("One\n|abc");
    const [{ id }] = written(before.doc.firstChild!).lines;
    expect(written(after(before, enter).doc.firstChild!).lines).toEqual([{ id, runs: [{ text: "abc" }], list: "none", level: 0 }]);
  });
  test("levels have limits", () => {
    let state = script("One\n- a|");
    for (let times = 0; times < 6; times += 1) state = after(state, shiftLevel(1));
    expect(state.selection.$from.parent.attrs.level).toBe(4);
    expect(shiftLevel(1)(state)).toBe(false);
    expect(shiftLevel(1)(script("One\na|"))).toBe(false);
  });
  test("bold in half a line", () => {
    const state = after(script("One\n|ab|cd"), bold);
    expect(written(state.doc.firstChild!).lines[0].runs).toEqual([{ text: "ab", bold: true }, { text: "cd" }]);
    expect(bold(script("One\n> n|a|"))).toBe(false);
  });
  test("lists from typing", () => {
    for (const [typed, list] of [["-", "bullet"], ["1.", "number"], ["2.", undefined]] as const) {
      const state = script(`One\n${typed}|`);
      const tr = listFromTyping(state, state.selection.from, state.selection.from, " ");
      expect(tr?.selection.$from.parent.attrs.list).toBe(list);
    }
  });
});

describe("text from outside", () => {
  test("reads lists, notes and slides", () => {
    expect(parseText("Title\r\n- a\n  - b\n1. c\n> note\n> more\n\n\nOther\n\n")).toEqual([
      { lines: [{ text: "Title", list: "none", level: 0 }, { text: "a", list: "bullet", level: 0 }, { text: "b", list: "bullet", level: 1 }, { text: "c", list: "number", level: 0 }], notes: "note\nmore" },
      { lines: [{ text: "Other", list: "none", level: 0 }], notes: "" },
    ]);
  });
  test("goes there and back", () => {
    const text = "One\n- a\n  - b\n1. c\n2. d\n> n\n> m\n\nTwo";
    const state = script("|");
    const next = state.apply(pasteText(state, text)!);
    expect(toText(next.doc.children.map((node) => written(node)))).toBe(text);
  });
  test.each([
    ["a word", "One\na|b", " x ", "One\na x |b"],
    ["in an empty line", "One\n|", "- x", "One\n- x|"],
    ["several lines in an empty slide", "|", "T\na\nb", "T\na\nb|"],
    ["lines after a title", "One|\nz", "a\nb", "One\na\nb|\nz"],
    ["lines inside a line", "One\nab|cd\nz\n> n", "x\ny", "One\nab\nx\ny|\ncd\nz\n> n"],
    ["slides in the middle", "One\nab|cd\nz\n> n", "x\n\nTwo\ny\n> m", "One\nab\nx\n> n§Two\ny|\ncd\nz\n> m"],
    ["over a selection", "One\na|bc|d", "X", "One\naX|d"],
    ["below a picture", "One\n#|\nz", "a\nb", "One\n#\na\nb|\nz"],
    ["the pictures around stay", "One\n#\na|\n#", "x\n\nTwo", "One\n#\na\nx§Two|\n#"],
    ["a table alone has no title", "|", "a\tb\nc\td", "\na\tb\nc\td|"],
    ["and goes below the one there is", "One|", "a\tb", "One\na\tb|"],
    ["in a note", "One\n> n|", "a\n\nb\n", "One\n> na\n> \n> b|"],
  ])("%s", (_name, before, text, expected) => {
    const state = script(before);
    const next = state.apply(pasteText(state, text)!);
    next.doc.check();
    expect(say(next)).toBe(expected);
  });
  test("nothing comes from nothing", () => expect(pasteText(script("One|"), " \n\n ")).toBeNull());
});

test("line breaks and styles go to the engine and back", () => {
  const info = { id: 300, title: [{ text: "a\vb", bold: true }], lines: [{ id: 7, runs: [{ text: "x" }, { text: "y", italic: true }], list: "number" as const, level: 2 }], notes: "one\n\ntwo" };
  expect(written(slideNode(info))).toEqual(info);
  expect(noteNode("").content.size).toBe(0);
});
