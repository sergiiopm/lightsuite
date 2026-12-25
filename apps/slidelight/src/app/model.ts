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
}
export interface Written { id: number; title: Run[]; lines: Line[]; notes: string }
export type Edit =
  | { type: "script"; order?: number[]; slides: Written[] }
  | { type: "compose"; slide: number; composition: Composition | null }
  | { type: "move"; slide: number; id: number; nth: number; dx: number; dy: number }
  | { type: "text"; slide: number; id: number; nth: number; text: string }
  | { type: "notes"; slide: number; text: string }
  | { type: "order"; order: number[] }
  | { type: "duplicate"; slide: number; copy: number }
  | { type: "delete"; slide: number }
  | { type: "hide"; slide: number; on: boolean };
export interface Fitted { id: number; nth: number; scale: number; less: number }

export const plain = (runs: readonly Run[]): string => runs.map(({ text }) => text).join("");
