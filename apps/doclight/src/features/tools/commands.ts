import type { AppCommand } from "@/app/commands";

export const toolCommands: AppCommand[] = [
  { id: "file.settings", label: "features.file.settings", shortcut: "Mod+,", run: ({ open }) => open("settings") },
  { id: "tools.wordCount", label: "features.tools.wordCount", run: ({ open }) => open("wordCount") },
];
