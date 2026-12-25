/** Every shortcut of the app, in one listener that hears the keys before the text. */
import { matchesShortcut } from "@/app/shortcuts";
import { allCommands, execute } from "./commands";

/** What the web view would do with these keys makes no sense in the app. */
const BROWSER = ["F5", "Mod+R", "Mod+Shift+R", "F7", "Mod+G", "Mod+U", "Mod+P", "Mod+F", "F3"];

export function installKeys(): void {
  window.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    // Letters are the many, and no shortcut is a letter alone.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;
    const inPalette = document.querySelector("dialog.palette[open]");
    if (!inPalette && document.querySelector("dialog[open]")) return;
    // A menu opened with the pointer leaves the focus in the text.
    const menu = event.key === "Escape" && [...document.querySelectorAll<HTMLElement>(".ui-pop:popover-open")].at(-1);
    if (menu && !menu.contains(event.target as Node)) {
      event.preventDefault();
      event.stopPropagation();
      return menu.hidePopover();
    }
    const matches = allCommands().filter(({ id, shortcut, alias, quietKey, heard }) =>
      !quietKey && [shortcut, alias].some((keys) => keys && matchesShortcut(event, keys)) && (!inPalette || id === "view.palette") && heard?.() !== false);
    const command = matches.find(({ heard }) => heard) ?? matches[0];
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      // A key held down does not ask for the same file again and again.
      if (!event.repeat || !command.id.startsWith("file.")) execute(command.id);
    } else if (BROWSER.some((shortcut) => matchesShortcut(event, shortcut))) event.preventDefault();
  }, true);
  window.addEventListener("wheel", (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });
  // The menu of the web view has nothing of the app. In a text it has the spelling, which is of use.
  window.addEventListener("contextmenu", (event) => {
    if (!(event.target as Element).closest("input, textarea, [contenteditable]") && !event.composedPath().some((node) => node instanceof HTMLElement && node.isContentEditable)) event.preventDefault();
  });
}
