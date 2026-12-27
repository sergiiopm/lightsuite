/** What the engine says of a document. Mirrors `crates/pdf/src/{session,facts,order}.rs`. */

/** `[left, bottom, right, top]`, in points of the page before any turn. */
export type Rect = [number, number, number, number];

export interface SourceView { name: string; pages: number; bytes: number; signatures: number; locked: boolean; form: boolean; xfa: boolean }
/** A page of the document. Its id is the same wherever it goes. `copy`: which copy of the page it is, 0 for the one that came, and
 * its form is apart from the others. `turn`: over its own one. `w` and `h`: once turned. */
export interface Sheet { id: number; source: number; page: number; copy: number; turn: number; w: number; h: number; label?: string }
export type NoteKind = "highlight" | "underline" | "strike" | "comment" | "ink";
export interface Note {
  id: number; sheet: number; kind: NoteKind; rects: Rect[]; color: [number, number, number]; text: string; author: string;
  /** As `D:20261226120000`. */
  at: string;
  ink: [x: number, y: number, thick: number][][];
}
export interface Value { source: number; copy: number; name: string; value: string }
/** A note that came with the file and is taken away. */
export interface Gone { source: number; page: number; index: number; kind: number }
export type Size = "light" | "medium" | "strong" | { under: number };
export type Lock = "keep" | "off" | { put: string };
export interface View {
  revision: number; dirty: boolean; undo: string | null; redo: string | null;
  sources: SourceView[];
  /** Null when they are the same as before. */
  sheets: Sheet[] | null;
  values: Value[]; notes: Note[]; gone: Gone[]; size: Size | null; lock: "keep" | "put" | "off"; locked: boolean; moved: boolean;
  /** The source that is the file that was opened. It is another one once its text is recognised. */
  base: number;
}
export type Edit =
  | { do: "move" | "copy"; sheets: number[]; to: number }
  | { do: "turn"; sheets: number[]; by: number }
  | { do: "remove"; sheets: number[] }
  | { do: "insert"; source: number; pages?: number[]; to: number }
  | { do: "fill"; source: number; copy: number; name: string; value: string }
  | { do: "note"; note: Omit<Partial<Note>, "sheet" | "kind"> & Pick<Note, "sheet" | "kind"> }
  | { do: "unnote"; id: number }
  | { do: "drop"; gone: Gone }
  | { do: "size"; size: Size | null }
  | { do: "lock"; lock: Lock };

export interface May { print: boolean; change: boolean; copy: boolean; note: boolean; fill: boolean; pages: boolean }
export interface Link { rect: Rect; page: number | null; y: number | null; url: string | null }
export interface FieldBox {
  name: string; hint: string; kind: "text" | "check" | "radio" | "combo" | "list"; rect: Rect; value: string; on: string; checked: boolean; options: string[];
  readOnly: boolean; required: boolean; multiline: boolean; password: boolean; comb: boolean; many: boolean; free: boolean; limit: number | null; font: number;
}
export interface NoteBox { index: number; kind: number; rect: Rect; rects: Rect[]; color: [number, number, number]; text: string; author: string }
export interface Facts {
  /** The part of the page that is seen. */
  area: Rect;
  /** Its own turn, clockwise. */
  turn: number;
  /** One character for each letter. U+0002 is a hyphen at the end of a line. */
  text: string;
  /** Four numbers for each letter, all zero for those that only separate. */
  boxes: number[];
  links: Link[]; fields: FieldBox[]; notes: NoteBox[];
}
export interface Bookmark { title: string; level: number; open: boolean; page: number | null; y: number | null }
export interface Found { page: number; from: number; to: number; rects: Rect[]; before: string; text: string; after: string }
export interface Finding { hits: Found[]; next: number | null }

/** PDFium counts in code points, and JavaScript in units of 16 bits. */
export const letters = (text: string): string[] => Array.from(text);
