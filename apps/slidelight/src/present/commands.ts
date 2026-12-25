/** What this area adds to the actions of the app. */
import "./locales";
import { registerCommands } from "~/shell/commands";
import { present } from "./show";

registerCommands([{ id: "show.script", label: "show.start", words: "show.startWords", icon: "script", shortcut: "Alt+F5", run: (deck) => present(deck, null, true) }]);
