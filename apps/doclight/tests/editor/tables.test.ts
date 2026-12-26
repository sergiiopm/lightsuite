/** Tables edited with changes tracked, against what Word 365 leaves (`word/tables_in_word.py`). */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Command } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import {
  acceptAllChanges, addColumn, addRow, deleteColumn, deleteRow, deleteTable, getChanges, mergeCells, rejectAllChanges, setTrackChanges, shouldTrack, splitCell,
} from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { doc, Harness, p, table } from "./helpers";
import cases from "./word/tables.json";

function paragraph(node: PmNode): string {
  let text = "";
  node.forEach((run) => {
    const sign = run.marks.some(({ type }) => type.name === "insertion") ? "+" : run.marks.some(({ type }) => type.name === "deletion") ? "-" : "";
    text += sign ? `[${sign}${run.text}]` : run.text;
  });
  return text;
}
function grid(editor: Harness): string[] {
  if (!editor.table) return [];
  const map = TableMap.get(editor.table);
  expect(map.problems).toBeNull();
  return editor.table.children.map((row, index) => {
    const cells: string[] = [];
    for (let col = 0; col < map.width;) {
      const pos = map.map[index * map.width + col];
      const cell = editor.table.nodeAt(pos)!;
      const { colspan } = cell.attrs;
      cells.push((index && map.map[(index - 1) * map.width + col] === pos ? "^" : cell.children.map(paragraph).join("/")) + (colspan > 1 ? ` x${colspan}` : ""));
      col += colspan;
    }
    const { insertion, deletion } = row.attrs.change ?? {};
    return cells.join(" | ") + (insertion || deletion ? ` =${insertion ? " ins" : ""}${deletion ? " del" : ""}` : "");
  });
}

function play(steps: (string | number)[][]): Harness {
  const editor = new Harness(doc(p("before"), table([1, 2, 3].map((row) => [`a${row}`, `b${row}`, `c${row}`])), p("after")));
  /** The start of a cell, counted as Word does. */
  const at = (row: number, column: number) => {
    let start = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "table") start = pos + 1;
    });
    for (let index = 0; index < row; index += 1) start += editor.table.child(index).nodeSize;
    for (let index = 0; index < column; index += 1) start += editor.table.child(row).child(index).nodeSize;
    return start + 3;
  };
  const go = (row: number, column: number, command: Command) => editor.selectRange(at(row, column)).run(command);
  const actions: Record<string, (...values: never[]) => unknown> = {
    track: () => editor.run(setTrackChanges(true)),
    type: (row: number, column: number, text: string) => editor.selectRange(at(row, column)).type(text),
    erase: (row: number, column: number) => editor.dispatch(editor.state.tr.delete(at(row, column), at(row, column) + editor.state.doc.resolve(at(row, column)).parent.content.size)),
    merge: (top: number, left: number, bottom: number, right: number) => editor.selectCells([top, left], [bottom, right]).run(mergeCells),
    split: (row: number, column: number) => go(row, column, splitCell),
    addRow: (row: number, column: number) => go(row, column, addRow("after")),
    deleteRow: (row: number, column: number) => go(row, column, deleteRow),
    addColumn: (row: number, column: number) => go(row, column, addColumn("after")),
    deleteColumn: (row: number, column: number) => go(row, column, deleteColumn),
    deleteTable: () => go(0, 0, deleteTable),
  };
  for (const [name, ...values] of steps) actions[name](...(values as never[]));
  return editor;
}

describe.each(Object.entries(cases))("tracked, %s", (_name, { steps, pending, accepted, rejected }) => {
  it("is as Word leaves it", () => {
    const editor = play(steps);
    expect(grid(editor)).toEqual(pending);
    const other = new Harness(editor.state.doc.toJSON(), editor.parts);
    other.run(acceptAllChanges);
    expect(grid(other)).toEqual(accepted);
    editor.run(rejectAllChanges);
    expect(grid(editor)).toEqual(rejected);
  });
});

it("the same is left with and without tracking, and nothing pending, also when the cells have the same text", () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const run = (isTracked: boolean) => {
      let value = seed * 7919;
      const random = (limit: number) => (value = (value * 16807) % 2147483647) % limit;
      const cell = (): NodeJson => ({ type: "tableCell", content: Array.from({ length: 1 + random(3) }, () => p(["", "x", "xy"][random(3)])) });
      const editor = new Harness(doc(table(Array.from({ length: 4 }, () => [cell(), cell(), cell(), cell()])), p("after")));
      editor.run(setTrackChanges(isTracked));
      for (let step = 0; step < 6; step += 1) {
        const { width, height } = TableMap.get(editor.table);
        const [top, left] = [random(height), random(width)];
        editor.selectCells([top, left], [Math.min(height - 1, top + random(3)), Math.min(width - 1, left + random(3))]);
        editor.run([mergeCells, mergeCells, splitCell, addColumn("before"), deleteColumn][random(5)]);
        if (!editor.table) break;
      }
      return editor;
    };
    const editor = run(true);
    expect(getChanges(editor.state), `seed ${seed}`).toEqual([]);
    expect(editor.state.doc.toJSON(), `seed ${seed}`).toEqual(run(false).state.doc.toJSON());
  }
});

it("what Word does not mark is not compared with the document before, which could take one cell for another", () => {
  const editor = play([["merge", 0, 0, 0, 1], ["track"]]);
  const isTracked = (command: Command) => {
    let found: boolean | null = null;
    command(editor.state, (tr) => { found = shouldTrack(editor.state, tr); });
    return found;
  };
  editor.cursor("a1");
  expect([splitCell, addColumn("after"), deleteColumn].map(isTracked)).toEqual([false, false, false]);
  editor.selectCells([1, 0], [1, 1]);
  expect(isTracked(mergeCells)).toBe(false);
  editor.selectCells([1, 0], [1, 2]);
  expect([deleteColumn, deleteRow, addRow("after")].map(isTracked)).toEqual([false, true, true]);
});

it("undo takes a merge back in one step", () => {
  const editor = play([["track"]]);
  editor.selectCells([0, 0], [1, 2]).undoable(() => editor.run(mergeCells));
});

describe("splitting a cell with a table in it", () => {
  const inner = () => table([["in"]]);
  // Measured in Word. Paragraphs are shared among the columns only when there is no table.
  it.each([
    [[inner(), p("Hola mundo")], ["in/Hola mundo", ""]],
    [[p("one"), inner(), p("two"), p("three")], ["one/in/two/three", ""]],
    [[p("one"), p("two"), p("three")], ["one/two", "three"]],
  ])("case %#", (content, wanted) => {
    const editor = new Harness(doc(table([[{ type: "tableCell", attrs: { colspan: 2 }, content }], ["x", "y"]]), p("end")));
    const last = content[content.length - 1].content![0].text!;
    editor.cursor(last).undoable(() => editor.run(splitCell));
    expect(editor.table.child(0).children.map((cell) => cell.children.map(({ textContent }) => textContent).join("/"))).toEqual(wanted);
  });
});
