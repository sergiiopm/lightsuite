/**
 * Objects with text around them. A CSS float is no use: the browser has columns and pages
 * one under the other, and the float would push the text of another one. So the page keeps
 * a list of what its objects take, every column goes around it whichever column the object
 * belongs to, and `flow.ts` works out the lines. Pure, like `paginate.ts`.
 */
import { MIN_STRIP, type AnchorAttrs, type Area } from "./anchors";
import type { Box } from "./boxes";
import { outlineSpan, slotsAround, type Beside, type Span } from "./flow";
import { PX_PER_EMU } from "./geometry";

export interface PageObject {
  box: Box;
  /** Offset of the object from the start of its block. 0: the block itself. */
  rel: number;
  /** In the page, pixels. */
  area: Area;
  anchor: AnchorAttrs;
  /** Sides the text may go on. */
  side: "both" | "left" | "right" | "largest";
  /** Tight wrapping: parts of the size of the object. */
  outline: [x: number, y: number][] | null;
}

/** A column, or the part of it that starts here, and what surrounds it. */
export interface Around {
  /** Of the frame, in the page. */
  left: number;
  top: number;
  width: number;
  objects: readonly PageObject[];
  /**
   * How far under the top of its paragraph an object ends, when it has to go in the same column. Null when it goes anywhere.
   * `atTop`: the paragraph starts or goes on at the top of the column.
   */
  reach(box: Box, rel: number, atTop: boolean): number | null;
  /** Objects that cannot be in this page, because they would push away the line that holds them. */
  banned: ReadonlySet<string>;
}

export const objectKey = ({ box, rel }: { box: Box; rel: number }) => `${box.index}|${rel}`;

/** What the objects take of a column, from its left. */
export function besideOf({ left, width, objects }: Pick<Around, "left" | "width" | "objects">): Beside {
  return (top, bottom) => objects.flatMap(({ area, anchor, side, outline }): Span[] => {
    if (anchor.wrap === "none") return [];
    const dist = anchor.dist ?? { t: 0, r: 0, b: 0, l: 0 };
    const [before, after] = [dist.l * PX_PER_EMU, dist.r * PX_PER_EMU];
    const end = area.bottom + dist.b * PX_PER_EMU;
    if (end <= top + 0.01 || area.top - dist.t * PX_PER_EMU >= bottom - 0.01) return [];
    let from = area.left - left - before;
    let to = area.right - left + after;
    if (to <= 0 || from >= width) return [];
    if (anchor.wrap === "topAndBottom") return [{ left: -Infinity, right: Infinity, bottom: end }];
    if (outline) {
      const [wide, high] = [area.right - area.left, area.bottom - area.top];
      const span = outlineSpan(outline.map(([x, y]) => [area.left - left + x * wide, area.top + y * high] as const), top, bottom);
      if (!span) return [];
      from = span.left - before;
      to = span.right + after;
    }
    const only = side === "largest" ? (from > width - to ? "left" : "right") : side;
    return [{ left: only === "right" ? -Infinity : from, right: only === "left" ? Infinity : to, bottom: end }];
  });
}

/** Where something that is not cut into lines can start, from `top` down. */
export function clearTop(beside: Beside, width: number, box: Box, top: number, height: number): number {
  const { left, right } = box.across();
  let y = top;
  for (let tries = 0; tries < 50; tries += 1) {
    const taken = beside(y, y + height);
    if (!taken.length) return y;
    // An empty paragraph only needs a strip where text could go.
    const free = right === MIN_STRIP
      ? slotsAround(width, taken, MIN_STRIP).length > 0
      : taken.every((span) => span.right <= left + 0.5 || span.left >= Math.min(right, width) - 0.5);
    if (free) return y;
    y = Math.min(...taken.map(({ bottom }) => bottom));
  }
  return top;
}
