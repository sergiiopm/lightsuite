import { openFilterMenu } from "@/hooks/actions/data-actions";
import type { AppController } from "@/hooks/app-controller";
import { isTypingKey } from "@/grid/input/keyboard";
import { filterAt, hasButton } from "@/lib/filters";

/** F6 goes round the areas of the window, as in Excel, and Escape goes back to the cells. */
const AREAS = [".bar", ".formula", ".ui-side", ".find", ".status", ".title"];
const STOPS = "button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex]";

const stopOf = (area: string): HTMLElement | undefined => {
  const element = document.querySelector<HTMLElement>(area);
  const isStop = (item: HTMLElement) => item.tabIndex >= 0 && !item.closest("[popover]") && item.checkVisibility({ visibilityProperty: true });
  // In a list of tabs it is the chosen one.
  return element?.querySelector<HTMLElement>("[role=tab][aria-selected=true]") ?? [...(element?.querySelectorAll<HTMLElement>(STOPS) ?? [])].find(isStop);
};

export function moveArea(controller: AppController, direction: 1 | -1): void {
  const here = AREAS.findIndex((area) => document.activeElement?.closest(area));
  for (let at = here < 0 ? (direction > 0 ? 0 : AREAS.length - 1) : here + direction; at >= 0 && at < AREAS.length; at += direction) {
    const stop = stopOf(AREAS[at]);
    if (stop) return stop.focus();
  }
  controller.focusGrid(true);
}

/** The filter of a column or, in any other cell, the list of its data validation. */
function openListOfCell(controller: AppController): void {
  const cell = controller.selection?.active;
  const filter = cell && filterAt(controller.sheetInfo.get(), cell.row, cell.col);
  const anchor = cell && controller.session?.grid?.getCellRect(cell);
  if (!anchor) return;
  if (!filter || !hasButton(filter, cell.col)) {
    // With the arrow hidden too, as in Excel.
    if (controller.cellRule.get()?.rule?.kind === "list") controller.ruleList.set(true);
    return;
  }
  openFilterMenu(controller, cell.row, cell.col, { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height });
}

/**
 * What is typed goes to the cells, as in Excel, whatever was used last: a tool, a tab or something
 * that is gone and left the focus nowhere. Fields, menus and dialogs keep their keys.
 */
function keyForCells(controller: AppController, event: KeyboardEvent): boolean {
  const { target, key } = event;
  const grid = controller.session?.grid;
  if (!grid || !(target instanceof HTMLElement) || /^F\d/.test(key)) return false;
  if ((event.ctrlKey || event.altKey || event.metaKey) && !isTypingKey(event)) return false;
  const nowhere = target === document.body;
  if (!nowhere && !target.matches(".bar *,.formula *,.status *,.title *,.banner *,.notices *")) return false;
  if (target.closest("input,textarea,select,[popover],dialog")) return false;
  // A tool keeps the ones that press it and that move inside its bar.
  if (!nowhere && (key.length !== 1 || key === " ")) return false;
  grid.focus();
  const host = document.activeElement;
  if (!host || host === target || ["Shift", "Dead", "Process", "Unidentified"].includes(key)) return false;
  const { code, shiftKey, ctrlKey, altKey, repeat, location } = event;
  host.dispatchEvent(new KeyboardEvent("keydown", { key, code, shiftKey, ctrlKey, altKey, repeat, location, bubbles: true, cancelable: true }));
  return true;
}

/** Returns whether the key was for moving between areas. */
export function areaKey(controller: AppController, event: KeyboardEvent): boolean {
  if (event.defaultPrevented || controller.modalOpen) return false;
  // As in Excel, on the header of a column with a filter. Elsewhere the browser would scroll the sheet.
  if (event.key === "ArrowDown" && event.altKey && !event.ctrlKey && (event.target as Element | null)?.closest?.("[data-grid-host]") && !controller.session?.editor?.isEditing()) {
    controller.whenCellKnown(() => openListOfCell(controller));
    return true;
  }
  if (event.key === "F6" && !event.ctrlKey && !event.altKey) {
    if (!controller.settleEdit("view.areas")) return true;
    moveArea(controller, event.shiftKey ? -1 : 1);
    return true;
  }
  const target = event.target as Element | null;
  if (keyForCells(controller, event)) return true;
  if (event.key !== "Escape" || !target?.closest?.(".title,.status,.banner") || target.closest("[popover]")) return false;
  controller.focusGrid(true);
  return true;
}
