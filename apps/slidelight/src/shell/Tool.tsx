import type { ReactNode } from "react";
import { t, useLanguage } from "@/app/i18n";
import { formatShortcut } from "@/app/shortcuts";
import { IconButton, MenuItem, type IconName } from "@/ui";
import { activeDeck, useDeck } from "~/app/session";
import { useStore } from "@/app/store";
import { prefs } from "~/app/prefs";
import { shown } from "~/format/state";
import { execute, getCommand } from "./commands";
import { Glyph } from "./Glyph";
import type { GlyphName } from "./icons";

export const shortcutOf = (id: string): string | undefined => {
  const shortcut = getCommand(id)?.shortcut;
  return shortcut && formatShortcut(shortcut);
};

/** Button of a command, with its state read again after each change of the deck. */
export function Tool({ id, text, label, icon, children, className }: { id: string; text?: string; label?: string; icon?: GlyphName; children?: ReactNode; className?: string }) {
  useLanguage();
  useStore(prefs);
  useStore(shown);
  const command = getCommand(id)!;
  const [enabled, active] = useDeck((deck) => [command.enabled?.(deck) ?? true, command.active?.(deck) ?? null], [false, null]);
  const drawn = icon ?? command.icon;
  return (
    <IconButton label={label ?? t(command.label)} shortcut={shortcutOf(id)} text={text} pressed={active ?? undefined} disabled={!enabled} className={className}
      data-command={id} onClick={() => execute(id)}>
      {children ?? (drawn && <Glyph name={drawn} />)}
    </IconButton>
  );
}

/**
 * Menu item of a command. Read when the menu opens, because a menu does not outlive a change.
 * `choice`: one of several, with the one in use marked. `icon`: with its own.
 */
export function CommandItem({ id, choice, icon, children }: { id: string; choice?: boolean; icon?: boolean; children?: ReactNode }) {
  const command = getCommand(id)!;
  const deck = activeDeck();
  return <MenuItem data-command={id} checked={choice ? (deck && command.active?.(deck)) ?? false : undefined} shortcut={shortcutOf(id)} disabled={!deck || command.enabled?.(deck) === false} onSelect={() => execute(id)} icon={icon ? command.icon as IconName : undefined}>{children ?? t(command.label)}</MenuItem>;
}
