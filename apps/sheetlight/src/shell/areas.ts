import { openFilterMenu } from "@/hooks/actions/data-actions";
import type { AppController } from "@/hooks/app-controller";
import { filterAt, hasButton } from "@/lib/filters";

/** F6 goes round the areas of the window, as in Excel, and Escape goes back to the cells. */
const AREAS = [".bar", ".formula", ".find", ".status", ".title"];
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

function openFilterOfCell(controller: AppController): void {
  const cell = controller.selection?.active;
  const filter = cell && filterAt(controller.sheetInfo.get(), cell.row, cell.col);
  const anchor = cell && controller.session?.grid?.getCellRect(cell);
  if (!anchor || !filter || !hasButton(filter, cell.col)) return;
  openFilterMenu(controller, cell.row, cell.col, { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height });
}

/** Returns whether the key was for moving between areas. */
export function areaKey(controller: AppController, event: KeyboardEvent): boolean {
  if (event.defaultPrevented || controller.modalOpen) return false;
  // As in Excel, on the header of a column with a filter. Elsewhere the browser would scroll the sheet.
  if (event.key === "ArrowDown" && event.altKey && !event.ctrlKey && (event.target as Element | null)?.closest?.("[data-grid-host]") && !controller.session?.editor?.isEditing()) {
    openFilterOfCell(controller);
    return true;
  }
  if (event.key === "F6" && !event.ctrlKey && !event.altKey) {
    if (!controller.settleEdit("view.areas")) return true;
    moveArea(controller, event.shiftKey ? -1 : 1);
    return true;
  }
  const target = event.target as Element | null;
  if (event.key !== "Escape" || !target?.closest?.(".title,.status,.banner") || target.closest("[popover]")) return false;
  controller.focusGrid(true);
  return true;
}
