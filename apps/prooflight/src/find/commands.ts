import type { Sheet } from "~/app/model";
import type { Paper } from "~/app/paper";
import { registerCommands } from "~/shell/commands";
import { onPulse, activePaper } from "~/app/session";
import { close, follow, open, step } from "./finder";

/** The pages of each search. When they are others, it is done again. */
const searched = new WeakMap<Paper, readonly Sheet[]>();
onPulse(() => {
  const paper = activePaper();
  if (!paper) return;
  const before = searched.get(paper);
  searched.set(paper, paper.sheets);
  if (paper.find && before && before !== paper.sheets) follow(paper);
});
registerCommands([
  { id: "find", label: "find.title", words: "words.find", icon: "search", shortcut: "Mod+F", run: (paper) => void open(paper) },
  { id: "find.next", label: "find.next", of: "words.found", icon: "down", shortcut: "F3", enabled: ({ find }) => (find?.hits.length ?? 0) > 0, why: "why.found", run: (paper) => step(paper, 1) },
  { id: "find.previous", label: "find.previous", of: "words.found", icon: "up", shortcut: "Shift+F3", enabled: ({ find }) => (find?.hits.length ?? 0) > 0, why: "why.found", run: (paper) => step(paper, -1) },
  { id: "find.close", label: "find.close", icon: "x", hidden: true, enabled: ({ find }) => find !== null, run: close },
]);
