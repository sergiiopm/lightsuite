/**
 * Every action of the app, in one place. The bar, the menus, the shortcuts and
 * the command palette all read from here, so none of them can drift apart.
 */
import type { Editor } from "@tiptap/core";
import type { IconName } from "@/ui/icons";

export interface CommandContext {
  editor: Editor;
  /** Opens a dialog or panel registered in `panels.ts`. */
  open(panel: string, props?: unknown): void;
}

export interface AppCommand {
  id: string;
  /** Key in the i18n catalog. */
  label: string;
  icon?: IconName;
  /** e.g. "Mod+Shift+K". Shown localized. */
  shortcut?: string;
  /** Other keys that do the same and are not shown. */
  alias?: string;
  /** Extra i18n key with search words for the palette. */
  keywords?: string;
  /** Left out of the palette, e.g. for commands that need a value. */
  hidden?: boolean;
  run(context: CommandContext): void;
  enabled?(context: CommandContext): boolean;
  /** `undefined` when the command is not a toggle. */
  active?(context: CommandContext): boolean | "mixed" | undefined;
}

const commands = new Map<string, AppCommand>();

export function registerCommands(list: readonly AppCommand[]): void {
  for (const command of list) {
    if (import.meta.env.DEV && commands.has(command.id) && commands.get(command.id) !== command) {
      console.warn(`Command registered twice: ${command.id}`);
    }
    commands.set(command.id, command);
  }
}

export const getCommand = (id: string): AppCommand | undefined => commands.get(id);
export const allCommands = (): AppCommand[] => [...commands.values()];

/** Runs a command unless it is unknown or disabled. Returns whether it ran. */
export function runCommand(id: string, context: CommandContext): boolean {
  const command = commands.get(id);
  if (!command || command.enabled?.(context) === false) return false;
  command.run(context);
  return true;
}
