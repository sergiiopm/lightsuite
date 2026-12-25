import type { ReactNode } from "react";
import { getCommand } from "@/app/commands";
import { translate, useLanguage } from "@/app/i18n";
import { useActive } from "@/app/session";
import { formatShortcut } from "@/app/shortcuts";
import { IconButton, MenuItem } from "@/ui";
import type { IconName } from "@/ui/icons";
import { execute, stateOf, type CommandState } from "./context";

const NONE: CommandState = { known: false, enabled: false, active: undefined };
/** State of a command, read again after each change of the document. */
export const useCommand = (id: string): CommandState => useActive(() => stateOf(id), { ...NONE, known: Boolean(getCommand(id)) });
export const labelOf = (id: string): string => translate(getCommand(id)?.label ?? id);
export const shortcutOf = (id: string): string | undefined => {
  const shortcut = getCommand(id)?.shortcut;
  return shortcut && formatShortcut(shortcut);
};

export interface ToolProps { id: string; icon?: IconName; text?: string; label?: string; children?: ReactNode; className?: string }
/** Button of a command. It is not there when nobody has registered the command. */
export function Tool({ id, icon, text, label, children, className }: ToolProps) {
  useLanguage();
  const { known, enabled, active } = useCommand(id);
  if (!known) return null;
  return (
    <IconButton
      icon={children ? undefined : icon ?? getCommand(id)?.icon} label={label ?? labelOf(id)} shortcut={shortcutOf(id)} text={text}
      pressed={active} disabled={!enabled} className={className} onClick={() => execute(id)}
    >
      {children}
    </IconButton>
  );
}

/** Menu item of a command. Read when the menu opens, because a menu does not outlive a change. */
export function CommandItem({ id, icon = false, children }: { id: string; icon?: boolean | IconName; children?: ReactNode }) {
  const { known, enabled, active } = stateOf(id);
  if (!known) return null;
  return (
    <MenuItem
      icon={icon === true ? getCommand(id)?.icon : icon || undefined} shortcut={shortcutOf(id)} disabled={!enabled}
      checked={active === undefined ? undefined : active === true} onSelect={() => execute(id)}
    >
      {children ?? labelOf(id)}
    </MenuItem>
  );
}
