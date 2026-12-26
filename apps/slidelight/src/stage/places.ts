/** The arithmetic of the canvas: boxes, what they snap to and how they line up. No page here. */
import type { End, Picked, ShapeInfo, Shift } from "~/app/model";

/** Numbers of files for each pixel of the slide. */
export const EMU = 9525;
/** An upright box turned around its centre. */
export interface Box { x: number; y: number; w: number; h: number; rot: number }
/** Left, top, right, bottom. */
export type Bounds = [number, number, number, number];
/** -1, 0 or 1 across and down: `[1, 1]` is the bottom right corner. */
export type Handle = readonly [number, number];
export type Point = readonly [number, number];

const rad = (degrees: number) => (degrees * Math.PI) / 180;
export const turn = ([x, y]: Point, degrees: number): Point => {
  const [sin, cos] = [Math.sin(rad(degrees)), Math.cos(rad(degrees))];
  return [x * cos - y * sin, x * sin + y * cos];
};
export const centre = (box: Box): Point => [box.x + box.w / 2, box.y + box.h / 2];

export function boundsOf(box: Box): Bounds {
  const [sin, cos] = [Math.abs(Math.sin(rad(box.rot))), Math.abs(Math.cos(rad(box.rot)))];
  const [cx, cy] = centre(box);
  const [w, h] = [(box.w * cos + box.h * sin) / 2, (box.w * sin + box.h * cos) / 2];
  return [cx - w, cy - h, cx + w, cy + h];
}
export const together = (all: readonly Bounds[]): Bounds =>
  all.reduce(([l, t, r, b], [l2, t2, r2, b2]) => [Math.min(l, l2), Math.min(t, t2), Math.max(r, r2), Math.max(b, b2)]);

const LEAST = 8 * EMU;
/**
 * A box pulled by a handle. The opposite side stays, or the centre with `fromCentre`; `keep` is for its proportions.
 * The distance is of the slide, and goes along the sides of the box.
 */
export function resized(box: Box, handle: Handle, by: Point, keep = false, fromCentre = false): Box {
  const [hx, hy] = handle;
  const [dx, dy] = turn(by, -box.rot);
  const reach = fromCentre ? 2 : 1;
  const least = (size: number) => Math.min(size, LEAST);
  let w = hx ? Math.max(least(box.w), box.w + dx * hx * reach) : box.w;
  let h = hy ? Math.max(least(box.h), box.h + dy * hy * reach) : box.h;
  if (keep && box.w && box.h) {
    const scale = !hy ? w / box.w : !hx ? h / box.h : Math.max(w / box.w, h / box.h);
    [w, h] = [box.w * scale, box.h * scale];
  }
  const [cx, cy] = centre(box);
  const [mx, my] = fromCentre ? [0, 0] : turn([((w - box.w) / 2) * hx, ((h - box.h) / 2) * hy], box.rot);
  return { x: cx + mx - w / 2, y: cy + my - h / 2, w, h, rot: box.rot };
}
/** A box inside of another one that changes size. One that lies on its side stretches the other way. */
export function within(box: Box, from: Bounds, to: Bounds): Box {
  const [sx, sy] = [0, 1].map((i) => (from[i + 2] - from[i] ? (to[i + 2] - to[i]) / (from[i + 2] - from[i]) : 1));
  const [cx, cy] = centre(box);
  const [x, y] = [to[0] + (cx - from[0]) * sx, to[1] + (cy - from[1]) * sy];
  const side = box.rot % 180 >= 45 && box.rot % 180 < 135;
  const [w, h] = [box.w * (side ? sy : sx), box.h * (side ? sx : sy)];
  return { x: x - w / 2, y: y - h / 2, w, h, rot: box.rot };
}

export interface Guide { at: number; from: number; to: number; across: boolean }
export interface Snapped { by: Point; guides: Guide[] }
/** Brings what moves to the edges and centres of the rest. `sides` says which of its own lines count: 0 start, 1 middle, 2 end. */
export function snap(moving: Bounds, others: readonly Bounds[], reach: number, sides: readonly [readonly number[], readonly number[]] = [[0, 1, 2], [0, 1, 2]]): Snapped {
  const by: [number, number] = [0, 0];
  const guides: Guide[] = [];
  const lines = (bounds: Bounds, axis: number) => [bounds[axis], (bounds[axis] + bounds[axis + 2]) / 2, bounds[axis + 2]];
  for (const axis of [0, 1]) {
    const own = lines(moving, axis);
    let best = reach;
    for (const side of sides[axis]) for (const other of others) for (const line of lines(other, axis)) {
      const far = line - own[side];
      if (Math.abs(far) < Math.abs(best) || (Math.abs(far) === Math.abs(best) && far >= 0)) best = far;
    }
    if (Math.abs(best) < reach) by[axis] = best;
  }
  const now: Bounds = [moving[0] + by[0], moving[1] + by[1], moving[2] + by[0], moving[3] + by[1]];
  // One guide for each place where something meets, as long as what meets there.
  for (const axis of [0, 1]) for (const side of sides[axis]) {
    const at = lines(now, axis)[side];
    const met = others.filter((other) => lines(other, axis).some((line) => Math.abs(line - at) < 1));
    if (!met.length || guides.some((guide) => guide.across === (axis === 1) && Math.abs(guide.at - at) < 1)) continue;
    const all = together([now, ...met]);
    guides.push({ at, from: all[1 - axis], to: all[3 - axis], across: axis === 1 });
  }
  return { by, guides };
}

export type Alignment = "left" | "centre" | "right" | "top" | "middle" | "bottom";
const key = ({ id, nth }: Picked) => ({ id, nth });
/** What each shape has to move to line up: with the slide when it is alone, and with the others when not. */
export function aligned(shapes: readonly (Box & Picked)[], how: Alignment, slide: Bounds): Shift[] {
  const all = shapes.map(boundsOf);
  const to = shapes.length > 1 ? together(all) : slide;
  const axis = how === "left" || how === "centre" || how === "right" ? 0 : 1;
  const side = how === "left" || how === "top" ? 0 : how === "right" || how === "bottom" ? 1 : 0.5;
  return shapes.map((shape, index) => {
    const own = all[index];
    const by = Math.round(to[axis] + (to[axis + 2] - to[axis]) * side - (own[axis] + (own[axis + 2] - own[axis]) * side));
    return { ...key(shape), dx: axis ? 0 : by, dy: axis ? by : 0 };
  }).filter(({ dx, dy }) => dx || dy);
}
/** The same gap between all, from the first to the last. */
export function distributed(shapes: readonly (Box & Picked)[], axis: 0 | 1): Shift[] {
  const all = shapes.map((shape) => ({ shape, bounds: boundsOf(shape) })).sort((a, b) => a.bounds[axis] + a.bounds[axis + 2] - b.bounds[axis] - b.bounds[axis + 2]);
  if (all.length < 3) return [];
  const sizes = all.reduce((sum, { bounds }) => sum + bounds[axis + 2] - bounds[axis], 0);
  const whole = together(all.map(({ bounds }) => bounds));
  const gap = (whole[axis + 2] - whole[axis] - sizes) / (all.length - 1);
  let at = whole[axis];
  return all.map(({ shape, bounds }) => {
    const by = Math.round(at - bounds[axis]);
    at += bounds[axis + 2] - bounds[axis] + gap;
    return { ...key(shape), dx: axis ? 0 : by, dy: axis ? by : 0 };
  }).filter(({ dx, dy }) => dx || dy);
}

export function shiftTo(shape: Box & Picked, to: Box): Shift {
  const rounded = { dx: Math.round(to.x - shape.x), dy: Math.round(to.y - shape.y), dw: Math.round(to.w - shape.w), dh: Math.round(to.h - shape.h) };
  return { ...key(shape), ...rounded, turn: to.rot - shape.rot };
}
export const isStill = ({ dx, dy, dw, dh, turn: turned }: Shift): boolean => !dx && !dy && !dw && !dh && !turned;

/** Where a line starts and ends. */
export function endsOf(line: ShapeInfo): [End, End] {
  const [cx, cy] = centre(line);
  const half: Point = [((line.flipH ? 1 : -1) * line.w) / 2, ((line.flipV ? 1 : -1) * line.h) / 2];
  const [x, y] = turn(half, line.rot);
  return [{ x: cx + x, y: cy + y, to: line.joins[0] }, { x: cx - x, y: cy - y, to: line.joins[1] }];
}
/** The place of an outline that is nearest to a point, if it is close. */
export function nearest(shapes: readonly ShapeInfo[], [x, y]: Point, reach: number): End | null {
  let best: End | null = null;
  let least = reach;
  for (const shape of shapes) shape.sites.forEach(([sx, sy], site) => {
    const far = Math.hypot(sx - x, sy - y);
    if (far < least) {
      least = far;
      best = { x: sx, y: sy, to: { id: shape.id, nth: shape.nth, site } };
    }
  });
  return best;
}
/** Degrees of a turn by hand. It stops at the straight ones, or at every 15 with `steps`. */
export function turnedTo(angle: number, steps: boolean): number {
  const round = steps ? Math.round(angle / 15) * 15 : Math.abs(angle - Math.round(angle / 90) * 90) < 3 ? Math.round(angle / 90) * 90 : Math.round(angle);
  return ((round % 360) + 360) % 360;
}
/** The shape and all it holds. */
export function familyOf(shapes: readonly ShapeInfo[], shape: ShapeInfo): ShapeInfo[] {
  const at = shapes.indexOf(shape);
  let end = at + 1;
  while (end < shapes.length && shapes[end].depth > shape.depth) end++;
  return shapes.slice(at, end);
}
