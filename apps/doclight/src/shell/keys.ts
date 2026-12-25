/** Every shortcut of the app, in one listener that hears the keys before the editor. */
import { allCommands } from "@/app/commands";
import { prefs, setPrefs, clampZoom } from "@/app/prefs";
import { matchesShortcut } from "@/app/shortcuts";
import { WORKS_IN_FIELDS } from "./commands";
import { execute } from "./context";

/** What the web view would do with these keys makes no sense in the app. */
const BROWSER = ["F5", "Mod+R", "Mod+Shift+R", "F7", "Mod+G", "Mod+U"];

export function installKeys(): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const inPalette = document.querySelector("dialog.palette[open]");
    if (!inPalette && document.querySelector("dialog[open]")) return;
    const target = event.target as HTMLElement;
    const field = target.closest("input,textarea,select,[contenteditable]:not(.ProseMirror)") !== null;
    const command = allCommands().find(({ id, shortcut }) =>
      shortcut && matchesShortcut(event, shortcut) && (!field || WORKS_IN_FIELDS.test(id)) && (!inPalette || id === "view.palette"));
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
