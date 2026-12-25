/** F6 goes round the areas of the window, as in Word, and Escape goes back to the text. */
import { activeEditor } from "@/app/session";

/** After the text, and before it again. The bar is first, because it is what one looks for. */
const AREAS = [".bar", ".outline", ".canvas [role=search]", ".ui-side", ".status", ".title"];
const STOPS = "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]";

const stopOf = (area: string): HTMLElement | undefined => {
  const element = document.querySelector<HTMLElement>(area);
  const isStop = (item: HTMLElement) => item.tabIndex >= 0 && !item.closest("[popover]") && item.checkVisibility({ visibilityProperty: true });
  // In a list of tabs it is the chosen one.
  return element?.querySelector<HTMLElement>("[role=tab][aria-selected=true]") ?? [...(element?.querySelectorAll<HTMLElement>(STOPS) ?? [])].find(isStop);
};

export function moveArea(direction: 1 | -1): void {
  const here = AREAS.findIndex((area) => document.activeElement?.closest(area));
  for (let at = here < 0 ? (direction > 0 ? 0 : AREAS.length - 1) : here + direction; at >= 0 && at < AREAS.length; at += direction) {
    const stop = stopOf(AREAS[at]);
    if (stop) return stop.focus();
  }
  activeEditor()?.view.focus();
}

/** The panels and the bar have their own Escape. Returns whether it was for one of the others. */
export function leaveArea(target: Element): boolean {
  if (!target.closest(".outline,.status,.title") || target.closest("[popover]")) return false;
  activeEditor()?.view.focus();
  return true;
}
