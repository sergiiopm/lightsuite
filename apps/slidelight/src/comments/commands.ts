/** What this area adds to the actions of the app. */
import { prefs, setPrefs } from "~/app/prefs";
import { registerCommands } from "~/shell/commands";
import { hasRemarks } from "./remarks";

registerCommands([
  { id: "view.comments", label: "comments.toggle", words: "comments.words", enabled: hasRemarks, active: (deck) => prefs.get().comments && hasRemarks(deck), run: () => setPrefs({ comments: !prefs.get().comments }) },
]);
