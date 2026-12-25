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
import { paintedOf, refresh, stretches, takenOf, targetOf, type Target } from "./state";
import { copyLetters, lettersOf, placesOf, summary, worn, type Change, type Shown } from "./style";
import { freshStyles, knownStyles } from "./styles";

async function relook(pairs: [Wear, Letters][]): Promise<Wear[]> {
  const [wears, looks] = await backend.relook(pairs);
  learnLooks(looks);
  return wears;
}
/** What is taken with its looks known, asking for them if they are not. */
async function sure(deck: Deck): Promise<Target | null> {
  const target = targetOf(deck);
  // Those of whole shapes are what the engine said last. The key before may have changed them.
  if (!target || target.known && target.kind !== "shapes") return target;
  const slides = target.kind === "script" ? [...new Set(stretches(deck.script!.view.state).map(({ slide }) => slide))] : [deck.current];
  await freshStyles(deck, slides);
  return targetOf(deck);
}

const { look, strong, em } = schema.marks;
const marksOf = ({ bold, italic, look: key }: Wear) => [...(key ? [look.create({ key })] : []), ...(bold ? [strong.create()] : []), ...(italic ? [em.create()] : [])];
/** The script has its own letters. The engine only says how each stretch is after the change. */
async function inScript(deck: Deck, change: Change): Promise<void> {
  const { view } = deck.script!;
  const { state } = view;
  const parts = stretches(state).map((part) => ({ ...part, taken: takenOf(deck, part)! }));
  const pairs = new Map<string, { index: number; pair: [Wear, Letters] }>();
  const jobs = parts.flatMap(({ start, taken: { para, pieces } }) => pieces.map(({ wear, from, to }) => {
    const pair: [Wear, Letters] = [wear, lettersOf(para.base, wear, change)];
    const key = JSON.stringify(pair);
    if (!pairs.has(key)) pairs.set(key, { index: pairs.size, pair });
    return { from: start + from, to: start + to, key };
  }));
  const wears = await relook([...pairs.values()].map(({ pair }) => pair));
  if (view.state.doc !== state.doc || !view.state.selection.eq(state.selection)) return;
  const { tr } = view.state;
  const { $from, empty } = tr.selection;
  if (empty) {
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
  const release = holdKeys();
  const now = last.then(work, work).finally(() => release(true));
  last = now.catch(() => undefined);
  return deck.during(now);
};

export function dressLetters(deck: Deck, change: Change): Promise<void> {
  return inTurn(deck, async () => {
    const target = await sure(deck);
    if (!target) return;
    const { kind, taken, caret } = target;
    if (kind === "script") return inScript(deck, change);
    if (kind === "writing" && caret && (taken[0].pieces[0].to > 0 || !taken[0].all)) {
      const [{ para, pieces: [{ wear }] }] = taken;
      const [next] = await relook([[wear, lettersOf(para.base, wear, change)]]);
      const styles = knownStyles(deck, deck.current);
      deck.canvas?.writer?.pend(next, css(worn(para.base, next), { fonts: styles?.fonts ?? ["", ""], colors: styles?.colors ?? [] }));
      return refresh();
    }
    await deck.canvas?.format(placesOf(deck.current, taken, kind === "shapes", change));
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
  return inTurn(deck, async () => {
    if (targetOf(deck)?.kind !== "script") {
      const target = await sure(deck);
      if (target) await deck.canvas?.format(placesOf(deck.current, target.taken, target.kind === "shapes", null, block));
      return;
    }
    // By its line, after the engine has it.
    const parts = stretches(deck.script!.view.state);
    await freshStyles(deck, [...new Set(parts.map(({ slide }) => slide))]);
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
/** What it goes to depends on what is there, which may be still on its way. */
function inTurnToggle(deck: Deck, letters: (now: Shown) => Letters): Promise<void> {
  let made: Letters | null = null;
  return dressLetters(deck, () => (made ??= letters(nowShown(deck)!)));
}
export function raise(deck: Deck, to: 1 | -1): void {
  void inTurnToggle(deck, ({ raised }) => ({ baseline: raised === to ? 0 : to > 0 ? 30 : -25 }));
}
export function setList(deck: Deck, list: "bullet" | "number"): void {
  void dressBlock(deck, { list: nowShown(deck)?.list === list ? "none" : list });
}

/** The look of some letters and of their paragraph, to give it to others. */
export const copied = createStore<{ letters: Change; block: Block; coat?: Coat } | null>(null);
// The next key can already be the one that gives it.
export const copyFormat = (deck: Deck): Promise<void> => inTurn(deck, async () => {
  const target = await sure(deck);
  if (!target?.taken.length) return;
  const { para, pieces } = target.taken.find((item) => item.pieces.some(({ from, to }) => to > from)) ?? target.taken[0];
  const [{ wear }] = pieces;
  const [shape] = target.kind === "shapes" ? paintedOf(deck) : [];
  copied.set({
    letters: copyLetters(worn(para.base, wear), wear),
    block: { align: para.align as Block["align"], ...(para.spacing !== null && { line: para.spacing }), before: Math.round(para.before * 100) / 100, after: Math.round(para.after * 100) / 100 },
    ...(shape && { coat: { ...(shape.fills && shape.fill !== null && { fill: shape.fill }), ...(shape.line !== null && { line: shape.line, ...(shape.line !== "none" && { width: shape.width, ...(shape.dash !== "custom" && { dash: shape.dash }) }) }) } }),
  });
});
/** Paragraphs that are taken whole get what is of the paragraph too. */
export async function pasteFormat(deck: Deck): Promise<void> {
  const from = copied.get();
  const target = from && targetOf(deck);
  if (!from || !target) return;
  const whole = !target.caret && target.taken.every(({ all }) => all);
  if (whole && target.kind !== "script") {
    return inTurn(deck, async () => {
      const now = await sure(deck);
      if (now) await deck.canvas?.format(placesOf(deck.current, now.taken, now.kind === "shapes", from.letters, from.block));
      if (now?.kind === "shapes" && from.coat) await deck.canvas?.paint(from.coat, true);
    });
  }
  await dressLetters(deck, from.letters);
}
export function clearFormat(deck: Deck): void {
  void dressLetters(deck, () => ({ clear: true }));
}
