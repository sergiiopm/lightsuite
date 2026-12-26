/** What this area adds to the actions of the app. */
import "./locales";
import { registerCommands } from "~/shell/commands";
import { isBusy, printing } from "./output";

registerCommands([{
  id: "file.print", label: "print.open", words: "print.words", shortcut: "Mod+P", enabled: () => !isBusy(),
  run: (deck) => {
    deck.commit();
    printing.set(deck);
  },
}]);
