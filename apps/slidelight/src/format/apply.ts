/** Changes of format, wherever the letters are: in the script, in a text that is being written, or in whole shapes. */
import { holdKeys } from "@/app/hold";
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { Block, Dress, Letters, Style, Styles, Wear, Coat } from "~/app/model";
import { APART, bold, italic, shiftLevel, toggleList } from "~/script/commands";
import { learnLooks, lookBehind } from "~/script/looks";
import { schema } from "~/script/schema";
import { seen } from "./colors";
import { hold, paintedOf, refresh, sameLetters, stretches, takenOf, targetOf, type Held, type Target } from "./state";
import { copyLetters, lettersOf, placesOf, summary, worn, type Change, type Shown } from "./style";
import { freshStyles, knownStyles } from "./styles";

async function relook(pairs: [Wear, Letters][]): Promise<Wear[]> {
  const [wears, looks] = await backend.relook(pairs);
  learnLooks(looks);
  return wears;
}
/** What was taken with its looks known, asking for them if they are not. */
async function sure(deck: Deck, held: Held | null): Promise<Target | null> {
  const target = held && held.look();
  // Those of whole shapes are what the engine said last. The key before may have changed them.
  if (!target || target.known && target.kind !== "shapes") return target;
  await freshStyles(deck, held.slides);
  return held.look();
}

const { look, strong, em } = schema.marks;
const marksOf = ({ bold, italic, look: key }: Wear) => [...(key ? [look.create({ key })] : []), ...(bold ? [strong.create()] : []), ...(italic ? [em.create()] : [])];
/** The script has its own letters. The engine only says how each stretch is after the change. */
async function inScript(deck: Deck, selection: NonNullable<Held["selection"]>, change: Change): Promise<void> {
  const { view } = deck.script!;
  const { state } = view;
  const parts = stretches({ doc: state.doc, selection }).map((part) => ({ ...part, taken: takenOf(deck, part)! }));
  const pairs = new Map<string, { index: number; pair: [Wear, Letters] }>();
  const jobs = parts.flatMap(({ start, taken: { para, pieces } }) => pieces.map(({ wear, from, to }) => {
    const pair: [Wear, Letters] = [wear, lettersOf(para.base, wear, change)];
    const key = JSON.stringify(pair);
    if (!pairs.has(key)) pairs.set(key, { index: pairs.size, pair });
    return { from: start + from, to: start + to, key };
  }));
  const wears = await relook([...pairs.values()].map(({ pair }) => pair));
  if (!sameLetters(view.state.doc, state.doc)) return;
  const { tr } = view.state;
  const { $from, from, to } = tr.selection;
  if (selection.empty) {
    // For the next letters there, and somebody went to another place.
    if (from !== selection.from || to !== selection.to) return;
    const kept = (state.storedMarks ?? $from.marks()).filter(({ type }) => type === schema.marks.link);
    tr.setStoredMarks([...kept, ...marksOf(wears[0])].reduce((set, mark) => mark.addToSet(set), [] as readonly ReturnType<typeof strong.create>[]));
  } else {
    for (const { from, to, key } of jobs) {
      if (to === from) continue;
      for (const mark of [look, strong, em]) tr.removeMark(from, to, mark);
      for (const mark of marksOf(wears[pairs.get(key)!.index])) tr.addMark(from, to, mark);
    }
    tr.setMeta(APART, true);
  }
  view.dispatch(tr);
  refresh();
}

/** As the engine draws it, for letters that are about to be written. */
function css({ font, size, bold, italic, underline, strike, baseline, color }: Style, { fonts, colors }: Pick<Styles, "fonts" | "colors">): string {
  const name = nameOfFont(font, fonts);
  const paint = color && seen(color, new Map(colors));
  const lines = [underline && "underline", strike && "line-through"].filter(Boolean).join(" ");
  return `font-family:'${name.replace(/['"\\;]/g, "")}',sans-serif;--z:${baseline ? (size * 2) / 3 : size};font-weight:${bold ? 700 : 400};font-style:${italic ? "italic" : "normal"};text-decoration:${lines || "none"};`
    + `${baseline ? `vertical-align:${(baseline / 100) * 1.5}em;` : ""}${paint ? `color:#${paint};` : ""}`;
}
export const nameOfFont = (font: string, fonts: readonly [string, string] | undefined): string => (font.startsWith("+mj") ? fonts?.[0] : font.startsWith("+mn") ? fonts?.[1] : null) || font;

/** One at a time: each is about what the one before left. */
let last: Promise<unknown> = Promise.resolve();
const inTurn = (deck: Deck, work: () => Promise<void>): Promise<void> => {
  // The next letters are for a text that is changing. With whole shapes nothing is held: a key that waits would come
  // after a click that was made after it, and be about another shape.
  const release = deck.canvas?.writer || !deck.taken.length ? holdKeys() : () => undefined;
  const now = last.then(work, work).finally(() => release(true));
  last = now.catch(() => undefined);
  return deck.during(now);
};

export const dressLetters = (deck: Deck, change: Change): Promise<void> => dress(deck, () => change);
/** What is taken is read now. `changeFor`: what is done depends on what is there, which may be still on its way. */
function dress(deck: Deck, changeFor: (now: Shown) => Change, held = hold(deck)): Promise<void> {
  return inTurn(deck, async () => {
    const target = await sure(deck, held);
    if (!held || !target) return;
    const { kind, taken, caret } = target;
    const change = changeFor(summary(taken));
    if (kind === "script") return inScript(deck, held.selection!, change);
    if (kind === "writing" && caret && (taken[0].pieces[0].to > 0 || !taken[0].all)) {
      // For the next letters there, and somebody went to another place.
      const now = targetOf(deck);
      if (now?.kind !== "writing" || !now.caret || now.taken[0].para.id !== taken[0].para.id || now.taken[0].index !== taken[0].index || now.taken[0].pieces[0].from !== taken[0].pieces[0].from) return;
      const [{ para, pieces: [{ wear }] }] = taken;
      const [next] = await relook([[wear, lettersOf(para.base, wear, change)]]);
      const styles = knownStyles(deck, deck.current);
      deck.canvas?.writer?.pend(next, css(worn(para.base, next), { fonts: styles?.fonts ?? ["", ""], colors: styles?.colors ?? [] }));
      return refresh();
    }
    await deck.canvas?.format(placesOf(held.slides[0], taken, kind === "shapes", change));
  });
}
export function dressBlock(deck: Deck, block: Block): Promise<void> {
  if (targetOf(deck)?.kind === "script" && (block.list || block.step)) {
    // The script says by itself what is a list.
    const { script } = deck;
    if (block.step) script!.run(shiftLevel(block.step > 0 ? 1 : -1));
    else {
      const all = summary(targetOf(deck)!.taken).list;
      if (all !== block.list) script!.run(toggleList(block.list === "none" ? all ?? "bullet" : block.list!));
    }
    return Promise.resolve();
  }
  const held = hold(deck);
  return inTurn(deck, async () => {
    if (!held) return;
    if (!held.selection) {
      const target = await sure(deck, held);
      if (target) await deck.canvas?.format(placesOf(held.slides[0], target.taken, target.kind === "shapes", null, block));
      return;
    }
    // By its line, after the engine has it.
    await freshStyles(deck, held.slides);
    if (!held.look()) return;
    const parts = stretches({ doc: deck.script!.view.state.doc, selection: held.selection });
    const places = parts.flatMap((part): Dress[] => {
      const taken = takenOf(deck, part);
      return taken?.para.id ? [{ slide: part.slide, id: taken.para.id, nth: taken.para.nth, para: taken.index, block }] : [];
    });
    if (places.length) await deck.edit({ type: "format", places });
  });
}

type Toggle = "bold" | "italic" | "underline" | "strike";
const nowShown = (deck: Deck): Shown | null => {
  const target = targetOf(deck);
  return target && summary(target.taken);
};
/** On, unless all of it already is. */
export function toggle(deck: Deck, name: Toggle): void {
  const target = targetOf(deck);
  if (!target) return;
  if (target.kind === "script" && (name === "bold" || name === "italic")) {
    // As fast as a letter, when nothing around has a say.
    const simple = target.known ? target.taken.every(({ para, pieces }) => !para.base[name] && pieces.every(({ wear }) => lookBehind(wear.look ?? undefined)[name] === undefined))
      : target.taken.every(({ para }) => !para.title);
    if (simple) {
      deck.script!.run(name === "bold" ? bold : italic);
      return refresh();
    }
  }
  void inTurnToggle(deck, (now) => ({ [name]: now[name] !== true }));
}
function inTurnToggle(deck: Deck, letters: (now: Shown) => Letters): Promise<void> {
  return dress(deck, (now) => { const made = letters(now); return () => made; });
}
export function raise(deck: Deck, to: 1 | -1): void {
  void inTurnToggle(deck, ({ raised }) => ({ baseline: raised === to ? 0 : to > 0 ? 30 : -25 }));
}
export function setList(deck: Deck, list: "bullet" | "number"): void {
  void dressBlock(deck, { list: nowShown(deck)?.list === list ? "none" : list });
}

/** The look of some letters and of their paragraph, to give it to others. */
export const copied = createStore<{ letters: Change; block: Block; coat?: Coat } | null>(null);
/** It is on its way. The next key can already be the one that gives it. */
let copying = 0;
export const canPaste = (): boolean => copying > 0 || copied.get() !== null;
export function copyFormat(deck: Deck): Promise<void> {
  const held = hold(deck);
  copying += 1;
  return inTurn(deck, () => copyLook(deck, held).finally(() => { copying -= 1; }));
}
async function copyLook(deck: Deck, held: Held | null): Promise<void> {
  const target = await sure(deck, held);
  if (!held || !target?.taken.length) return;
  const { para, pieces } = target.taken.find((item) => item.pieces.some(({ from, to }) => to > from)) ?? target.taken[0];
  const [{ wear }] = pieces;
  const [shape] = target.kind === "shapes" ? paintedOf(deck, held.shapes, held.slides[0]) : [];
  copied.set({
    letters: copyLetters(worn(para.base, wear), wear),
    block: { align: para.align as Block["align"], ...(para.spacing !== null && { line: para.spacing }), before: Math.round(para.before * 100) / 100, after: Math.round(para.after * 100) / 100 },
    ...(shape && { coat: { ...(shape.fills && shape.fill !== null && { fill: shape.fill }), ...(shape.line !== null && { line: shape.line, ...(shape.line !== "none" && { width: shape.width, ...(shape.dash !== "custom" && { dash: shape.dash }) }) }) } }),
  });
}
/** Paragraphs that are taken whole get what is of the paragraph too. */
export async function pasteFormat(deck: Deck): Promise<void> {
  const held = hold(deck);
  const target = held && held.look();
  // The one that is copied just before may be on its way.
  if (!target) return;
  const whole = !target.caret && target.taken.every(({ all }) => all);
  const taken = deck.taken.map(({ id, nth }) => ({ id, nth }));
  await last;
  const from = copied.get();
  if (!from) return;
  if (whole && target.kind !== "script") {
    return inTurn(deck, async () => {
      const now = await sure(deck, held);
      if (now) await deck.canvas?.format(placesOf(held.slides[0], now.taken, now.kind === "shapes", from.letters, from.block));
      if (now?.kind === "shapes" && from.coat) await deck.canvas?.paint(from.coat, true, taken, held.slides[0]);
    });
  }
  await dress(deck, () => from.letters, held);
}
export function clearFormat(deck: Deck): void {
  void dressLetters(deck, () => ({ clear: true }));
}
