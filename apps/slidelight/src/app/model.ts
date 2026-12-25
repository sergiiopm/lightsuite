/** What the engine says of a deck. Mirrors `crates/pptx/src/{session,lines,para}.rs`. */
export interface Run { text: string; bold?: boolean; italic?: boolean }
export type ListKind = "none" | "bullet" | "number";
export interface Line { id: number; runs: Run[]; list: ListKind; level: number }
export type Composition = "cover" | "text" | "columns" | "figure";
export const COMPOSITIONS: readonly Composition[] = ["cover", "text", "columns", "figure"];

export interface Thing { id: number; nth: number; kind: string; name: string }
export interface SlideInfo {
  id: number;
  /** Changes whenever the slide is drawn in another way. */
  rev: number;
  /** The composition follows the text. */
  auto: boolean;
  /** The only texts to measure, on slides of others. */
  touched: Picked[] | null;
  title: Run[];
  lines: Line[];
  notes: string;
  composition: Composition | null;
  byHand: boolean;
  things: Thing[];
  /** Passed over when presenting. */
  hidden: boolean;
}
export interface Changed {
  order: number[];
  /** Only those that are not as they were. */
  slides: SlideInfo[];
  /** Texts to measure before saving. */
  unfit: number[];
  revision: number;
  dirty: boolean;
  undo: boolean;
  redo: boolean;
  caret: string | null;
  /** Shapes that this change made. */
  made: Picked[];
}
/** A shape of a slide. PowerPoint lets several have the same id: `nth` counts those before it. */
export interface Picked { id: number; nth: number }
/** Distances in EMU of the slide, 9525 a pixel, and degrees. */
export interface Shift extends Picked { dx?: number; dy?: number; dw?: number; dh?: number; turn?: number; flipH?: boolean; flipV?: boolean }
export type Stack = "front" | "back" | "forward" | "backward";
export type ShapeKind = "text" | "rect" | "roundRect" | "ellipse" | "triangle" | "rightArrow";
export interface To extends Picked { site: number }
export interface End { x: number; y: number; to?: To | null }
/** A shape as the canvas needs it. An upright box in EMU, turned around its centre. */
export interface ShapeInfo extends Picked {
  name: string; kind: string; depth: number;
  x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean;
  placeholder: string | null;
  /** Waits for its text. What its layout asks for, or nothing. */
  empty: string | null;
  line: boolean; resizes: boolean; turns: boolean; groups: boolean; copies: boolean; writes: boolean;
  sites: [number, number][];
  joins: [To | null, To | null];
}
export interface Written { id: number; title: Run[]; lines: Line[]; notes: string }
export type Edit =
  | { type: "script"; order?: number[]; slides: Written[] }
  | { type: "compose"; slide: number; composition: Composition | null }
  | { type: "arrange"; slide: number; shapes: Shift[] }
  /** `grow`: how much a box that is as tall as its text goes down and gets taller. */
  | { type: "text"; slide: number; id: number; nth: number; text: string; grow?: [number, number] }
  | { type: "remove"; slide: number; shapes: Picked[] }
  | { type: "stack"; slide: number; shapes: Picked[]; to: Stack }
  | { type: "group"; slide: number; shapes: Picked[] }
  | { type: "ungroup"; slide: number; shapes: Picked[] }
  | { type: "copy"; slide: number; shapes: Picked[]; dx: number; dy: number }
  | { type: "shape"; slide: number; kind: ShapeKind; at: [number, number, number, number] }
  | { type: "line"; slide: number; line?: Picked; arrow?: boolean; ends: [End, End] }
  | { type: "notes"; slide: number; text: string }
  | { type: "order"; order: number[] }
  | { type: "duplicate"; slide: number; copy: number }
  | { type: "delete"; slide: number }
  | { type: "hide"; slide: number; on: boolean };
export interface Fitted { id: number; nth: number; scale: number; less: number }

export const plain = (runs: readonly Run[]): string => runs.map(({ text }) => text).join("");
