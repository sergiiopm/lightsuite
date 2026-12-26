/** What this area adds to the actions of the app. */
import "./locales";
import { registerCommands } from "~/shell/commands";
import { fit, next, now, step, zoom } from "./zoom";

registerCommands([
  { id: "view.zoomIn", label: "zoom.in", words: "zoom.words", shortcut: "Mod++", alias: "Mod+=", enabled: () => next(now(), 1) !== undefined, run: () => step(1) },
  { id: "view.zoomOut", label: "zoom.out", words: "zoom.words", shortcut: "Mod+-", enabled: () => next(now(), -1) !== undefined, run: () => step(-1) },
  { id: "view.zoomFit", label: "zoom.fit", words: "zoom.words", shortcut: "Mod+0", enabled: () => zoom.get().level !== null, run: fit },
]);
