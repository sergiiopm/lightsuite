import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from "react";
import { useLanguage } from "@/app/i18n";
import type { AppController } from "@/hooks/app-controller";
import { commandView, type CommandView } from "@/hooks/use-commands";
import type { CommandText } from "@/locales/commands";
import { IconButton, MenuItem } from "@/ui";
import type { IconName } from "@/ui/icons";

const Context = createContext<AppController | null>(null);

export function ControllerProvider({ controller, children }: { controller: AppController; children: ReactNode }) {
  return <Context value={controller}>{children}</Context>;
}

export function useController(): AppController {
  const controller = useContext(Context);
  if (!controller) throw new Error("useController outside of ControllerProvider");
  return controller;
}

/** State of a command. Only a change of that state renders again, not every move of the selection. */
export function useCommand(id: string): CommandView {
  const { registry } = useController();
  useLanguage();
  const read = useCallback(() => {
    const command = registry.get(id);
    return command ? `${command.isEnabled?.() ?? true} ${command.isActive?.() ?? ""}` : "";
  }, [registry, id]);
  useSyncExternalStore(registry.subscribe, read, read);
  return commandView(registry, id);
}

const ICONS: Partial<Record<CommandText, IconName>> = {
  "edit.undo": "undo", "edit.redo": "redo", "edit.formatPainter": "painter",
  "format.fontGrow": "plus", "format.fontShrink": "minus",
  "format.alignLeft": "left", "format.alignCenter": "center", "format.alignRight": "right",
  "format.alignTop": "valignTop", "format.alignMiddle": "valignMiddle", "format.alignBottom": "valignBottom",
  "format.indentIncrease": "indent", "format.indentDecrease": "outdent", "format.wrap": "wrap",
  "format.mergeCenter": "merge", "format.merge": "merge", "format.unmerge": "split",
  "format.conditional": "rules",
  "format.decimals.increase": "decMore", "format.decimals.decrease": "decLess",
  "insert.rows": "rowAbove", "insert.cols": "colLeft", "insert.chart": "chart",
  "data.sortAsc": "sortAsc", "data.sortDesc": "sortDesc", "data.sortCustom": "sort", "data.filter": "filter", "data.clearFilters": "filterOff",
  "view.freezePanes": "freeze", "chart.edit": "pencil", "chart.copyImage": "copy", "chart.delete": "trash", "sheet.new": "sheet",
};

export interface ToolProps { id: CommandText; icon?: IconName; text?: string; label?: string; children?: ReactNode; className?: string }

/** Button of a command. */
export function Tool({ id, icon, text, label, children, className }: ToolProps) {
  const controller = useController();
  const view = useCommand(id);
  const toggles = Boolean(controller.registry.get(id)?.isActive);
  return (
    <IconButton
      icon={children ? undefined : icon ?? ICONS[id]} label={label ?? view.label} shortcut={view.shortcut} text={text} className={className}
      pressed={toggles ? view.active : undefined} disabled={!view.enabled} onClick={() => void controller.runCommand(id, "toolbar")}
    >
      {children}
    </IconButton>
  );
}

/** Menu item of a command. Read when the menu opens, because a menu does not outlive a change. */
export function CommandItem({ id, icon, children, from = "menu" }: { id: CommandText; icon?: boolean | IconName; children?: ReactNode; from?: "menu" | "contextMenu" }) {
  const controller = useController();
  const { enabled, active, label, shortcut } = commandView(controller.registry, id);
  const toggles = Boolean(controller.registry.get(id)?.isActive);
  return (
    <MenuItem icon={icon === true ? ICONS[id] : icon || undefined} shortcut={shortcut} disabled={!enabled} checked={toggles ? active : undefined}
      onSelect={() => void controller.runCommand(id, from)}>
      {children ?? label}
    </MenuItem>
  );
}
