/**
 * Every action of the app, in one place. The bar, the menus, the keys and the palette read from here.
 * A new area adds its own list with `registerCommands`.
 */
import { t, type MessageKey } from "@/app/i18n";
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { closeDeck, newDeck, openWithDialog, save, saveAs } from "~/app/files";
import { COMPOSITIONS } from "~/app/model";
import { prefs, setPrefs, toggleTheme } from "~/app/prefs";
import { activate, activeDeck, decks } from "~/app/session";
import { linking } from "~/links/links";
import { openLayouts } from "~/looks/open";
import { canMoveSection, canStep, inSection, newSection, removeSection, renameSection, stepSection, stepSlide } from "~/order/sections";
import { present } from "~/present/show";
import "~/reading/locales";
import { isTrusted } from "~/reading/reads";
import { bold, canLink, deleteSlide, hasMark, italic, linesIn, linkAt, newSlide, shiftLevel, toggleList } from "~/script/commands";
import type { GlyphName } from "./icons";

export interface AppCommand {
  id: string;
  label: MessageKey;
  /** Other names for the palette. */
  words?: MessageKey;
  icon?: GlyphName;
  shortcut?: string;
  /** Another key that does the same and is not shown. */
  alias?: string;
  /** In a list without context its name says what it is of, as "Columns composition". */
  of?: MessageKey;
  /** Its key is heard by the script or the list, not by the window. */
  quietKey?: boolean;
  /** Where its key is heard, when another command has the same one for the rest of the window. */
  heard?(): boolean;
  enabled?(deck: Deck): boolean;
  active?(deck: Deck): boolean;
  run(deck: Deck): void;
}
const commands = new Map<string, AppCommand>();
export const registerCommands = (list: readonly AppCommand[]): void => list.forEach((command) => commands.set(command.id, command));
export const getCommand = (id: string): AppCommand | undefined => commands.get(id);
export const allCommands = (): AppCommand[] => [...commands.values()];
export function execute(id: string): boolean {
  const command = commands.get(id);
  const deck = activeDeck();
  if (!command || !deck || command.enabled?.(deck) === false) return false;
  command.run(deck);
  return true;
}
export const nameOf = ({ label, of }: AppCommand): string => (of ? t(of, { name: t(label).toLocaleLowerCase() }) : t(label));

export const paletteOpen = createStore(false);

const inScript = ({ script, draft }: Deck) => script !== null && draft === null;
const picked = ({ script }: Deck) => script !== null && script.picture !== null;
const lists = (deck: Deck) => inScript(deck) && linesIn(deck.script!.view.state).length > 0;
const step = (by: number) => (deck: Deck) => {
  const next = deck.order[deck.index + by];
  if (next !== undefined) deck.go(next);
};
const tab = (by: number) => () => {
  const { list, active } = decks.get();
  activate(list[(list.findIndex(({ key }) => key === active) + by + list.length) % list.length].key);
};

registerCommands([
  { id: "file.new", label: "app.new", words: "words.new", shortcut: "Mod+N", run: () => void newDeck() },
  { id: "file.open", label: "app.open", words: "words.open", shortcut: "Mod+O", run: () => void openWithDialog() },
  { id: "file.save", label: "app.save", words: "words.save", shortcut: "Mod+S", run: (deck) => void save(deck) },
  { id: "file.saveAs", label: "app.saveAs", words: "words.saveAs", shortcut: "Mod+Shift+S", alias: "F12", run: (deck) => void saveAs(deck) },
  { id: "file.reveal", label: "app.showInFolder", enabled: ({ view }) => view.path !== null, run: ({ view }) => void backend.showInFolder(view.path!) },
  { id: "file.close", label: "app.close", shortcut: "Mod+W", run: () => void closeDeck() },
  { id: "tab.next", label: "app.nextTab", shortcut: "Mod+Tab", enabled: () => decks.get().list.length > 1, run: tab(1) },
  { id: "tab.previous", label: "app.previousTab", shortcut: "Mod+Shift+Tab", enabled: () => decks.get().list.length > 1, run: tab(-1) },

  { id: "edit.undo", label: "app.undo", icon: "undo", shortcut: "Mod+Z", enabled: ({ canUndo, view, draft }) => canUndo || view.dirty && draft !== null, run: (deck) => void deck.travel("undo") },
  { id: "edit.redo", label: "app.redo", icon: "redo", shortcut: "Mod+Y", alias: "Mod+Shift+Z", enabled: ({ canRedo }) => canRedo, run: (deck) => void deck.travel("redo") },

  { id: "text.bold", label: "app.bold", shortcut: "Mod+B", enabled: inScript, active: ({ script }) => script !== null && hasMark(script.view.state, "strong"), run: ({ script }) => void script!.run(bold) },
  { id: "text.italic", label: "app.italic", shortcut: "Mod+I", enabled: inScript, active: ({ script }) => script !== null && hasMark(script.view.state, "em"), run: ({ script }) => void script!.run(italic) },
  { id: "text.link", label: "links.tool", words: "links.words", icon: "link", shortcut: "Mod+Shift+K", enabled: (deck) => inScript(deck) && canLink(deck.script!.view.state), active: ({ script }) => script !== null && linkAt(script.view.state) !== null, run: (deck) => linking.set(deck) },
  { id: "text.bullets", label: "app.bullets", words: "words.bullets", icon: "bullets", shortcut: "Mod+Shift+8", enabled: lists, active: (deck) => isList(deck, "bullet"), run: ({ script }) => void script!.run(toggleList("bullet")) },
  { id: "text.numbers", label: "app.numbers", words: "words.numbers", icon: "numbers", shortcut: "Mod+Shift+7", enabled: lists, active: (deck) => isList(deck, "number"), run: ({ script }) => void script!.run(toggleList("number")) },
  { id: "text.more", label: "app.indentMore", shortcut: "Tab", quietKey: true, enabled: (deck) => lists(deck) && shiftLevel(1)(deck.script!.view.state), run: ({ script }) => void script!.run(shiftLevel(1)) },
  { id: "text.less", label: "app.indentLess", shortcut: "Shift+Tab", quietKey: true, enabled: (deck) => lists(deck) && shiftLevel(-1)(deck.script!.view.state), run: ({ script }) => void script!.run(shiftLevel(-1)) },

  { id: "slide.new", label: "app.newSlide", words: "words.newSlide", icon: "slide", shortcut: "Mod+M", run: (deck) => (deck.script ? void deck.script.run(newSlide) : openLayouts(deck, "insert")) },
  { id: "slide.duplicate", label: "app.duplicate", words: "words.duplicate", icon: "dup", shortcut: "Mod+D", run: duplicate },
  { id: "slide.delete", label: "app.deleteSlide", words: "words.deleteSlide", icon: "delSlide", enabled: ({ order, script }) => order.length > 1 || script !== null, run: (deck) => {
    if (deck.script) deck.script.run(deleteSlide);
    else void deck.edit({ type: "delete", slide: deck.current });
  } },
  { id: "slide.hide", label: "app.hideSlide", words: "words.hideSlide", active: ({ slide }) => slide?.hidden ?? false, run: (deck) => void deck.edit({ type: "hide", slide: deck.current, on: !deck.slide?.hidden }) },
  { id: "slide.up", label: "app.slideUp", shortcut: "Alt+ArrowUp", enabled: (deck) => canStep(deck, -1), run: (deck) => stepSlide(deck, -1) },
  { id: "slide.down", label: "app.slideDown", shortcut: "Alt+ArrowDown", enabled: (deck) => canStep(deck, 1), run: (deck) => stepSlide(deck, 1) },
  { id: "text.up", label: "app.lineUp", shortcut: "Alt+Shift+ArrowUp", enabled: (deck) => lists(deck) || picked(deck), run: ({ script }) => void script!.stepLines(-1) },
  { id: "text.down", label: "app.lineDown", shortcut: "Alt+Shift+ArrowDown", enabled: (deck) => lists(deck) || picked(deck), run: ({ script }) => void script!.stepLines(1) },
  { id: "section.new", label: "sections.new", words: "sections.words", run: (deck) => void newSection(deck) },
  { id: "section.rename", label: "sections.rename", words: "sections.words", enabled: inSection, run: renameSection },
  { id: "section.remove", label: "sections.remove", words: "sections.words", enabled: inSection, run: (deck) => removeSection(deck) },
  { id: "section.up", label: "sections.up", words: "sections.words", enabled: (deck) => canMoveSection(deck, -1), run: (deck) => stepSection(deck, -1) },
  { id: "section.down", label: "sections.down", words: "sections.words", enabled: (deck) => canMoveSection(deck, 1), run: (deck) => stepSection(deck, 1) },
  { id: "slide.next", label: "app.nextSlide", enabled: ({ index, order }) => index < order.length - 1, run: step(1) },
  { id: "slide.previous", label: "app.previousSlide", enabled: ({ index }) => index > 0, run: step(-1) },
  {
    id: "slide.auto", label: "app.auto", of: "stage.compositionOf", words: "words.auto", enabled: ({ script }) => script !== null, active: ({ slide }) => slide?.auto ?? false,
    run: (deck) => void deck.edit({ type: "compose", slide: deck.current, composition: deck.slide?.auto ? deck.slide.composition : null }),
  },
  ...COMPOSITIONS.map((composition): AppCommand => ({
    id: `slide.${composition}`, label: composition === "text" ? "stage.titleText" : `stage.${composition}`, of: "stage.compositionOf", words: "words.compose",
    enabled: ({ script }) => script !== null, run: (deck) => void deck.edit({ type: "compose", slide: deck.current, composition }),
  })),

  { id: "show.start", label: "app.present", words: "words.present", icon: "present", shortcut: "F5", run: (deck) => void present(deck, null) },
  { id: "show.here", label: "app.presentHere", words: "words.presentHere", shortcut: "Shift+F5", run: (deck) => void present(deck, deck.current) },
  { id: "view.script", label: "app.script", words: "words.script", icon: "script", active: () => prefs.get().script, run: (deck) => {
    setPrefs({ script: !prefs.get().script });
    if (prefs.get().script) requestAnimationFrame(() => deck.focus());
    else document.querySelector<HTMLElement>(".live")?.focus();
  } },
  { id: "view.reading", label: "reading.toggle", words: "reading.toggleWords", enabled: (deck) => isTrusted(deck) === true, run: (deck) => {
    setPrefs({ script: true, reading: !(prefs.get().script && prefs.get().reading) });
    requestAnimationFrame(() => deck.focus());
  } },
  { id: "view.theme", label: "app.theme", words: "words.theme", run: toggleTheme },
  { id: "view.area", label: "app.nextArea", shortcut: "F6", run: nextArea },
  { id: "view.palette", label: "app.search", icon: "search", shortcut: "Mod+K", run: () => paletteOpen.set((open) => !open) },
]);

function isList({ script }: Deck, list: string): boolean {
  const lines = script ? linesIn(script.view.state) : [];
  return lines.length > 0 && lines.every(({ node }) => node.attrs.list === list);
}
async function duplicate(deck: Deck): Promise<void> {
  const copy = deck.newSlideId();
  if (await deck.edit({ type: "duplicate", slide: deck.current, copy })) deck.go(copy);
}
function nextArea(): void {
  const areas = [".script-page .text, .thumbs [aria-current], .read [aria-current]", ".live", ".looks [tabindex='0'], .notes textarea", ".remarks [tabindex='0']", ".bar button:not(:disabled)"]
    .map((selector) => [...document.querySelectorAll<HTMLElement>(selector)].find((element) => element.checkVisibility())).filter((element) => element !== undefined);
  const at = areas.findIndex((element) => element.contains(document.activeElement) || element.closest(".bar")?.contains(document.activeElement));
  areas[(at + 1) % areas.length]?.focus();
}
