import type { AppCommand, CommandContext } from "@/app/commands";
import { getLayout } from "@/layout";

/** Not inside a header or a note, which are editors of their own. */
const inDocument = ({ editor }: CommandContext) => Boolean(getLayout(editor.view));
export const pageCommands: AppCommand[] = [
  { id: "page.setup", label: "features.page.setup", enabled: inDocument, run: ({ open }) => open("page") },
  { id: "page.columns", label: "features.page.columns", enabled: inDocument, run: ({ open }) => open("page", { tab: "columns" }) },
  { id: "page.section", label: "features.page.section", enabled: inDocument, run: ({ open }) => open("page", { tab: "section" }) },
];
