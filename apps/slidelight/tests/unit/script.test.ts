import { AllSelection, EditorState, NodeSelection, Selection, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { describe, expect, test } from "vitest";
import { backspace, bold, breakLine, del, deleteSlide, enter, isWide, listFromTyping, newSlide, paste, pasteText, shiftLevel, tab, toggleList, typed } from "~/script/commands";
import { parseText, toText } from "~/script/paste";
import { newLineId, noteNode, pictureNode, runsOf, saysSame, schema, slideNode, spareIn, written } from "~/script/schema";
import { FROM_ENGINE, spareLine } from "~/script/spare";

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
const type = (text: string): Command => (state, dispatch) => { dispatch?.(typed(state, text)); return true; };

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
    ["and from the notes", "One\n> n|§Two\nb", "One\nTwo\nb\n> n|", [del]],
    ["over slides", "O|ne\na§Tw|o\nb", "O|o\nb", [backspace]],
    ["typing over slides", "O|ne\na§Two\nb|b", "Ox|b", [type("x")]],
    ["over a title and a note", "One\na§T|wo\nb\n> n|m§z", "One\na§T|\n> m§z", [backspace]],
    ["from a note to the slide below", "One\n> n|m§Two\nb|c\nd", "One\n> n|§\nc\nd", [backspace]],
    ["from a note to a title", "One\n> n|m§T|wo\nb", "One\n> n|§wo\nb", [backspace]],
    ["from a note to a note", "One\n> n|m§Two\nb\n> a|c", "One\n> n|c", [backspace]],
    ["over pictures", "One\na|b\n#\nc|d", "One\na|d", [backspace]],
    ["whole slides leave an empty one", "|One\na§Two\nb|§z", "|§z", [backspace]],
    ["a line break over a selection", "O|ne\na|b", "O/|b", [breakLine]],
    ["a letter over a picture goes below", "One\n#|\na", "One\n#\nx|\na", [type("x")]],
    ["enter over a selection", "O|ne\na|b", "O\n|b", [enter]],
    ["enter over slides, twice", "O|ne\na§Two\nb|b", "O\n|b", [enter]],
    ["enter over the end of a slide", "One\na\n|b§Tw|\nz", "One\na§|\nz", [enter]],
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
    ["tab separates cells", "One\na|", "One\na\t|", [tab]],
    ["and goes in a level in a list", "One\n- a|", "One\n- a|", [tab]],
    ["but not in a title", "One|", "One|", [tab]],
    ["enter goes to the line that waits below the title", "One|\n", "One\n|", [enter]],
    ["with the rest of the title", "One| more\n", "One\n| more", [enter]],
    ["and twice makes a slide all the same", "One|\n§Two", "One§|§Two", [enter, enter]],
    ["backspace goes back from it to the title", "One\n|", "One|\n", [backspace]],
    ["after taking the list away", "One\n- |", "One|\n", [backspace, backspace]],
    ["delete brings the slide below to it", "One\n|§Two\nb", "One\n|Two\nb", [del]],
    ["also from the title", "One|\n§Two\nb", "One|\nTwo\nb", [del]],
    ["and from the notes", "One\n\n> n|§Two\nb", "One\nTwo\nb\n> n|", [del]],
    ["or its picture", "One\n|§\n#\na", "One\n#\n|a", [del]],
    ["it goes away when slides join", "One\na§|Two\n", "One\na\n|Two", [backspace]],
    ["and when what is selected joins them", "One\na|b§T|wo\n", "One\na|wo", [backspace]],
  ])("%s", (_name, before, expected, commands) => expect(say(after(script(before), ...commands))).toBe(expected));

  test("a slide selected from its start is the one that goes", () => {
    const state = script("|One\na§|Two\nb");
    expect(after(state, backspace).doc.firstChild!.attrs.id).toBe(257);
    expect(after(script("O|ne\na§|Two\nb"), backspace).doc.firstChild!.attrs.id).toBe(256);
  });
  test("everything selected leaves an empty slide", () => {
    const state = script("One|\na\n#§Two\n> n");
    expect(say(after(state.apply(state.tr.setSelection(new AllSelection(state.doc))), backspace))).toBe("|");
    expect(say(after(state.apply(state.tr.setSelection(new AllSelection(state.doc))), type("x")))).toBe("x|");
  });
  test.each([["", []], [", with the line that waits", [spareLine()]]])("no key loses a letter that was not selected, wherever it is%s", (_name, plugins) => {
    // The same numbers in every run.
    let seed = 7;
    const dice = (sides: number) => { seed = (seed * 48271) % 2147483647; return seed % sides; };
    const letters = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size);
    const sorted = (text: string) => [...text.replace(/[\s>-]/g, "")].sort().join("");
    const keys: Command[] = [enter, backspace, del, breakLine, tab, newSlide, toggleList("bullet"), shiftLevel(-1), bold];
    let state = script("One|\na\n- bc\n#\n> n§Two§\n#\n#\nde\n> m\n> o§\n- x");
    state = EditorState.create({ doc: state.doc, selection: state.selection, plugins });
    for (let step = 0; step < 6000; step += 1) {
      const spots = [dice(state.doc.content.size + 1), dice(state.doc.content.size + 1)].sort((a, b) => a - b);
      const [from, to] = spots.map((pos) => state.doc.resolve(pos));
      state = state.apply(state.tr.setSelection(dice(3) ? Selection.near(from, dice(2) ? 1 : -1) : TextSelection.between(from, to)));
      // That line may have come before it.
      const { selection } = state;
      if (plugins.length && !isWide(state)) state.doc.forEach((node, _pos, index) => {
        if (index === selection.$head.index(0)) expect(node.childCount, `step ${step}`).toBeGreaterThan(2);
        else expect(spareIn(node), `step ${step}`).toBeNull();
      });
      const text = letters(state);
      const isPicture = selection instanceof NodeSelection;
      const [start, end] = isPicture ? [selection.to, selection.to] : [selection.from, selection.to];
      const [head, rest] = [state.doc.textBetween(0, start), state.doc.textBetween(end, state.doc.content.size)];
      if (dice(2)) {
        const letter = String.fromCharCode(97 + dice(26));
        state = after(state, type(letter));
        expect(letters(state)).toBe(head + letter + rest);
      } else if (dice(12) === 0) {
        state = state.apply(pasteText(state, "P\n- q\n\nR\n> s")!);
        state.doc.check();
        expect(sorted(letters(state))).toBe(sorted(`${head}PqRs${rest}`));
      } else {
        const key = keys[dice(keys.length)];
        const next = after(state, key);
        const { $from, $to } = selection;
        const cell = key === tab && $from.sameParent($to) && $from.parent.attrs.list === "none";
        const wide = !selection.empty && !isPicture && ([enter, backspace, del, breakLine].includes(key) || cell);
        expect(sorted(letters(next)), `step ${step}, key ${keys.indexOf(key)}`).toBe(sorted(wide ? head + rest : text));
        state = next;
      }
      // It does not grow for ever.
      if (state.doc.childCount > 14) state = after(state, deleteSlide);
      if (!state.selection.empty || state.selection.$from.parent.inlineContent) continue;
      throw new Error(`step ${step} left the caret nowhere`);
    }
  });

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
    ["over the line that waits", "One\n|", "a\nb", "One\na\nb|"],
    ["and from the title above it", "One|\n", "a\nb", "One\na\nb|"],
  ])("%s", (_name, before, text, expected) => {
    const state = script(before);
    const next = state.apply(pasteText(state, text)!);
    next.doc.check();
    expect(say(next)).toBe(expected);
  });
  const line = (text: string) => ({ text, list: "none" as const, level: 0 });
  test("what was cut goes back where it was", () => {
    const state = script("One\na|b§Two\nc|d\n> n");
    const cut = after(state, backspace);
    expect(say(cut)).toBe("One\na|d\n> n");
    const next = cut.apply(paste(cut, { slides: [{ lines: [line("b")], notes: "" }, { title: [{ text: "Two" }], lines: [line("c")], notes: "" }], joins: [true, true] }, "b\n\nTwo\nc")!);
    expect(say(next)).toBe("One\nab§Two\nc|d\n> n");
  });
  test("whole slides go after this one, or in its place if it is empty", () => {
    const slides = [{ title: [{ text: "T" }], lines: [line("a")], notes: "n" }, { title: [], lines: [line("b")], notes: "" }];
    const [full, bare] = [script("O|ne\nz§Two"), script("One§|")];
    expect(say(full.apply(paste(full, { slides }, "")!))).toBe("One\nz§T\na\n> n§\nb|§Two");
    expect(say(bare.apply(paste(bare, { slides }, "")!))).toBe("One§T\na\n> n§\nb|");
  });
  test("a word keeps its style, and its spaces", () => {
    const state = script("One\na|b");
    const next = state.apply(paste(state, { slides: [{ lines: [{ ...line("x"), runs: [{ text: "x", bold: true }] }], notes: "" }] }, " x ")!);
    expect(written(next.doc.firstChild!).lines[0].runs).toEqual([{ text: "a" }, { text: " x ", bold: true }, { text: "b" }]);
  });
  test("nothing comes from nothing", () => expect(pasteText(script("One|"), " \n\n ")).toBeNull());
});

describe("the line that waits for the text", () => {
  const live = (source: string, held?: () => boolean) => {
    const { doc, selection } = script(source);
    return EditorState.create({ doc, selection, plugins: [spareLine(held)] });
  };
  const at = (state: EditorState, slide: number) => {
    let pos = 2;
    for (let index = 0; index < slide; index += 1) pos += state.doc.child(index).nodeSize;
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  };
  test("goes with the caret, and only where nothing is written", () => {
    let state = live("One|§Two§Three\nc§\n#");
    state = state.apply(state.tr);
    expect(say(state)).toBe("One|\n§Two§Three\nc§\n#");
    state = at(state, 1);
    expect(say(state)).toBe("One§|Two\n§Three\nc§\n#");
    state = at(state, 2);
    expect(say(state)).toBe("One§Two§|Three\nc§\n#");
    expect(say(at(state, 3))).toBe("One§Two§Three\nc§|\n#");
  });
  test("comes back when what was written goes", () => {
    const state = after(live("One\n|a|"), backspace);
    expect(say(state)).toBe("One\n|");
    expect(say(after(live("One|§Two"), newSlide))).toBe("One§|\n§Two");
  });
  test("the engine never hears of it", () => {
    const state = live("One|§Two");
    const next = state.apply(state.tr);
    expect(spareIn(next.doc.firstChild!)).not.toBeNull();
    expect(written(next.doc.firstChild!)).toEqual(written(state.doc.firstChild!));
    expect(saysSame(next.doc.firstChild!, state.doc.firstChild!)).toBe(true);
    expect(saysSame(after(next, type("x")).doc.firstChild!, state.doc.firstChild!)).toBe(false);
  });
  test("waits for the hand, for the caret of the engine and for a selection to end", () => {
    let isHeld = true;
    let state = at(live("One|§Two", () => isHeld), 1);
    expect(say(state)).toBe("One§|Two");
    isHeld = false;
    state = state.apply(state.tr);
    expect(say(state)).toBe("One§|Two\n");
    const fresh = slideNode({ id: 300, title: [{ text: "Three" }], lines: [], notes: "" });
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, fresh).setMeta(FROM_ENGINE, true));
    expect(state.doc.firstChild!.childCount).toBe(2);
    expect(state.apply(state.tr).doc.firstChild!.childCount).toBe(3);
    const wide = live("O|ne§Tw|o");
    expect(wide.apply(wide.tr).doc.eq(wide.doc)).toBe(true);
  });
  test("a line of one's own that is empty stays with the others", () => {
    const state = at(live("One\na\n|§Two"), 1);
    expect(say(state)).toBe("One\na\n§|Two\n");
  });
});

test("line breaks and styles go to the engine and back", () => {
  const info = { id: 300, title: [{ text: "a\vb", bold: true }], lines: [{ id: 7, runs: [{ text: "x" }, { text: "y", italic: true }], list: "number" as const, level: 2 }], notes: "one\n\ntwo" };
  expect(written(slideNode(info))).toEqual(info);
  expect(noteNode("").content.size).toBe(0);
});
