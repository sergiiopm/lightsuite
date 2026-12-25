/** The part of the bar about tables, as in Doclight. */
import { useState, type KeyboardEvent } from "react";
import { t } from "@/app/i18n";
import type { ToolGroup } from "@/shell/Toolbar";
import { IconButton, Menu, fromKeyboard } from "@/ui";
import { activeDeck } from "~/app/session";
import { Glyph } from "~/shell/Glyph";
import { CommandItem, Tool } from "~/shell/Tool";

const COLS = 10;
const ROWS = 8;
type Size = { rows: number; cols: number };

function sizeAt({ clientX, clientY, currentTarget }: { clientX: number; clientY: number; currentTarget: Element }): Size {
  const box = currentTarget.getBoundingClientRect();
  return {
    cols: Math.max(1, Math.min(COLS, Math.ceil(((clientX - box.left) / box.width) * COLS))),
    rows: Math.max(1, Math.min(ROWS, Math.ceil(((clientY - box.top) / box.height) * ROWS))),
  };
}
/** A copy of the one of Doclight, which writes in its own editor. */
function TableSize({ onPick }: { onPick(rows: number, cols: number): void }) {
  const [{ rows, cols }, setSize] = useState({ rows: 3, cols: 3 });
  const [keyboard] = useState(fromKeyboard);
  const onKeyDown = (event: KeyboardEvent) => {
    const move = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    setSize({ rows: Math.max(1, Math.min(ROWS, rows + move[0])), cols: Math.max(1, Math.min(COLS, cols + move[1])) });
  };
  return (
    <div className="table-size">
      <button
        type="button" className="table-size-grid" aria-label={t("shell.tableSize", { rows, cols })} onKeyDown={onKeyDown}
        ref={(element) => { if (keyboard) element?.focus(); }}
        onPointerMove={(event) => setSize(sizeAt(event))}
        // A quick click can come before the last move is drawn. From the keyboard there is no point.
        onClick={(event) => {
          const size = event.detail ? sizeAt(event) : { rows, cols };
          onPick(size.rows, size.cols);
        }}
      >
        {Array.from({ length: ROWS * COLS }, (_, index) => (
          <i key={index} data-on={(Math.floor(index / COLS) < rows && index % COLS < cols) || undefined} />
        ))}
      </button>
      <p aria-live="polite">{t("shell.tableSize", { rows, cols })}</p>
    </div>
  );
}
export function TableMenu() {
  const label = t("shell.table");
  return (
    <Menu label={label} trigger={(props) => <IconButton label={label} caret {...props}><Glyph name="table" /></IconButton>}>
      {(close) => <TableSize onPick={(rows, cols) => { close(); void activeDeck()?.canvas?.insertTable(rows, cols); }} />}
    </Menu>
  );
}
export const tableTools = (): ToolGroup[] => [
  { id: "rows", priority: 8, gap: true, content: <><Tool id="table.rowAbove" /><Tool id="table.rowBelow" /><Tool id="table.columnLeft" /><Tool id="table.columnRight" /></> },
  { id: "cells", priority: 7, content: (
    <Menu label={t("shell.deleteCells")} trigger={(props) => <IconButton icon="delCells" label={t("shell.deleteCells")} caret {...props} />}>
      <CommandItem id="table.deleteRow" /><CommandItem id="table.deleteColumn" /><CommandItem id="table.delete" />
    </Menu>
  ) },
];
