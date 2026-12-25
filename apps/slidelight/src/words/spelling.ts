/** Spelling of the word under the pointer, after Doclight's. The underlines come from the web view, and the words from Windows. */
import type { Node } from "prosemirror-model";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend, describeError } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { prefs } from "~/app/prefs";
import "./locales";

export interface Word { word: string; from: number; to: number }
export interface Misspelling extends Word { suggestions: string[] }

const LETTER = /[\p{L}\p{M}\p{N}'’]/u;
/** The word around a position, without the quotes around it. */
export function wordAt(doc: Node, pos: number): Word | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.inlineContent) return null;
  const text = $pos.parent.textBetween(0, $pos.parent.content.size, "", " ");
  let from = $pos.parentOffset;
  let to = from;
  while (from > 0 && LETTER.test(text[from - 1])) from -= 1;
  while (to < text.length && LETTER.test(text[to])) to += 1;
  while (from < to && /['’]/.test(text[from])) from += 1;
  while (to > from && /['’]/.test(text[to - 1])) to -= 1;
  const word = text.slice(from, to);
  return /\p{L}/u.test(word) ? { word, from: $pos.start() + from, to: $pos.start() + to } : null;
}

/** The last question. The press of the button asks it, and the menu, which opens on release, finds it on its way. */
let asked: { key: string; answer: ReturnType<typeof backend.checkWord> } | null = null;
function check(word: string, language: string) {
  const key = `${word}\n${language}`;
  if (asked?.key !== key) asked = { key, answer: backend.checkWord(word, language).catch(() => null) };
  return asked.answer;
}
/** Null when it is well written, and when nothing or something else is selected. */
export async function misspellingAt(deck: Deck): Promise<Misspelling | null> {
  const { state } = deck.script!.view;
  const { from, to } = state.selection;
  const found = prefs.get().spelling ? wordAt(state.doc, from) : null;
  if (!found || (from !== to && (from !== found.from || to !== found.to))) return null;
  const answer = await check(found.word, deck.language);
  return answer && deck.script!.view.state.doc === state.doc ? { ...found, suggestions: answer.suggestions } : null;
}
export function correct(deck: Deck, { from, to, word }: Misspelling, suggestion: string): void {
  const { view } = deck.script!;
  const { state } = view;
  if (state.doc.textBetween(from, to) === word) view.dispatch(state.tr.insertText(suggestion, from, to).scrollIntoView());
  view.focus();
}
export async function learn(deck: Deck, { word }: Misspelling): Promise<void> {
  try {
    await backend.addToDictionary(word, deck.language);
    asked = null;
    notify({ tag: "dictionary", text: t("spelling.learned", { word }) });
  } catch (error) {
    notify({ tone: "error", tag: "dictionary", text: t("spelling.learnFailed", { word, reason: describeError(error) }) });
  }
}
/** Every text takes it from the page. */
export function followSpelling(): void {
  const apply = () => { document.body.spellcheck = prefs.get().spelling; };
  apply();
  prefs.subscribe(apply);
}
