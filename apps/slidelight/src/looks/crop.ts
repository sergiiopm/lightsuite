/** The framing of a picture, in the measures of its place: the place is 1 wide and 1 high. */
import type { Crop } from "~/app/model";

export interface Framing { x: number; y: number; w: number; h: number }

/** Air around a picture that is shown whole, as the engine leaves it. */
const AIR = 0.07;

export const framingOf = ([l, top, r, b]: Crop): Framing => {
  const w = 1 / Math.max(0.001, 1 - l - r);
  const h = 1 / Math.max(0.001, 1 - top - b);
  return { x: -l * w, y: -top * h, w, h };
};
export const cropOf = ({ x, y, w, h }: Framing): Crop => [-x / w, -y / h, (x + w - 1) / w, (y + h - 1) / h];

/** `picture` and `place`: width over height of each one. */
export function fitted(picture: number, place: number, whole: boolean): Framing {
  const wide = picture > place;
  const air = whole ? 1 - 2 * AIR : 1;
  const [w, h] = wide === whole ? [air, (air * place) / picture] : [picture / place, 1];
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
/** Without a hole on a side that the picture could cover. */
const kept = (at: number, size: number) => (size >= 1 ? Math.min(0, Math.max(1 - size, at)) : Math.min(1 - size, Math.max(0, at)));
export const moved = ({ x, y, w, h }: Framing, dx: number, dy: number): Framing => ({ x: kept(x + dx, w), y: kept(y + dy, h), w, h });
/** Around the middle of what is seen. */
export function zoomed({ x, y, w, h }: Framing, times: number): Framing {
  return moved({ x: 0.5 - (0.5 - x) * times, y: 0.5 - (0.5 - y) * times, w: w * times, h: h * times }, 0, 0);
}
