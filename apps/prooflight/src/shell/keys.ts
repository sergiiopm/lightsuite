/** Every shortcut of the app, in one listener that hears the keys before the page. */
import { matchesShortcut } from "@/app/shortcuts";
import { activePaper } from "~/app/session";
import { allCommands, execute, isEnabled } from "./commands";

/** What the web view would do with these keys makes no sense in the app. */
const BROWSER = ["F5", "Mod+R", "Mod+Shift+R", "F7", "Mod+G", "Mod+U", "Mod+P", "Mod+F", "F3", "Mod++", "Mod+-", "Mod+0"];
const PLAIN = /^(Arrow|Enter$|Delete$)/;
export const isWriting = (target: EventTarget | null): boolean => target instanceof Element && target.closest("input:not([type=checkbox], [type=radio]), textarea") !== null;

export function installKeys(): void {
  // The page has the focus nearly always. A frame around it only helps whoever goes from one part of the window to another.
  const root = document.documentElement;
  window.addEventListener("keydown", ({ key, ctrlKey }) => { if (key === "F6" || (key === "Tab" && !ctrlKey)) root.toggleAttribute("data-areas", true); }, true);
  window.addEventListener("pointerdown", () => root.removeAttribute("data-areas"), true);
  window.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    // Letters are the many, and no shortcut is a letter alone.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;
    const inPalette = document.querySelector("dialog.palette[open]");
    if (!inPalette && document.querySelector("dialog[open]")) return;
    // A menu opened with the pointer leaves the focus in the page.
    const menu = event.key === "Escape" && [...document.querySelectorAll<HTMLElement>(".ui-pop:popover-open")].at(-1);
    if (menu && menu.contains(event.target as Node)) return;
    if (menu) {
      event.preventDefault();
      event.stopPropagation();
      return menu.hidePopover();
    }
    const those = allCommands().filter(({ id, shortcut, alias, quietKey }) =>
      !quietKey && [shortcut, alias].some((keys) => keys && matchesShortcut(event, keys)) && (!inPalette || id === "view.palette"));
    // One key may be of several things, and only one of them can be done at a time.
    const command = those.find((one) => isEnabled(one, activePaper())) ?? those[0];
    // An arrow, Enter or Delete alone belong to what has the focus, unless there is something in the page for them.
    if (command && PLAIN.test(event.key) && !event.ctrlKey && !event.altKey && (!isEnabled(command, activePaper()) || (event.target as Element).closest?.("button, a, select, [role=slider], .card"))) return;
    if (command?.notInText && isWriting(event.target)) return;
    // Escape is of whoever has something to leave.
    if (event.key === "Escape" && command && !isEnabled(command, activePaper())) return;
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      // A key held down does not ask for the same file again and again.
      if (!event.repeat || !command.id.startsWith("file.")) execute(command.id);
    } else if (BROWSER.some((shortcut) => matchesShortcut(event, shortcut))) event.preventDefault();
  }, true);
  window.addEventListener("wheel", (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });
  // The menu of the web view has nothing of the app.
  window.addEventListener("contextmenu", (event) => { if (!isWriting(event.target)) event.preventDefault(); });
}
