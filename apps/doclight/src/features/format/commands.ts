import type { AppCommand } from "@/app/commands";
import { getLanguage } from "@/app/i18n";
import { getContext, run, updateStyleToSelection } from "@/editor/core";

export const formatCommands: AppCommand[] = [
  { id: "format.font", label: "features.format.font", get shortcut() { return getLanguage() === "es" ? "Mod+Alt+F" : "Mod+D"; }, run: ({ open }) => open("font") },
  { id: "format.paragraph", label: "features.format.paragraph", icon: "spacing", run: ({ open }) => open("paragraph") },
  { id: "format.tabs", label: "features.format.tabs", run: ({ open }) => open("paragraph", { tab: "stops" }) },
  {
    id: "format.borders", label: "features.format.borders", icon: "borders",
    run: ({ editor, open }) => (getContext(editor.state).table ? open("table", { tab: "borders" }) : open("paragraph", { tab: "borders" })),
  },
  { id: "format.styles", label: "features.format.styles", run: ({ open }) => open("styles") },
  { id: "format.styleNew", label: "features.format.styleNew", run: ({ open }) => open("styles", { create: true }) },
  { id: "format.styleUpdate", label: "features.format.styleUpdate", run: ({ editor }) => void run(editor, updateStyleToSelection) },
  { id: "format.lists", label: "features.format.lists", icon: "numbers", run: ({ open }) => open("lists") },
];
