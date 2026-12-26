/**
 * What the paginator knows about the document. Positions exist twice: `h` and friends are
 * what the browser laid out, and place things on screen; the `fit` ones are ideal metrics
 * that do not depend on the pixel ratio, and decide where pages break.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Beside, FlowLine, TextFlow } from "./flow";
import type { Frame } from "./frames";

export interface Line {
  /** From the top of the box. */
  top: number;
  bottom: number;
  fitTop: number;
  fitBottom: number;
  notes: string[];
}

export interface ForcedBreak {
  kind: "page" | "column";
  /** Offset of the break node inside the paragraph content. */
  rel: number;
  /** Nothing but the paragraph mark follows: the next block moves, not this one. */
  atEnd: boolean;
}

interface BaseBox {
  node: PmNode;
  /** Place among the top-level boxes. Kept current by the engine, like `pos`. */
  index: number;
  /** Document position before the node. Kept current by the engine. */
  pos: number;
  h: number;
  fit: number;
  /** Distance to the previous box, or to the top of the cell. */
  lead: number;
  fitLead: number;
  before: number;
  after: number;
  keepNext: boolean;
  breakBefore: boolean;
  /** Section that ends with this box. */
  sectionEnd: string | null;
  /** An empty paragraph that only ends a section: Word draws it on the last line above, without height. */
  mark?: boolean;
  /** Placed out of the flow, so it takes no height. */
  frame?: Frame;
  /** Footnotes anywhere inside, in order. */
  notes: string[];
  endnotes: string[];
  /** Inline objects with an anchor: offsets from `pos`. */
  anchors: number[];
  /** From the left of the column, what it needs to have free beside an object, when its lines cannot go around. */
  across(): { left: number; right: number };
}

/** The lines of a paragraph worked out here: in columns of different width, or with objects. */
export interface FlowPlan {
  flow: TextFlow | null;
  lines: FlowLine[];
  /** Column width of every line. */
  widths: number[];
}

export interface TextBox extends BaseBox {
  kind: "text";
  keepLines: boolean;
  widow: boolean;
  /** Lines it needs before a break, to hold a drop cap. */
  head: number;
  /** Every line has the same, known height. */
  uniform: boolean;
  /** Height of a line, and what is above the first. */
  line: number;
  padTop: number;
  forced: ForcedBreak[];
  /** Backgrounds or borders that must not be painted between pages. */
  painted: boolean;
  lines(): Line[];
  /** Index of the first line after forced break number `index`. */
  forcedLine(index: number): number;
  /** Offset in the paragraph content where line `index` starts. */
  lineStart(index: number): number;
  plan?: FlowPlan;
  /**
   * Works out the lines again for a column, from line `from` on. `beside` are the objects of the page, and `top` where
   * the paragraph starts in it, or line `from`.
   */
  reflow(width: number, from: number, around?: { beside: Beside; top: number }): void;
  /** Line with the object at an offset of the content. */
  lineOf(offset: number): number;
}

export interface Cell {
  node: PmNode;
  pos: number;
  row: number;
  rowspan: number;
  /** Padding alone, and with the border: where the content starts. */
  padding: number;
  padTop: number;
  padBottom: number;
  boxes: Box[];
}

export interface Row {
  top: number;
  bottom: number;
  fitTop: number;
  fitBottom: number;
  cantSplit: boolean;
  keepNext: boolean;
  /** Has a height of its own, so a gap has to be added to it. */
  sized: boolean;
  notes: string[];
  /** Cells that start in this row. */
  cells(): Cell[];
  /** Cells of earlier rows that reach into this one. */
  spanning(): Cell[];
}

export interface TableBox extends BaseBox {
  kind: "table";
  rows: Row[];
  headerRows: number;
  /** Updates the positions of the cells read so far. */
  /** Takes the node of an edit that changed text and no measure. */
  adopt(node: PmNode): void;
  move(by: number): void;
}

export interface AtomBox extends BaseBox {
  kind: "atom";
}

export type Box = TextBox | TableBox | AtomBox;

export function moveBox(box: Box, pos: number): void {
  const by = pos - box.pos;
  if (by === 0) return;
  box.pos = pos;
  if (box.kind === "table") box.move(by);
}
