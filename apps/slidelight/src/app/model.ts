/** What the engine says of a deck. Mirrors `crates/pptx/src/{session,lines,para}.rs`. */
import type { Look } from "~/script/looks";

/** `link`: an address, or "#" and the number of a slide. `look`: the key of everything else that they look like. */
export interface Run { text: string; bold?: boolean; italic?: boolean; link?: string; look?: string }
export const looksSame = (a: Omit<Run, "text">, b: Omit<Run, "text">): boolean =>
  Boolean(a.bold) === Boolean(b.bold) && Boolean(a.italic) === Boolean(b.italic) && a.link === b.link && a.look === b.look;
export type ListKind = "none" | "bullet" | "number";
export interface Line {
  id: number;
  runs: Run[];
  list: ListKind;
  level: number;
  /** It is a picture, the one of the line with this number. */
  picture?: number;
}
export type Composition = "cover" | "text" | "columns" | "figure" | "quote" | "picture" | "photo" | "table";
export const COMPOSITIONS: readonly Composition[] = ["cover", "text", "columns", "figure", "quote", "picture", "photo", "table"];

/** Fractions cut from left, top, right and bottom. Below zero there is air. */
export type Crop = [number, number, number, number];
export interface PictureInfo {
  id: number;
  nth: number;
  /** Its line in the script, when it has one. */
  line: number | null;
  name: string;
  alt: string;
  /** Null when it is linked from outside the file. */
  part: string | null;
  crop: Crop;
  /** Width of its place over its height. */
  ratio: number;
}
/** Twelve colors as "RRGGBB": text, background, the second of each, six accents and two of links. Fonts of titles and of text. */
export interface Theme { colors: string[]; fonts: [string, string] }
/** The names that a file has for each of them. */
export const COLOR_NAMES: readonly (readonly string[])[] = [["tx1", "dk1"], ["bg1", "lt1"], ["tx2", "dk2"], ["bg2", "lt2"], ...[1, 2, 3, 4, 5, 6].map((number) => [`accent${number}`]), ["hlink"], ["folHlink"]];
export interface LayoutView { part: string; name: string }

export interface Thing { id: number; nth: number; kind: string; name: string }
/** The ones that are made here. `other` is one that only PowerPoint plays. */
export type Passing = "none" | "fade" | "push";
/** `dir`: where the slides of a push go. */
export interface Transition { kind: Passing | "other"; dir: "l" | "r" | "u" | "d"; ms: number }
export interface SlideInfo {
  id: number;
  /** Changes whenever the slide is drawn in another way. */
  rev: number;
  /** It cannot be read. It stays as it is in the file. */
  damaged?: boolean;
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
  pictures: PictureInfo[];
  /** Passed over when presenting. */
  hidden: boolean;
  /** How it comes in. */
  transition: Transition;
  /** What it has at the bottom. */
  footers?: Footers;
  /** What it does while it is presented. */
  play?: Play;
}
/** `auto`: the one of the day it is shown. */
export interface Footers { date?: { text: string; auto: boolean }; footer?: string; number?: boolean }
/** Something that happens to some shapes, or to some paragraphs of them: the first one and the last one. */
export interface Act {
  shapes: Picked[];
  paras?: [number, number];
  /** Only the shape behind its text. */
  back?: boolean;
  what: "in" | "out" | "play" | "toggle" | "pause" | "stop";
  look: "none" | "fade" | "wipe";
  /** Side that a wipe starts from. */
  dir: "l" | "r" | "u" | "d";
  /** Milliseconds from the click, and how long it takes. */
  delay: number; ms: number;
}
/** A video or a sound. `cut`: milliseconds that are left out at each end. */
export interface Reel extends Picked { video: boolean; volume: number; muted: boolean; loops: boolean; cut: [number, number]; rewinds: boolean; hides: boolean }
export interface Play {
  start: Act[];
  clicks: Act[][];
  reels: Reel[];
  /** Something of it moves in PowerPoint, and here it is shown at once. */
  still: boolean;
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
  sections: Section[];
  /** What became of the slides that this change brought. */
  arrived?: Arrived;
  /** What is behind the keys of the letters of these slides. */
  looks: Record<string, Look>;
}
/** `otherLook`: they took the one of here. `links`: shapes whose link went to a slide that did not come. `refused`: the two files cannot be mixed. */
export interface Arrived { otherLook: boolean; links: string[]; missing: string[]; refused: boolean }
/** A name for a stretch of slides. All of them are in one, or there are none. */
export interface Section { id: string; name: string; slides: number[] }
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
/** One paragraph of a slide. Distances count as JavaScript does. */
export interface TextAt {
  id: number; nth: number;
  /** Which one of the shape. */
  para: number;
  role: "title" | "line" | "notes" | "other";
  /** The line of the script that says it, and where in it this starts. */
  line: number | null;
  at: number;
  text: string;
}
/** How a slide of others comes out as a script. */
export type Verdict = "good" | "acceptable" | "poor";
/** A line to read and the paragraph it is. The words of a diagram have no shape. */
export interface ReadLine { id?: number; nth?: number; para: number; level: number; text: string }
export interface Read { verdict: Verdict; title: ReadLine[]; lines: ReadLine[]; things: Thing[]; /** Short texts of a drawing that are not lines. */ labels: number }
export interface Rewrite { slide: number; id: number; nth: number; notes: boolean; para: number; from: number; to: number; with: string }
export interface Written { id: number; title: Run[]; lines: Line[]; notes: string }
export type Edit =
  | { type: "script"; order?: number[]; slides: Written[] }
  | { type: "compose"; slide: number; composition: Composition | null }
  | { type: "arrange"; slide: number; shapes: Shift[] }
  /** `grow`: how much a box that is as tall as its text goes down and gets taller. */
  /** `runs`: its letters by paragraphs, with their looks. `cell`: row and column, in a table. */
  | { type: "text"; slide: number; id: number; nth: number; text: string; runs?: Run[][]; cell?: Cell; grow?: [number, number] }
  | { type: "remove"; slide: number; shapes: Picked[] }
  | { type: "stack"; slide: number; shapes: Picked[]; to: Stack }
  | { type: "group"; slide: number; shapes: Picked[] }
  | { type: "ungroup"; slide: number; shapes: Picked[] }
  | { type: "copy"; slide: number; shapes: Picked[]; dx: number; dy: number }
  /** What was copied with this key. */
  | { type: "paste"; slide: number; clip: string }
  | { type: "shape"; slide: number; kind: ShapeKind; at: [number, number, number, number] }
  | { type: "line"; slide: number; line?: Picked; arrow?: boolean; ends: [End, End] }
  | { type: "notes"; slide: number; text: string }
  | { type: "order"; order: number[] }
  | { type: "sections"; sections: Section[] }
  /** Letters for others, by their place. */
  | { type: "rewrite"; changes: Rewrite[] }
  | { type: "duplicate"; slide: number; copy: number }
  | { type: "picture"; slide: number; line: number; after?: number; media: number; name: string; alt: string }
  | { type: "replace"; slide: number; id: number; nth: number; media: number; name: string; alt: string }
  | { type: "crop"; slide: number; id: number; nth: number; crop: Crop }
  | { type: "alt"; slide: number; id: number; nth: number; text: string }
  | { type: "insert"; slide: number; layout: string; after: number }
  | { type: "layout"; slide: number; layout: string }
  | { type: "theme"; theme: Theme }
  /** `more`: others that go with it. */
  | { type: "delete"; slide: number; more?: number[] }
  /** Slides that were copied with this key, with new numbers. `keep`: as they looked there. `again`: in the place of the last change. */
  | { type: "pasteSlides"; after: number; ids: number[]; clip: string; keep?: boolean; again?: boolean }
  | { type: "hide"; slide: number; on: boolean }
  /** Without `covers`, covers are left with none. */
  | { type: "footers"; slides: number[]; covers: boolean; footers: Footers }
  /** Slides with a transition of others keep it. */
  | { type: "transition"; slides: number[]; kind: Passing }
  | { type: "format"; places: Dress[] }
  | { type: "paint"; slide: number; shapes: Picked[]; coat: Coat }
  | { type: "table"; slide: number; id: number; nth: number; change: TableChange }
  | { type: "insertTable"; slide: number; rows: number; columns: number };
/** Row and column of a cell as they are in the file, with those that another one covers. */
export type Cell = readonly [number, number];
/** `by`: in EMU. The edge after a column takes from the next one, and after the last one the table gets wider. */
export type TableChange =
  | { do: "addRow" | "addColumn"; at: Cell; after: boolean }
  | { do: "removeRow" | "removeColumn"; at: number }
  | { do: "edge"; column: number; by: number }
  | { do: "height"; row: number; by: number };
export interface Fitted { id: number; nth: number; scale: number; less: number }

// ---------------------------------------------------------------- the format, of `crates/pptx/src/format.rs`

/** Bold, italic and the key of the rest. */
export interface Wear { bold: boolean; italic: boolean; look: string | null }
/** A change of some letters. What is not said stays. */
export interface Letters {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean;
  /** Percent of a line. */
  baseline?: number;
  font?: string; size?: number; color?: string;
  /** First of all, nothing of their own. */
  clear?: boolean;
  /** First of all, the look of others. */
  wear?: Wear;
  /** What their place has on by itself, so that taking it off is written. */
  given?: string[];
}
export type Align = "l" | "ctr" | "r" | "just";
/** A change of whole paragraphs. `line` is times a line, and the rest points. */
export interface Block { align?: Align; list?: ListKind; step?: number; line?: number; before?: number; after?: number }
/** Where a change goes. Without a paragraph, all of the shape. */
export interface Dress extends Picked { slide: number; para?: number; from?: number; to?: number; letters?: Letters; block?: Block }
/** Letters with all that they inherit. */
export interface Style { font: string; size: number; bold: boolean; italic: boolean; underline: boolean; strike: boolean; baseline: number; color: string | null; /** What a text that shrinks to fit leaves of its sizes. */ scale: number }
export interface Styled extends Picked {
  /** Which one of the shape, those of its cells too. */
  para: number;
  cell: [number, number] | null;
  line: number | null;
  title: boolean;
  align: string; list: ListKind; level: number;
  /** Null when it is so many points. */
  spacing: number | null;
  before: number; after: number;
  /** Letters that say nothing. */
  base: Style;
  runs: Run[];
  /** What would be written where there is nothing. */
  end: Wear;
}
/** "none" or a color as in Letters. Points for the width. */
export interface Coat { fill?: string; line?: string; width?: number; dash?: string }
/** Null is what is not one color. */
export interface Painted { id: number; nth: number; fills: boolean; fill: string | null; line: string | null; width: number; dash: string }
export interface Styles { shapes: Painted[]; paras: Styled[]; looks: Record<string, Look>; colors: [string, string][]; fonts: [string, string] }

export const plain = (runs: readonly Run[]): string => runs.map(({ text }) => text).join("");
