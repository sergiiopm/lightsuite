import type { Paper } from "~/app/paper";
import { leaves } from "~/read/commands";
import { registerCommands } from "~/shell/commands";
import { hold, loose, markText, theirs, unnote } from "./marks";

const can = ({ range, may, mode }: Paper) => range !== null && may.note && mode === "read";
const open = (paper: Paper) => paper.held !== null || theirs.get()?.paper === paper;
registerCommands([
  { id: "mark.highlight", label: "mark.do", words: "mark.words", icon: "mark", shortcut: "Mod+H", enabled: can, why: "why.text", run: (paper) => void markText(paper, "highlight") },
  { id: "mark.underline", label: "mark.doUnder", words: "mark.words", icon: "under", enabled: can, why: "why.text", run: (paper) => void markText(paper, "underline") },
  { id: "mark.strike", label: "mark.doStrike", words: "mark.words", icon: "strike", enabled: can, why: "why.text", run: (paper) => void markText(paper, "strike") },
  { id: "mark.comment", label: "mark.doComment", words: "mark.wordsComment", icon: "comment", shortcut: "Mod+Alt+M", enabled: can, why: "why.text", run: (paper) => void markText(paper, "highlight", true) },
  { id: "mark.loose", label: "mark.loose", words: "mark.wordsComment", icon: "comment", enabled: ({ may, mode, far }) => may.note && mode === "read" && !far, why: "why.note", run: (paper) => void loose(paper) },
  { id: "mark.remove", label: "mark.removeLong", icon: "del", hidden: true, shortcut: "Delete", notInText: true, enabled: open, run: (paper) => void unnote(paper) },
]);
leaves.unshift({ is: open, leave: (paper) => hold(paper, null) });
