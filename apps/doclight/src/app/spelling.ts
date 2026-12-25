/** Spelling of the word under the pointer. The underlines come from the web view, and the words from Windows. */
import type { Editor } from "@tiptap/core";
import { backend, describeError } from "@/app/backend";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { getFormatting, getParts } from "@/editor/core";
import { getSettings, subscribeSettings } from "@/features/settings/store";

export interface Misspelling { word: string; from: number; to: number; language: string | undefined; suggestions: string[] }

const LETTER = /[\p{L}\p{M}\p{N}'’]/u;
/** Longer than this and the menu opens without suggestions. */
const PATIENCE = 350;

/** The last question. The press of the button asks it, and the menu, which opens on release, finds it on its way. */
let asked: { key: string; answer: ReturnType<typeof backend.checkWord> } | null = null;
function check(word: string, language: string | undefined) {
  const key = `${word}\n${language}`;
  if (asked?.key !== key) asked = { key, answer: backend.checkWord(word, language).catch(() => null) };
  return asked.answer;
}

/** The word around a position, without the quotes around it. Deleted text and objects end a word. */
export function wordAt(editor: Editor, pos: number): { word: string; from: number; to: number } | null {
  const $pos = editor.state.doc.resolve(pos);
  if (!$pos.parent.inlineContent) return null;
  let text = "";
  $pos.parent.forEach((node) => {
    text += node.isText && !node.marks.some((mark) => mark.type.name === "deletion") ? node.text : " ".repeat(node.nodeSize);
  });
  let from = $pos.parentOffset;
  let to = from;
  while (from > 0 && LETTER.test(text[from - 1])) from -= 1;
  while (to < text.length && LETTER.test(text[to])) to += 1;
  while (from < to && /['’]/.test(text[from])) from += 1;
  while (to > from && /['’]/.test(text[to - 1])) to -= 1;
  const word = text.slice(from, to);
  return /\p{L}/u.test(word) ? { word, from: $pos.start() + from, to: $pos.start() + to } : null;
}

/** Null when it is well written, when nothing or something else is selected, or when Windows takes too long. */
export async function misspellingAt(editor: Editor): Promise<Misspelling | null> {
  const { state } = editor;
  const { from, to, $from } = state.selection;
  if (!getSettings().spellcheck || !$from.parent.inlineContent) return null;
  const found = wordAt(editor, from);
  if (!found || (from !== to && (from !== found.from || to !== found.to))) return null;
  const language = getFormatting(state).run.lang ?? getParts(state).settings.language ?? undefined;
  const late = new Promise<null>((resolve) => setTimeout(resolve, PATIENCE, null));
  const answer = await Promise.race([check(found.word, language), late]);
  return answer && editor.state.doc === state.doc ? { ...found, language, suggestions: answer.suggestions } : null;
}

export function correct(editor: Editor, { from, to, word }: Misspelling, suggestion: string): void {
  const { state, view } = editor;
  if (state.doc.textBetween(from, to) === word) view.dispatch(state.tr.insertText(suggestion, from, to).scrollIntoView());
  view.focus();
}

export async function learn({ word, language }: Misspelling): Promise<void> {
  try {
    await backend.addToDictionary(word, language);
    asked = null;
    notify({ tag: "dictionary", text: t("shell.learned", { word }) });
  } catch (error) {
    notify({ tone: "error", tag: "dictionary", text: t("shell.learnFailed", { word, reason: describeError(error) }) });
  }
}

/** Every text inherits it from the page. */
export function followSpelling(): void {
  const apply = () => { document.body.spellcheck = getSettings().spellcheck; };
  apply();
  subscribeSettings(apply);
}
