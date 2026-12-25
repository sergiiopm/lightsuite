import "@/features/find/messages";
import { registerCommands } from "~/shell/commands";
import { openFind, step } from "./finder";

const go = (by: 1 | -1) => () => void step(by).then((done) => { if (!done) openFind(false); });
registerCommands([
  { id: "find", label: "find.title", words: "words.find", icon: "search", shortcut: "Mod+F", run: () => openFind(false) },
  { id: "find.replace", label: "find.showReplace", words: "words.find", shortcut: "Mod+H", run: () => openFind(true) },
  { id: "find.next", label: "find.next", of: "words.found", shortcut: "F3", run: go(1) },
  { id: "find.previous", label: "find.previous", of: "words.found", shortcut: "Shift+F3", run: go(-1) },
]);
