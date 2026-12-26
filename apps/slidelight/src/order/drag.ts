/** Things of a list taken by hand to another place of it. Nothing floats: what goes is dimmed and a line says where. */

export interface Gap {
  /** Where the line is, in the content of the scroller. */
  y: number;
  left?: number;
  go(): void;
}
export interface Going { gaps: Gap[]; /** Whether it was let go or not. */ end(): void }

const REACH = 4;
const EDGE = 44;

/** Follows the pointer from its press. `start` is asked when it has moved enough not to be a click. */
export function drag(press: PointerEvent, scroller: HTMLElement, start: () => Going | null, click?: () => void): void {
  if (press.button !== 0) return;
  const from = [press.clientX, press.clientY];
  let last = press.clientY;
  let going: Going | null = null;
  let near: Gap | null = null;
  let frame = 0;
  const line = document.createElement("div");
  line.className = "drop";

  const show = () => {
    const y = last - scroller.getBoundingClientRect().top + scroller.scrollTop;
    near = going!.gaps.reduce<Gap | null>((best, gap) => (!best || Math.abs(gap.y - y) < Math.abs(best.y - y) ? gap : best), null);
    line.hidden = !near;
    if (near) line.style.cssText = `top:${near.y}px;left:${near.left ?? 0}px`;
  };
  const roll = () => {
    const { top, bottom } = scroller.getBoundingClientRect();
    const by = last < top + EDGE ? last - top - EDGE : last > bottom - EDGE ? last - bottom + EDGE : 0;
    if (by) {
      scroller.scrollTop += Math.max(-EDGE, Math.min(EDGE, by)) / 3;
      show();
    }
    frame = requestAnimationFrame(roll);
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== press.pointerId) return;
    last = event.clientY;
    if (!going) {
      if (Math.hypot(event.clientX - from[0], last - from[1]) < REACH) return;
      going = start();
      if (!going) return stop();
      scroller.append(line);
      document.documentElement.dataset.sorting = "";
      frame = requestAnimationFrame(roll);
    }
    show();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    line.remove();
    delete document.documentElement.dataset.sorting;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", stop, true);
    window.removeEventListener("blur", stop);
    window.removeEventListener("keydown", key, true);
    going?.end();
    going = null;
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId !== press.pointerId) return;
    const [gap, moved] = [near, going !== null];
    stop();
    if (!moved) return click?.();
    // The click that comes with it is of nobody.
    const quiet = (after: Event) => after.stopPropagation();
    window.addEventListener("click", quiet, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", quiet, true));
    gap?.go();
  };
  const key = (event: KeyboardEvent) => {
    if (!going) return;
    // Nothing is written with something in the hand.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") stop();
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", stop, true);
  window.addEventListener("blur", stop);
  window.addEventListener("keydown", key, true);
}

/** Where an element is in the content of its scroller. */
export const spanIn = (scroller: HTMLElement, element: Element): [number, number] => {
  const { top, bottom } = element.getBoundingClientRect();
  const by = scroller.scrollTop - scroller.getBoundingClientRect().top;
  return [top + by, bottom + by];
};
