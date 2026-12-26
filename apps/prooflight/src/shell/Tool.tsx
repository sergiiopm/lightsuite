import type { ReactNode } from "react";
import { t, useLanguage } from "@/app/i18n";
import { formatShortcut } from "@/app/shortcuts";
import { IconButton, MenuItem } from "@/ui";
import { activePaper, usePaper } from "~/app/session";
import { execute, getCommand, isEnabled } from "./commands";
import { Glyph } from "./Glyph";
import type { GlyphName } from "./icons";

export const shortcutOf = (id: string): string | undefined => {
  const shortcut = getCommand(id)?.shortcut;
  return shortcut && formatShortcut(shortcut);
};

/** Button of a command, with its state read again after each change of the paper. `keep`: its word is the last one to go when there is little room. */
export function Tool({ id, text, label, icon, children, className = "", keep }: {
  id: string; text?: ReactNode; label?: string; icon?: GlyphName; children?: ReactNode; className?: string; keep?: boolean;
}) {
  useLanguage();
  const command = getCommand(id)!;
  const [enabled, active] = usePaper((paper) => [isEnabled(command, paper), command.active?.(paper) ?? null], [command.free === true, null]);
  const drawn = icon ?? command.icon;
  return (
    <IconButton label={label ?? t(command.label)} shortcut={shortcutOf(id)} text={text} pressed={active ?? undefined} disabled={!enabled} className={`${className}${keep ? " keep" : ""}`}
      data-command={id} onClick={() => execute(id)}>
      {children ?? (drawn && <Glyph name={drawn} />)}
    </IconButton>
  );
}

/** Menu item of a command. Read when the menu opens, because a menu does not outlive a change. */
export function CommandItem({ id, choice, children }: { id: string; choice?: boolean; children?: ReactNode }) {
  const command = getCommand(id)!;
  const paper = activePaper();
  return <MenuItem data-command={id} checked={choice ? (paper && command.active?.(paper)) ?? false : undefined} shortcut={shortcutOf(id)} disabled={!isEnabled(command, paper)} onSelect={() => execute(id)}>{children ?? t(command.label)}</MenuItem>;
}
