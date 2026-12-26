/** The letters of a page as PDFium gives them, one box each, made into lines that can be pointed at and selected. */
import { letters, type Facts, type Rect } from "~/app/model";
import { boxFromView, toView, type Box, type Frame } from "./geometry";

interface Row extends Box { from: number; to: number }
/** What PDFium writes at the end of a line whose word goes on in the next one. */
const HYPHEN = "\u0002";
const isWord = (letter: string | undefined): boolean => letter !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(letter);

export class Letters {
  readonly chars: string[];
  private readonly rows: Row[] = [];
  private readonly boxes: (Box | null)[];
  /** Turned so that the lines go from left to right, whatever way they are written on the page. */
  private readonly frame: Frame;

  constructor({ text, boxes, area }: Pick<Facts, "text" | "boxes" | "area">) {
    this.chars = letters(text);
    this.frame = { area, turn: wayOf(boxes) };
    this.boxes = this.chars.map((_, index) => {
      const [l, b, r, t] = boxes.slice(index * 4, index * 4 + 4);
      if (l === undefined || (!l && !b && !r && !t)) return null;
      const [[x1, y1], [x2, y2]] = [toView([l, t], this.frame), toView([r, b], this.frame)];
      return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    });
    let row: Row | null = null;
    this.boxes.forEach((box, index) => {
      if (!box) return;
      const shared: number = row ? Math.min(row.y + row.h, box.y + box.h) - Math.max(row.y, box.y) : 0;
      const reach = row ? Math.max(row.h, box.h) : 0;
      if (row && shared > 0.35 * Math.min(row.h, box.h) && box.x > row.x + row.w - reach * 1.5 && box.x < row.x + row.w + reach * 2.5) {
        const [right, low] = [Math.max(row.x + row.w, box.x + box.w), Math.max(row.y + row.h, box.y + box.h)];
        row.y = Math.min(row.y, box.y);
        row.w = right - row.x;
        row.h = low - row.y;
        row.to = index + 1;
      } else this.rows.push((row = { ...box, from: index, to: index + 1 }));
    });
  }

  /** The place between two letters that is nearest to a point of the page. `on`: the point is on a line. */
  near(point: readonly [number, number]): { at: number; on: boolean; letter: number } | null {
    const [x, y] = toView(point, this.frame);
    let best: Row | null = null;
    let least = Infinity;
    for (const row of this.rows) {
      const across = Math.max(row.x - x, 0, x - row.x - row.w);
      const down = Math.max(row.y - y, 0, y - row.y - row.h);
      const far = across + down * 3;
      if (far < least) [best, least] = [row, far];
    }
    if (!best) return null;
    let [at, letter] = [best.from, best.from];
    for (let index = best.from; index < best.to; index += 1) {
      const box = this.boxes[index];
      if (!box || box.x > x) continue;
      letter = index;
      at = x > box.x + box.w / 2 ? index + 1 : index;
    }
    return { at, on: least <= 2, letter };
  }
  /** One box for each line, in points of the page. */
  rects(from: number, to: number): Rect[] {
    const list: Rect[] = [];
    for (const row of this.rows) {
      if (row.to <= from || row.from >= to) continue;
      const inside = this.boxes.slice(Math.max(from, row.from), Math.min(to, row.to)).filter((box) => box !== null);
      if (!inside.length) continue;
      const x = Math.min(...inside.map((box) => box.x));
      const right = Math.max(...inside.map((box) => box.x + box.w));
      list.push(boxFromView({ x, y: row.y, w: right - x, h: row.h }, this.frame));
    }
    return list;
  }
  word(letter: number): [number, number] {
    let [from, to] = [letter, letter + 1];
    if (!isWord(this.chars[letter])) return [from, to];
    while (isWord(this.chars[from - 1])) from -= 1;
    while (isWord(this.chars[to])) to += 1;
    return [from, to];
  }
  line(letter: number): [number, number] {
    const row = this.rows.find(({ from, to }) => letter >= from && letter < to);
    return row ? [row.from, row.to] : [letter, letter + 1];
  }
  text(from = 0, to = this.chars.length): string {
    return this.chars.slice(from, to).join("").replace(new RegExp(`${HYPHEN}[\\r\\n]*`, "g"), "").replace(/\r\n?/g, "\n");
  }
}

/** The turn that leaves the text from left to right. Most letters come after the one at their left. */
function wayOf(boxes: readonly number[]): number {
  const ways = { 0: 0, 90: 0, 180: 0, 270: 0 };
  for (let at = 4; at + 3 < boxes.length; at += 4) {
    const [l, b, r, t] = boxes.slice(at - 4, at);
    const [l2, b2, r2, t2] = boxes.slice(at, at + 4);
    if ((!l && !b && !r && !t) || (!l2 && !b2 && !r2 && !t2)) continue;
    const [x, y] = [(l2 + r2 - l - r) / 2, (b2 + t2 - b - t) / 2];
    // From one line to the next one says nothing.
    if (Math.hypot(x, y) > 3 * Math.max(r - l, t - b)) continue;
    if (Math.abs(x) > Math.abs(y)) ways[x > 0 ? 0 : 180] += 1;
    else ways[y > 0 ? 90 : 270] += 1;
  }
  return Number(Object.entries(ways).sort((a, b) => b[1] - a[1])[0][0]);
}
