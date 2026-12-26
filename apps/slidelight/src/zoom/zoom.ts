/** How big the slide is seen. `null`: as big as it fits, which is how every window starts. */
import { createStore } from "@/app/store";

export interface Zoom {
  /** Pixels of the window for each one of the slide. */
  level: number | null;
  /** What stays in its place: a point of the slide, from 0 to 1, and where it goes in the window. */
  hold: { x: number; y: number; left: number; top: number } | null;
}
export const zoom = createStore<Zoom>({ level: null, hold: null });
/** The size it is seen at, also when it only fits. */
export const seen = createStore(1);

export const STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const clamp = (level: number): number => Math.min(STEPS.at(-1)!, Math.max(STEPS[0], level));
export const next = (from: number, direction: 1 | -1): number | undefined =>
  direction > 0 ? STEPS.find((step) => step > from + 0.005) : STEPS.findLast((step) => step < from - 0.005);

/** What was asked for, which may still have to be drawn. */
export const now = (): number => zoom.get().level ?? seen.get();
const part = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();

/** Without a pointer, what is chosen goes to the middle, and if nothing is, the middle stays. */
function middle(): Zoom["hold"] {
  const [view, slide] = [part(".show-view"), part(".live .slide")];
  if (!view || !slide) return null;
  const [left, top] = [view.x + view.width / 2, view.y + view.height / 2];
  const own = part(".live[data-chosen] .over .frame");
  const [x, y] = own ? [own.x + own.width / 2, own.y + own.height / 2] : [left, top];
  return { x: (x - slide.x) / slide.width, y: (y - slide.y) / slide.height, left, top };
}
export function step(direction: 1 | -1): void {
  const level = next(now(), direction);
  if (level) zoom.set({ level, hold: middle() });
}
export const fit = (): void => zoom.set({ level: null, hold: null });

/** With Ctrl, the wheel or two fingers: what is under the pointer stays under it. */
export function turnWheel({ ctrlKey, buttons, deltaY, deltaMode, clientX: left, clientY: top }: WheelEvent): void {
  const slide = part(".live .slide");
  if (!ctrlKey || buttons || !deltaY || !slide) return;
  const by = Math.max(-120, Math.min(120, deltaMode ? deltaY * 33 : deltaY));
  const level = clamp(now() * Math.exp(-by * 0.0015));
  zoom.set({ level, hold: { x: (left - slide.x) / slide.width, y: (top - slide.y) / slide.height, left, top } });
}
