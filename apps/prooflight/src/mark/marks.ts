/** Highlight, underline, strike out and comment. What is put here can be taken away here, and what came with the file too. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { createStore } from "@/app/store";
import type { Edit, Note, NoteBox, NoteKind, Rect } from "~/app/model";
import type { Paper } from "~/app/paper";
import { prefs } from "~/app/prefs";
import { lettersOf, type Reader } from "~/read/reader";

/** Soft, so that the text is read through them. */
export const TINTS = { water: [195, 230, 227], coral: [255, 211, 199], lilac: [221, 213, 245], grey: [220, 223, 227] } as const;
export type Tint = keyof typeof TINTS;
export const tintOf = (name: string): Tint => (name in TINTS ? (name as Tint) : "water");
export const css = (color: readonly number[]): string => `rgb(${color.map((value) => Math.round(value * 255)).join(" ")})`;
const part = (color: readonly number[]) => color.map((value) => value / 255) as [number, number, number];
const LINE: [number, number, number] = [0.78, 0.16, 0.12];

/** The note that came with the file and whose card is open. */
export interface Theirs { paper: Paper; sheet: number; source: number; page: number; note: NoteBox }
export const theirs = createStore<Theirs | null>(null);

export const stamp = (now = new Date()): string => {
  const two = (value: number) => String(value).padStart(2, "0");
  return `D:${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
};
type NewNote = Extract<Edit, { do: "note" }>["note"];
let last: { id: number; revision: number } | null = null;
/** Put just now, so what is said in it is the same step. */
export const isFresh = (paper: Paper, id: number): boolean => last?.id === id && last.revision === paper.doc.revision;
/** Answers the one that was made. */
export async function addNote(paper: Paper, note: NewNote, merge = false): Promise<Note | null> {
  const before = new Set(paper.doc.notes.map(({ id }) => id));
  if (!(await paper.edit({ do: "note", note: { author: prefs.get().author, at: stamp(), ...note } }, merge))) return null;
  const made = paper.doc.notes.find(({ id }) => !before.has(id)) ?? null;
  last = made && { id: made.id, revision: paper.doc.revision };
  if (made && paper.doc.sources.some(({ signatures }) => signatures) && !paper.known.has("note-signed")) {
    paper.known.add("note-signed");
    notify({ document: paper.key, tag: "signed", text: t("lost.before"), actions: [{ label: t("app.undo"), run: () => void paper.travel("undo") }] });
  }
  return made;
}
/** One for each page that the selected text goes over. All of them are one step. */
export async function markText(paper: Paper, kind: Exclude<NoteKind, "ink" | "comment">, talk = false): Promise<void> {
  const { range } = paper;
  if (!range) return;
  const [first, last] = [paper.indexOf(range.from.sheet), paper.indexOf(range.to.sheet)];
  const sheets = paper.sheets.slice(first, last + 1);
  const color = kind === "highlight" ? part(TINTS[tintOf(talk ? "grey" : prefs.get().tint)]) : LINE;
  let done: Note | null = null;
  for (const [index, sheet] of sheets.entries()) {
    const letters = lettersOf(await paper.read(sheet));
    const rects = letters.rects(index === 0 ? range.from.at : 0, index === sheets.length - 1 ? range.to.at : letters.chars.length);
    if (!rects.length) continue;
    const next = await addNote(paper, { sheet: sheet.id, kind, rects: rects as Rect[], color, text: "", ink: [] }, done !== null);
    if (!next) return;
    done ??= next;
    // What is said goes with the first one.
    if (talk) break;
  }
  paper.range = null;
  if (talk && done) hold(paper, done.id);
  else paper.pulse();
}
export function hold(paper: Paper, id: number | null): void {
  theirs.set(null);
  const was = heldOf(paper);
  // A loose one that says nothing is nothing.
  if (was?.kind === "comment" && !was.text && was.id !== id) void paper.edit({ do: "unnote", id: was.id });
  paper.held = id;
  if (id !== null) Object.assign(paper, { range: null, chosen: [] });
  paper.pulse();
}
export const heldOf = (paper: Paper): Note | undefined => paper.doc.notes.find(({ id }) => id === paper.held);
export async function unnote(paper: Paper): Promise<void> {
  const other = theirs.get();
  if (paper.held !== null) await paper.edit({ do: "unnote", id: paper.held });
  else if (other?.paper === paper) {
    theirs.set(null);
    await paper.edit({ do: "drop", gone: { source: other.source, page: other.page, index: other.note.index, kind: other.note.kind } });
  }
  paper.pulse();
  paper.focus();
}
/** Loose, for what has no text under it. In the middle of what is seen. */
export async function loose(paper: Paper): Promise<void> {
  const reader = paper.stage as Reader;
  const { top, height } = reader.scroll.getBoundingClientRect();
  const leaf = reader.under(top + height * 0.38);
  if (!leaf?.frame) return;
  const page = leaf.page.getBoundingClientRect();
  const down = Math.max(page.top + 24, Math.min(page.bottom - 24, top + height * 0.38));
  const [x, y] = reader.point(leaf, page.right - 44 * leaf.scale, down);
  const made = await addNote(paper, { sheet: leaf.sheet.id, kind: "comment", rects: [[x, y - 18, x + 18, y]], color: part(TINTS.water), text: "", ink: [] });
  if (made) hold(paper, made.id);
}
/** Puts all of it further, in points of the page. */
export const moved = (note: Note, dx: number, dy: number): Note => ({
  ...note, rects: note.rects.map(([l, b, r, up]) => [l + dx, b + dy, r + dx, up + dy]), ink: note.ink.map((stroke) => stroke.map(([x, y, w]) => [x + dx, y + dy, w])),
});
/** Around its middle. */
export function sized(note: Note, by: number): Note {
  const all = note.ink.flat();
  const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  return { ...note, ink: note.ink.map((stroke) => stroke.map(([x, y, w]) => [cx + (x - cx) * by, cy + (y - cy) * by, w * by])) };
}
