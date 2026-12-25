/** What this area adds to the actions of the app. */
import "./locales";
import { registerCommands, type AppCommand } from "~/shell/commands";
import { canPass, canPassAll, passAll, PASSINGS, setPassing } from "./motion";
import { present } from "./show";

registerCommands([
  { id: "show.script", label: "show.start", words: "show.startWords", icon: "script", shortcut: "Alt+F5", run: (deck) => present(deck, null, true) },
  ...PASSINGS.map((kind): AppCommand => ({
    id: `pass.${kind}`, label: `show.${kind}`, of: "show.passOf", words: "show.passWords",
    enabled: canPass, active: ({ slide }) => slide?.transition.kind === kind, run: (deck) => setPassing(deck, kind),
  })),
  { id: "pass.all", label: "show.passAll", words: "show.passWords", enabled: canPassAll, run: passAll },
]);
