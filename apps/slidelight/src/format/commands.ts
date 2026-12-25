/** The format of letters and paragraphs, for the bar, the keys and the palette. */
import type { MessageKey } from "@/app/i18n";
import type { Deck } from "~/app/deck";
import type { Align } from "~/app/model";
import { registerCommands, type AppCommand } from "~/shell/commands";
import { clearFormat, copied, copyFormat, dressBlock, dressLetters, pasteFormat, raise, setList, toggle } from "./apply";
import "./locales";
import { shown, targetOf } from "./state";
import { sizeSeen, stepSize, type Shown } from "./style";

/** The words go on having the keys. */
export function act(deck: Deck, work: Promise<unknown> | void): void {
  void Promise.resolve(work).then(() => { if (!document.querySelector(".ui-pop:popover-open")) back(deck); });
}
export function back(deck: Deck): void {
  if (deck.canvas?.resume()) return;
  const now = document.activeElement;
  // Whoever has them already, keeps them.
  if (now && now !== document.body && !now.closest(".bar, .ui-pop")) return;
  deck.focus();
}
const enabled = (deck: Deck): boolean => targetOf(deck) !== null;
const isNow = (test: (now: Shown) => boolean) => (): boolean => {
  const now = shown.get();
  return now !== null && test(now);
};
const one = (id: string, label: MessageKey, words: MessageKey, more: Partial<AppCommand> & Pick<AppCommand, "run">): AppCommand => ({ id, label, words, enabled, ...more });
const letter = (name: "bold" | "italic" | "underline" | "strike", shortcut?: string): AppCommand =>
  one(`text.${name}`, `shell.${name}`, `lookWords.${name}`, { shortcut, active: isNow((now) => now[name] === true), run: (deck) => act(deck, toggle(deck, name)) });
const align = (how: Align, name: "left" | "center" | "right" | "justify", icon: AppCommand["icon"], shortcut: string): AppCommand =>
  one(`paragraph.${name}`, `shell.${name}`, "lookWords.align", { icon, shortcut, active: isNow((now) => now.align === how), run: (deck) => act(deck, dressBlock(deck, { align: how })) });
const step = (by: 1 | -1) => (deck: Deck) => act(deck, dressLetters(deck, (now) => ({ size: stepSize(sizeSeen(now), by) })));
const inList = (by: 1 | -1) => (deck: Deck): boolean => {
  const target = targetOf(deck);
  return target !== null && target.taken.some(({ para: { list, level } }) => (target.kind !== "script" || list !== "none" && level + by <= 4) && level + by >= 0 && level + by <= 8);
};

registerCommands([
  letter("bold", "Mod+B"), letter("italic", "Mod+I"), letter("underline", "Mod+U"), letter("strike"),
  one("text.superscript", "shell.superscript", "lookWords.superscript", { active: isNow(({ raised }) => raised === 1), run: (deck) => act(deck, raise(deck, 1)) }),
  one("text.subscript", "shell.subscript", "lookWords.subscript", { active: isNow(({ raised }) => raised === -1), run: (deck) => act(deck, raise(deck, -1)) }),
  one("text.larger", "shell.larger", "lookWords.larger", { icon: "plus", shortcut: "Mod+Shift+>", run: step(1) }),
  one("text.smaller", "shell.smaller", "lookWords.smaller", { icon: "minus", shortcut: "Mod+Shift+<", run: step(-1) }),
  one("text.clear", "shell.clear", "lookWords.clear", { shortcut: "Mod+Space", run: (deck) => act(deck, clearFormat(deck)) }),
  one("text.copyFormat", "shell.copyFormat", "lookWords.copy", { shortcut: "Mod+Shift+C", run: (deck) => act(deck, copyFormat(deck)) }),
  one("text.pasteFormat", "shell.pasteFormat", "lookWords.paste", { shortcut: "Mod+Shift+V", why: "why.copy", enabled: (deck) => copied.get() !== null && enabled(deck), run: (deck) => act(deck, pasteFormat(deck)) }),
  align("l", "left", "left", "Mod+L"), align("ctr", "center", "center", "Mod+E"), align("r", "right", "right", "Mod+R"), align("just", "justify", "just", "Mod+J"),
  one("text.bullets", "shell.bullets", "words.bullets", { icon: "bullets", shortcut: "Mod+Shift+8", active: isNow(({ list }) => list === "bullet"), run: (deck) => act(deck, setList(deck, "bullet")) }),
  one("text.numbers", "shell.numbers", "words.numbers", { icon: "numbers", shortcut: "Mod+Shift+7", active: isNow(({ list }) => list === "number"), run: (deck) => act(deck, setList(deck, "number")) }),
  one("text.more", "app.indentMore", "lookWords.level", { icon: "indent", shortcut: "Tab", quietKey: true, why: "why.list", enabled: inList(1), run: (deck) => act(deck, dressBlock(deck, { step: 1 })) }),
  one("text.less", "app.indentLess", "lookWords.level", { icon: "outdent", shortcut: "Shift+Tab", quietKey: true, why: "why.list", enabled: inList(-1), run: (deck) => act(deck, dressBlock(deck, { step: -1 })) }),
]);
