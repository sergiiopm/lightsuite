import type { EngineOp } from "@/engine/contract";
import { fitsWithoutDecimals } from "@/grid/render/general";
import type { SessionManager } from "@/hooks/session-manager";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { classifyNumFmt } from "@/lib/locale";

/**
 * Widens the column of a number, a date or an amount that was typed and does not fit, as Excel does: only when nobody chose
 * the width of the column, never for texts and never in merged cells. It is undone with what was typed.
 */
export async function fitTyped(manager: SessionManager, session: WorkbookSession, ops: ReadonlyArray<EngineOp>): Promise<void> {
  for (const op of ops) {
    if (op.type !== "setCells") continue;
    const first = new Map(op.cells.filter(({ input }) => input !== "").map((cell) => [cell.col, cell] as const).reverse());
    for (const { row, col } of first.values()) {
      const { value, display, format, merge } = await session.engine.getCell(session.doc, op.sheet, { row, col });
      if (value.type !== "number" || merge || session.grid === null || session.activeSheet !== op.sheet) continue;
      const room = session.grid.roomFor(col, display, format.style);
      const key = `${op.sheet}:${col}`;
      if (room.needed <= room.width || !(room.usual || session.fitted.get(key) === room.width)) continue;
      const fits = (form: string) => session.grid !== null && session.grid.roomFor(col, form, format.style).needed <= room.width;
      if (classifyNumFmt(format.numFmt) === "general" && fitsWithoutDecimals(display, fits)) continue;
      session.fitted.set(key, room.needed);
      await manager.applyEdit(session, [{ type: "fitColumn", sheet: op.sheet, col, size: room.needed }]);
    }
  }
}
