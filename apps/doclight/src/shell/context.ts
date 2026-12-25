/** How the commands reach the document and the panels. */
import type { CommandContext } from "@/app/commands";
import { getCommand, runCommand } from "@/app/commands";
import { openPanel } from "@/app/panel-state";
import { activeDocument, activeEditor } from "@/app/session";

/** On the header or note that is open, or on the text of the document. */
export function commandContext(): CommandContext | null {
  const editor = activeEditor();
  return editor ? { editor: editor as never, open: (name, props) => openPanel(name, props) } : null;
}

const OVER_THE_DOCUMENT = /^(find|review|comment|page|file|tools|format\.styles)\b/;
/** A header has its own editor, but searching or the page setup are about the whole document. */
function contextFor(id: string): CommandContext | null {
  const context = commandContext();
  const main = activeDocument()?.editor;
  return context && main && OVER_THE_DOCUMENT.test(id) ? { editor: main as never, open: (name, props) => openPanel(name, props, true) } : context;
}

export function execute(id: string): boolean {
  const context = contextFor(id);
  return context !== null && runCommand(id, context);
}

export interface CommandState { known: boolean; enabled: boolean; active: boolean | "mixed" | undefined }
export function stateOf(id: string): CommandState {
  const command = getCommand(id);
  const context = contextFor(id);
  if (!command || !context) return { known: Boolean(command), enabled: false, active: undefined };
  return { known: true, enabled: command.enabled?.(context) ?? true, active: command.active?.(context) };
}
