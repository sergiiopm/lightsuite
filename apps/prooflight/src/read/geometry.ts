/**
 * The only place that goes between the points of a page, with their origin at the bottom left and before any turn, and
 * what is seen, with the origin at the top left and already turned.
 */
import type { Facts, Rect, Sheet } from "~/app/model";

export interface Box { x: number; y: number; w: number; h: number }
/** `turn`: all of it, that of the page and the one given here. */
export interface Frame { area: Rect; turn: number }

export const frameOf = ({ area, turn }: Pick<Facts, "area" | "turn">, sheet: Pick<Sheet, "turn">): Frame => ({ area, turn: (((turn + sheet.turn) % 360) + 360) % 360 });

/** From a point of the page to where it is seen, in points. */
export function toView([x, y]: readonly [number, number], { area: [l, b, r, t], turn }: Frame): [number, number] {
  const [across, down, w, h] = [x - l, t - y, r - l, t - b];
  return turn === 90 ? [h - down, across] : turn === 180 ? [w - across, h - down] : turn === 270 ? [down, w - across] : [across, down];
}
export function fromView([u, v]: readonly [number, number], { area: [l, b, r, t], turn }: Frame): [number, number] {
  const [w, h] = [r - l, t - b];
  const [across, down] = turn === 90 ? [v, h - u] : turn === 180 ? [w - u, h - v] : turn === 270 ? [w - v, u] : [u, v];
  return [l + across, t - down];
}
export function boxToView([l, b, r, t]: Readonly<Rect>, frame: Frame): Box {
  const [[x1, y1], [x2, y2]] = [toView([l, t], frame), toView([r, b], frame)];
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}
export function boxFromView({ x, y, w, h }: Box, frame: Frame): Rect {
  const [[x1, y1], [x2, y2]] = [fromView([x, y], frame), fromView([x + w, y + h], frame)];
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}
