/**
 * Every action of the app, in one place. The bar, the menus, the keys and the palette read from here.
 * A new area adds its own list with `registerCommands`.
 */
import { t, type MessageKey } from "@/app/i18n";
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";
import { closePaper, openWithDialog, printPaper, save, saveAs } from "~/app/files";
import type { Paper } from "~/app/paper";
import { toggleTheme } from "~/app/prefs";
import { activate, activePaper, papers } from "~/app/session";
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
  /** In a list without context its name says what it is of, as "Next result". */
  of?: MessageKey;
  /** Its key is heard where it makes sense, not by the whole window. */
  quietKey?: boolean;
  /** Its key belongs to the text while one is being written. */
  notInText?: boolean;
  /** Not in the palette. */
  hidden?: boolean;
  enabled?(paper: Paper): boolean;
  /** Why it cannot be used now, in a few words. */
  why?: MessageKey;
  active?(paper: Paper): boolean;
  run(paper: Paper): void;
  /** Works with nothing open. `run` does not look at its paper. */
  free?: true;
}
const commands = new Map<string, AppCommand>();
export const registerCommands = (list: readonly AppCommand[]): void => list.forEach((command) => commands.set(command.id, command));
export const getCommand = (id: string): AppCommand | undefined => commands.get(id);
export const allCommands = (): AppCommand[] => [...commands.values()];
export const isEnabled = (command: AppCommand, paper: Paper | undefined): boolean => (paper ? command.enabled?.(paper) ?? true : command.free === true);
export function execute(id: string): boolean {
  const command = commands.get(id);
  const paper = activePaper();
  if (!command || !isEnabled(command, paper)) return false;
  command.run(paper!);
  return true;
}
export const whyNot = ({ why }: AppCommand): string => t(activePaper() ? why ?? "why.now" : "why.open");
export const nameOf = ({ label, of }: AppCommand): string => (of ? t(of, { name: t(label).toLocaleLowerCase() }) : t(label));

export const paletteOpen = createStore(false);

const tab = (by: number) => () => {
  const { list, active } = papers.get();
  activate(list[(list.findIndex(({ key }) => key === active) + by + list.length) % list.length].key);
};
const several = () => papers.get().list.length > 1;

registerCommands([
  { id: "file.open", label: "app.open", words: "words.open", shortcut: "Mod+O", free: true, run: () => void openWithDialog() },
  { id: "file.save", label: "app.save", words: "words.save", shortcut: "Mod+S", run: (paper) => void save(paper) },
  { id: "file.saveAs", label: "app.saveAs", words: "words.saveAs", shortcut: "Mod+Shift+S", alias: "F12", run: (paper) => void saveAs(paper) },
  { id: "file.print", label: "app.print", words: "words.print", icon: "print", shortcut: "Mod+P", enabled: ({ may }) => may.print, why: "why.print", run: (paper) => void printPaper(paper) },
  { id: "file.reveal", label: "app.showInFolder", enabled: ({ view }) => view.path !== null, why: "why.saved", run: ({ view }) => void backend.showInFolder(view.path!) },
  { id: "file.close", label: "app.close", shortcut: "Mod+W", run: () => void closePaper() },
  { id: "tab.next", label: "app.nextTab", shortcut: "Mod+Tab", enabled: several, why: "why.tab", run: tab(1) },
  { id: "tab.previous", label: "app.previousTab", shortcut: "Mod+Shift+Tab", enabled: several, why: "why.tab", run: tab(-1) },

  { id: "edit.undo", label: "app.undo", icon: "undo", shortcut: "Mod+Z", notInText: true, enabled: ({ doc, mode }) => mode === "read" && doc.undo !== null, why: "why.undo", run: (paper) => void paper.travel("undo") },
  { id: "edit.redo", label: "app.redo", icon: "redo", shortcut: "Mod+Y", alias: "Mod+Shift+Z", notInText: true, enabled: ({ doc, mode }) => mode === "read" && doc.redo !== null, why: "why.redo", run: (paper) => void paper.travel("redo") },

  { id: "view.theme", label: "app.theme", words: "words.theme", free: true, run: toggleTheme },
  { id: "view.area", label: "app.nextArea", shortcut: "F6", run: nextArea },
  { id: "view.palette", label: "app.search", icon: "search", shortcut: "Mod+K", free: true, hidden: true, run: () => paletteOpen.set((open) => !open) },
]);

function nextArea(): void {
  const areas = [".scroll", ".table", ".veil", ".axis", ".bar button:not(:disabled), .bar input", ".tab[aria-selected=true]"]
    .map((selector) => [...document.querySelectorAll<HTMLElement>(selector)].find((element) => element.checkVisibility())).filter((element) => element !== undefined);
  const active = document.activeElement;
  const at = areas.findIndex((element) => element.contains(active) || (active !== null && element.closest(".bar")?.contains(active)));
  areas[(at + 1) % areas.length]?.focus();
}
