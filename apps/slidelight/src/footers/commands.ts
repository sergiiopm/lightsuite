/** What this area adds to the actions of the app. */
import "./locales";
import { registerCommands } from "~/shell/commands";
import { footing } from "./open";

registerCommands([
  { id: "slide.footers", label: "footers.open", words: "footers.words", enabled: ({ slide }) => !slide?.damaged, run: (deck) => footing.set(deck) },
]);
