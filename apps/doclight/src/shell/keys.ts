/** Every shortcut of the app, in one listener that hears the keys before the editor. */
import { allCommands } from "@/app/commands";
import { openPanels } from "@/app/panel-state";
import { prefs, setPrefs, clampZoom } from "@/app/prefs";
import { matchesShortcut } from "@/app/shortcuts";
import { leaveArea } from "./areas";
import { WORKS_IN_FIELDS } from "./commands";
import { execute } from "./context";

/** What the web view would do with these keys makes no sense in the app. */
const BROWSER = ["F5", "Mod+R", "Mod+Shift+R", "F7", "Mod+G", "Mod+U"];

/** Shift+F3 is also the change of case of Word, so it only goes back in a search that is open. */
const isFree = (id: string) => id === "find.previous" && !Object.values(openPanels.get()).some((panel) => panel?.name === "find");

export function installKeys(): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    // Letters are the many, and no shortcut is a letter alone.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;
    const inPalette = document.querySelector("dialog.palette[open]");
    if (!inPalette && document.querySelector("dialog[open]")) return;
    const target = event.target as HTMLElement;
    // A menu opened with the pointer leaves the focus in the text, which keeps Escape for itself.
    const menu = event.key === "Escape" && [...document.querySelectorAll<HTMLElement>(".ui-pop:popover-open")].at(-1);
    if (menu && !menu.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      return;
    }
    if (event.key === "Escape" && leaveArea(target)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const field = target.closest("input,textarea,select,[contenteditable]:not(.ProseMirror)") !== null;
    const command = allCommands().find(({ id, shortcut, alias }) =>
      [shortcut, alias].some((keys) => keys && matchesShortcut(event, keys)) && !isFree(id) && (!field || WORKS_IN_FIELDS.test(id)) && (!inPalette || id === "view.palette"));
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      execute(command.id);
    } else if (!event.defaultPrevented && import.meta.env.PROD && BROWSER.some((shortcut) => matchesShortcut(event, shortcut))) {
      event.preventDefault();
    }
  };
  let zoom = 0;
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    // A mouse wheel moves in notches and a touchpad in small steps. Both end in the same place.
    zoom -= Math.max(-50, Math.min(50, event.deltaY));
    if (Math.abs(zoom) < 10) return;
    setPrefs({ zoom: clampZoom(prefs.get().zoom * Math.exp(zoom / 500)) });
    zoom = 0;
  };
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("wheel", onWheel);
  };
}
