import { useLayoutEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import type { GridHandle } from "@/grid";
import { enterRuleEntry } from "@/hooks/actions/data-actions";
import { useStore } from "@/hooks/store";
import { MenuItem, Popover } from "@/ui";
import { useController } from "./context";

const NOTE_WIDTH = 240;

/**
 * What the data validation of the active cell shows: the arrow of its list, the list, and the
 * message for whoever is going to write there. Nothing of it is animated: it comes and goes with every step of the arrows.
 */
export function CellRuleView({ grid, editing }: { grid: GridHandle | null; editing: boolean }) {
  const controller = useController();
  const found = useStore(controller.cellRule);
  const open = useStore(controller.ruleList);
  const value = useStore(controller.activeCell);
  const [box, setBox] = useState<{ cell: DOMRect; host: DOMRect } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The press on the arrow already closed the list: its click must not open it again. */
  const wasOpen = useRef(false);
  const rule = found?.rule ?? null;

  useLayoutEffect(() => {
    if (!found || !grid) return setBox(null);
    const place = () => {
      const cell = grid.getCellRect(found.cell);
      const host = root.current?.getBoundingClientRect();
      setBox(cell && host ? { cell, host } : null);
    };
    place();
    return grid.subscribeViewport(place);
  }, [found, grid]);

  const close = () => {
    controller.ruleList.set(false);
    controller.focusGrid(true);
  };
  const { cell, host } = box ?? {};
  const right = cell && host ? cell.right - host.left : 0;
  const size = cell ? Math.min(18, Math.max(12, cell.height)) : 0;
  const shown = value?.display ?? "";
  // The message goes under the cell, and over it when there is no room.
  const under = cell && host ? host.bottom - cell.bottom > 110 : true;
  return (
    <div ref={root} className="cell-rule">
      {rule?.arrow && cell && host && (
        <button type="button" tabIndex={-1} className="rule-arrow" aria-label={t("shell.openList")} aria-expanded={open}
          // Outside the cell, as in Excel, unless the sheet ends there.
          style={{ left: Math.min(right, host.width - size), top: cell.bottom - host.top - size, width: size, height: size }}
          onPointerDown={() => { wasOpen.current = open; }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => controller.ruleList.set(!wasOpen.current)}>
          <svg viewBox="0 0 8 5" aria-hidden="true"><path d="M0 0h8L4 5z" /></svg>
        </button>
      )}
      {rule?.prompt && cell && host && !open && !editing && (
        <div className="rule-note" role="note" style={{
          left: Math.max(4, Math.min(cell.left - host.left + 12, host.width - NOTE_WIDTH - 4)),
          ...(under ? { top: cell.bottom - host.top + 6 } : { bottom: host.bottom - cell.top + 6 }),
        }}>
          {rule.prompt.title && <strong>{rule.prompt.title}</strong>}
          {rule.prompt.text && <p>{rule.prompt.text}</p>}
        </div>
      )}
      {cell && (
        <Popover open={open} onClose={close} anchor={{ x: cell.left, y: cell.bottom + 3 }} role="listbox" autoFocus label={t("shell.listOfCell")}
          className="rule-list" style={{ minWidth: Math.max(120, cell.width) }}>
          <div className="menu-scroll">
            {rule?.entries.map((entry, at) => (
              <MenuItem key={at} checked={entry.shown === shown} onSelect={() => void enterRuleEntry(controller, entry)}>{entry.shown}</MenuItem>
            ))}
          </div>
          {rule?.entries.length === 0 && <p className="menu-empty">{t("shell.emptyList")}</p>}
        </Popover>
      )}
    </div>
  );
}
