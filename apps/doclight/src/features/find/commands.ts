import type { AppCommand } from "@/app/commands";
import { repeat } from "./query";

export const findCommands: AppCommand[] = [
  { id: "find", label: "features.find", icon: "search", shortcut: "Mod+F", run: ({ open }) => open("find", { replace: false }) },
  { id: "find.replace", label: "features.find.replace", shortcut: "Mod+H", run: ({ open }) => open("find", { replace: true }) },
  {
    id: "find.next", label: "features.find.next", shortcut: "F3",
    run: ({ editor, open }) => { if (!repeat(editor, 1)) open("find", { replace: false }); },
  },
  {
    id: "find.previous", label: "features.find.previous", shortcut: "Shift+F3",
    run: ({ editor, open }) => { if (!repeat(editor, -1)) open("find", { replace: false }); },
  },
];
