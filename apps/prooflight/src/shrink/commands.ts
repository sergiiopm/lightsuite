import { leaves } from "~/read/commands";
import { registerCommands } from "~/shell/commands";
import { begin, end } from "./shrink";

registerCommands([
  { id: "shrink", label: "shrink.long", words: "shrink.words", icon: "shrink", enabled: ({ mode, may }) => mode === "read" && may.pages, why: "why.pages", run: (paper) => void begin(paper) },
  { id: "shrink.off", label: "shrink.off", words: "shrink.words", enabled: ({ doc }) => doc.size !== null, why: "why.shrunk", run: (paper) => void paper.edit({ do: "size", size: null }) },
]);
leaves.unshift({ is: ({ mode }) => mode === "shrink", leave: end });
