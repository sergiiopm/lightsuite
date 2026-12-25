import type { Node as PmNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection, type Command, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import {
  createListLevels, createParts, createStatePlugins, doclightSchema, getParts, redo, runPropsToMarkJson, shouldTrack, trackTransaction, undo,
} from "@/editor/core";
import { clearSelection } from "@/editor/core/commands/controls";
import type { DocumentParts, NodeJson, NumberingList, RunProps, Style } from "@/model/document";

export const t = (text: string, run: RunProps = {}, extra: NodeJson["marks"] = []): NodeJson => {
  const marks = [...runPropsToMarkJson(run), ...extra];
  return marks.length ? { type: "text", text, marks } : { type: "text", text };
};
export const p = (content: string | NodeJson[] = [], attrs: Record<string, unknown> = {}): NodeJson => ({
  type: "paragraph",
  attrs,
  content: typeof content === "string" ? (content ? [t(content)] : []) : content,
});
export const li = (text: string, numId: string, level = 0, attrs: Record<string, unknown> = {}) =>
  p(text, { numbering: { numId, level }, ...attrs });
export const doc = (...content: NodeJson[]): NodeJson => ({ type: "doc", content });
export const table = (rows: (string | NodeJson)[][], attrs: Record<string, unknown> = {}): NodeJson => ({
  type: "table",
  attrs,
  content: rows.map((cells) => ({
    type: "tableRow",
    content: cells.map((cell) =>
      typeof cell === "string" ? { type: "tableCell", content: [p(cell)] } : cell),
  })),
});

export function withLists(lists: Record<string, Partial<NumberingList>>, styles: Style[] = []): DocumentParts {
  const parts = createParts();
  parts.numbering = {
    lists: Object.fromEntries(Object.entries(lists).map(([id, list]) =>
      [id, { abstractId: id, levels: createListLevels("decimal"), ...list }])),
  };
  parts.styles = { ...parts.styles, styles: { ...parts.styles.styles, ...Object.fromEntries(styles.map((style) => [style.id, style])) } };
  return parts;
}

const sorted = (node: PmNode) => JSON.stringify(node.toJSON(), (key, value: unknown) =>
  (key === "marks" ? (value as object[]).map((mark) => JSON.stringify(mark)).sort() : value));

/** An editor without a page: state, dispatch and undo, with the same tracking as the real one. */
export class Harness {
  state: EditorState;
  readonly author = "Ana";

  constructor(content: NodeJson, parts: DocumentParts = createParts()) {
    this.state = EditorState.create({ doc: doclightSchema().nodeFromJSON(content), plugins: createStatePlugins(parts) });
  }
  dispatch = (original: Transaction) => {
    const tr = shouldTrack(this.state, original) ? trackTransaction(this.state, original, this.author) : original;
    const { doc } = this.state;
    this.state = this.state.apply(tr);
    if (this.state.doc !== doc) this.state.doc.check();
  };
  run(...commands: Command[]) {
    return commands.map((command) => command(this.state, this.dispatch)).every(Boolean);
  }
  /** Position of `text`, plus an offset inside it. */
  find(text: string, offset = 0): number {
    let found = -1;
    this.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isTextblock) {
        const at = node.textBetween(0, node.content.size, "", "\uFFFC").indexOf(text);
        if (at >= 0) found = pos + 1 + at;
      }
      return found < 0;
    });
    if (found < 0) throw new Error(`"${text}" is not in the document`);
    return found + offset;
  }
  cursor(text: string, offset = 0) {
    return this.selectRange(this.find(text, offset));
  }
  select(text: string, until = text) {
    return this.selectRange(this.find(text), this.find(until) + until.length);
  }
  selectRange(from: number, to = from) {
    this.dispatch(this.state.tr.setSelection(TextSelection.create(this.state.doc, from, to)));
    return this;
  }
  selectNode(name: string) {
    let at = -1;
    this.state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === name) at = pos;
    });
    this.dispatch(this.state.tr.setSelection(NodeSelection.create(this.state.doc, at)));
    return this;
  }
  selectCells(from: [number, number], to: [number, number]) {
    let at = -1;
    this.state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === "table") at = pos;
    });
    const map = TableMap.get(this.state.doc.nodeAt(at)!);
    const cell = ([row, col]: [number, number]) => at + 1 + map.map[row * map.width + col];
    this.dispatch(this.state.tr.setSelection(CellSelection.create(this.state.doc, cell(from), cell(to))));
    return this;
  }
  /** Types as the keyboard does: one transaction per character. */
  type(text: string) {
    for (const char of text) this.dispatch(clearSelection(this.state.tr).insertText(char));
    return this;
  }
  undo = () => this.run(undo);
  redo = () => this.run(redo);
  get parts() {
    return getParts(this.state);
  }
  get texts(): string[] {
    const texts: string[] = [];
    this.state.doc.descendants((node) => {
      if (node.isTextblock) texts.push(node.textContent);
      return !node.isTextblock;
    });
    return texts;
  }
  paragraph(index: number): PmNode {
    const found: PmNode[] = [];
    this.state.doc.descendants((node) => {
      if (node.isTextblock) found.push(node);
      return !node.isTextblock;
    });
    return found[index];
  }
  get table(): PmNode {
    let found: PmNode | null = null;
    this.state.doc.descendants((node) => {
      found ??= node.type.name === "table" ? node : null;
    });
    return found!;
  }
  /** Runs `change`, then checks that undo restores document and parts and redo repeats them. */
  undoable(change: () => unknown) {
    this.dispatch(closeHistory(this.state.tr));
    const before = { doc: this.state.doc, parts: this.parts };
    change();
    const after = { doc: this.state.doc, parts: this.parts };
    if (before.doc.eq(after.doc) && before.parts === after.parts) throw new Error("Nothing changed");
    this.undo();
    // Comments over the same text have no order between them.
    const same = (a: PmNode, b: PmNode) => a.eq(b) || sorted(a) === sorted(b);
    if (!same(this.state.doc, before.doc)) throw new Error(`Undo gave ${JSON.stringify(this.state.doc)}, not ${JSON.stringify(before.doc)}`);
    if (JSON.stringify(this.parts) !== JSON.stringify(before.parts)) throw new Error("Undo did not restore the parts");
    this.redo();
    if (!same(this.state.doc, after.doc)) throw new Error("Redo gave another document");
    if (JSON.stringify(this.parts) !== JSON.stringify(after.parts)) throw new Error("Redo gave other parts");
  }
}
