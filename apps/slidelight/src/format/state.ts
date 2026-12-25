/** What the format of the bar and of the keys is about: the letters that are taken, and how they look. */
import { createStore, sameShape } from "@/app/store";
import type { Node } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import type { Deck } from "~/app/deck";
import type { Painted, Styled, Wear } from "~/app/model";
import { activeDeck, decks, onPulse } from "~/app/session";
import { pictureIn } from "~/script/commands";
import { runsOf, schema } from "~/script/schema";
import { familyOf } from "~/stage/places";
import { learned, knownStyles, wantStyles } from "./styles";
import { PLAIN, piecesOf, summary, wearOf, type Shown, type Taken } from "./style";

export interface Target {
  /** A text that is being written on the slide, whole shapes, or the script. */
  kind: "writing" | "shapes" | "script";
  taken: Taken[];
  /** Only a place where one writes. */
  caret: boolean;
  /** The engine has said how all of it looks. */
  known: boolean;
}

/** The lines and titles that the selection of the script touches, with the part of each. */
export interface Stretch { slide: number; node: Node; /** Where its letters start. */ start: number; from: number; to: number }
export function stretches({ doc, selection }: EditorState): Stretch[] {
  const out: Stretch[] = [];
  let slide = 0;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (node.type === schema.nodes.slide) slide = node.attrs.id as number;
    if (node.type !== schema.nodes.title && node.type !== schema.nodes.line) return node.type === schema.nodes.slide || node === doc;
    const start = pos + 1;
    out.push({ slide, node, start, from: Math.max(0, selection.from - start), to: Math.min(node.content.size, selection.to - start) });
    return false;
  });
  // The end of a line above or the start of one below is not a part of it, unless it is all there is.
  const some = out.filter(({ from, to, node }) => to > from || !node.content.size);
  return some.length ? some : out;
}
const nobody = (title: boolean): Styled => ({
  id: 0, nth: 0, para: 0, cell: null, line: null, title, align: "l", list: "none", level: 0, spacing: 1, before: 0, after: 0, base: PLAIN, runs: [], end: { bold: false, italic: false, look: null },
});
function marksAt(state: EditorState): Wear {
  const marks = state.storedMarks ?? state.selection.$from.marks();
  return wearOf({
    bold: schema.marks.strong.isInSet(marks) !== undefined, italic: schema.marks.em.isInSet(marks) !== undefined, look: schema.marks.look.isInSet(marks)?.attrs.key as string | undefined,
  });
}
/** Letters of the script with the places that they have on their slides. */
export function takenOf(deck: Deck, stretch: Stretch): Taken | null {
  const { slide, node, from, to } = stretch;
  const title = node.type === schema.nodes.title;
  const paras = knownStyles(deck, slide)?.paras ?? [];
  // A line that is not on its slide yet looks like the others.
  const para = paras.find((item) => (title ? item.title : item.line === node.attrs.id)) ?? null;
  const like = para ?? paras.find((item) => (title ? item.title : item.line !== null)) ?? nobody(title);
  const state = deck.script!.view.state;
  const own = { ...like, list: title ? "none" : node.attrs.list as Styled["list"], level: title ? 0 : node.attrs.level as number };
  const pieces = to > from ? piecesOf(runsOf(node), from, to) : [{ wear: state.selection.empty ? marksAt(state) : own.end, from, to: from }];
  return { para: para ? own : { ...own, id: 0 }, index: like.para, pieces, all: from === 0 && to === node.content.size };
}

export function targetOf(deck: Deck): Target | null {
  const { canvas, chosen, current, script, draft } = deck;
  if (canvas?.writer) {
    const taken = canvas.writer.taken();
    return { kind: "writing", taken, caret: taken.length === 1 && taken[0].pieces.length === 1 && taken[0].pieces[0].from === taken[0].pieces[0].to, known: true };
  }
  // Notes that are being written have no format.
  if (draft) return null;
  if (chosen.length && !(script?.picture)) {
    const all = deck.taken.flatMap((root) => familyOf(deck.shapes, root)).filter(({ writes, kind }) => writes || kind === "graphicFrame");
    if (!all.length) return null;
    const styles = knownStyles(deck, current);
    wantStyles(deck, [current]);
    const paras = styles?.paras.filter((para) => all.some(({ id, nth }) => id === para.id && nth === para.nth)) ?? [];
    if (styles && !paras.length) return null;
    return { kind: "shapes", caret: false, known: styles !== undefined, taken: paras.map((para) => ({ para, index: para.para, pieces: para.runs.length ? piecesOf(para.runs) : [{ wear: para.end, from: 0, to: 0 }], all: true })) };
  }
  if (!script || pictureIn(script.view.state)) return null;
  const { state } = script.view;
  const parts = stretches(state);
  if (!parts.length) return null;
  const slides = [...new Set(parts.map(({ slide }) => slide))];
  wantStyles(deck, slides);
  return { kind: "script", caret: state.selection.empty, known: slides.every((slide) => knownStyles(deck, slide)), taken: parts.map((part) => takenOf(deck, part)).filter((item) => item !== null) };
}

/** Those that are taken, with what their groups hold, and the one that is being written. */
export function paintedOf(deck: Deck): Painted[] {
  const all = knownStyles(deck, deck.current)?.shapes ?? [];
  return deck.taken.flatMap((shape) => familyOf(deck.shapes, shape)).map(({ id, nth }) => all.find((item) => item.id === id && item.nth === nth)).filter((item) => item !== undefined);
}
/** Null when there is nothing with a format. */
export const shown = createStore<Shown & { kind: Target["kind"] } | null>(null);
let waiting = 0;
function look(): void {
  waiting = 0;
  const deck = activeDeck();
  const target = deck ? targetOf(deck) : null;
  const next = target && { kind: target.kind, ...summary(target.taken) };
  if (!sameShape(shown.get(), next)) shown.set(next);
}
/** Once for each frame, whatever happens in it. */
export const refresh = (): void => { waiting ||= requestAnimationFrame(look); };
onPulse(refresh);
decks.subscribe(refresh);
learned.subscribe(refresh);
document.addEventListener("selectionchange", refresh);
