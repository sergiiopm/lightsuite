import type { AppCommand } from "@/app/commands";
import { getContext } from "@/editor/core";

export const mathCommands: AppCommand[] = [
  { id: "insert.equation", label: "features.insert.equation", icon: "eq", shortcut: "Mod+Alt+Q", run: ({ open }) => open("equation") },
  { id: "equation.edit", label: "features.equation.edit", icon: "eq", enabled: ({ editor }) => getContext(editor.state).object?.node.type.name === "math", run: ({ open }) => open("equation") },
];
