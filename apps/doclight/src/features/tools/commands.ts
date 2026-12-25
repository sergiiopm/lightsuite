import type { AppCommand } from "@/app/commands";
import { getLayout } from "@/layout";

export const toolCommands: AppCommand[] = [
  { id: "file.settings", label: "features.file.settings", shortcut: "Mod+,", run: ({ open }) => open("settings") },
  { id: "file.templates", label: "features.file.templates", run: ({ open }) => open("templates") },
  { id: "file.merge", label: "features.file.merge", enabled: ({ editor }) => Boolean(getLayout(editor.view)), run: ({ open }) => open("merge") },
  { id: "tools.wordCount", label: "features.tools.wordCount", run: ({ open }) => open("wordCount") },
];
