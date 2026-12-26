import type { CellBar, CellIcon, IconSetName } from "@/engine/contract";
import { inkOn } from "@/lib/contrast";

/**
 * What a conditional format draws in a cell besides its style: data bars and icons. Shapes,
 * colours and places are those of Excel, measured on its own pages.
 */

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Room between a mark and the edges of its cell, in px at 100%. */
const INSET = 2;
/** How near to the paper a gradient ends. */
const FADE = 0.85;

const parse = (color: string): [number, number, number] => {
  const v = Number.parseInt(color.slice(1, 7), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

/** `part` of the way from one `#rrggbb` to another. */
export function mix(from: string, to: string, part: number): string {
  const a = parse(from);
  const b = parse(to);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * part).toString(16).padStart(2, "0")).join("")}`;
}

export interface BarPlace {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly axis: number | null;
}

/** Where a bar goes in the cell (x0..x1, y0..y1 without its gridlines), in whole device pixels. */
export function placeBar(bar: CellBar, x0: number, y0: number, x1: number, y1: number, scale: number): BarPlace {
  const inset = Math.max(1, Math.round(INSET * scale));
  const left = x0 + inset;
  const width = Math.max(0, x1 - inset - left);
  const at = (part: number) => left + Math.round(width * part);
  const from = at(bar.from);
  // A value that has a bar shows at least a line of it.
  const to = bar.to > bar.from ? Math.max(at(bar.to), from + 1) : from;
  return { x0: from, x1: to, y0: Math.min(y0 + inset, y1), y1: Math.max(y1 - inset, y0), axis: bar.axis === null ? null : at(bar.axis) };
}

/** The colour a bar has at a place of it, from 0 (its left end) to 1. */
function barColorAt(bar: CellBar, part: number, paper: string): string {
  if (!bar.gradient) return bar.color;
  return mix(bar.color, paper, FADE * (bar.leftwards ? 1 - part : part));
}

interface BarLook {
  /** Its two ends. */
  readonly ends: readonly [string, string];
  /** The colour that is read over each stretch of it, all of the same length. */
  readonly inks: readonly string[];
}

const looks = new Map<string, BarLook>();

/** Worked out once: all the bars of a rule have the same colours. */
export function barLook(bar: CellBar, paper: string): BarLook {
  const key = bar.gradient ? `${bar.color} ${bar.leftwards} ${paper}` : bar.color;
  let look = looks.get(key);
  if (!look) {
    const steps = bar.gradient ? 12 : 1;
    const inks = Array.from({ length: steps }, (_, i) => inkOn(barColorAt(bar, (i + 0.5) / steps, paper)));
    look = { ends: [barColorAt(bar, 0, paper), barColorAt(bar, 1, paper)], inks };
    if (looks.size > 500) looks.clear();
    looks.set(key, look);
  }
  return look;
}

export function drawBar(ctx: Ctx, bar: CellBar, place: BarPlace, y0: number, y1: number, line: number, paper: string, axisColor: string): void {
  const { x0, x1 } = place;
  const height = place.y1 - place.y0;
  if (x1 > x0 && height > 0) {
    if (bar.gradient) {
      const fade = ctx.createLinearGradient(x0, 0, x1, 0);
      fade.addColorStop(0, barLook(bar, paper).ends[0]);
      fade.addColorStop(1, barLook(bar, paper).ends[1]);
      ctx.fillStyle = fade;
    } else ctx.fillStyle = bar.color;
    ctx.fillRect(x0, place.y0, x1 - x0, height);
    if (bar.border && x1 - x0 > line && height > 2 * line) {
      ctx.fillStyle = bar.border;
      ctx.fillRect(x0, place.y0, x1 - x0, line);
      ctx.fillRect(x0, place.y1 - line, x1 - x0, line);
      ctx.fillRect(x0, place.y0, line, height);
      ctx.fillRect(x1 - line, place.y0, line, height);
    }
  }
  if (place.axis !== null) {
    ctx.fillStyle = axisColor;
    // Dashes start at the top of every cell, so an axis is the same line however it is repainted.
    for (let y = y0; y < y1; y += 4 * line) ctx.fillRect(place.axis, y, line, Math.min(3 * line, y1 - y));
  }
}

// ------------------------------------------------------------------ icons

type Points = ReadonlyArray<readonly [number, number]>;
interface Ink {
  readonly fill: string;
  readonly line: string;
}

const RED: Ink = { fill: "#d65532", line: "#9e381c" };
const YELLOW: Ink = { fill: "#eac282", line: "#a4802b" };
const GREEN: Ink = { fill: "#68a490", line: "#326f5b" };
const GRAY: Ink = { fill: "#808080", line: "#646262" };
const BLACK: Ink = { fill: "#505050", line: "#303030" };
const SILVER: Ink = { fill: "#b1b1b1", line: "#808080" };
const PINK: Ink = { fill: "#edb2a3", line: "#bc7a6b" };
const BLUE: Ink = { fill: "#4a7db1", line: "#335f8c" };
const EMPTY: Ink = { fill: "#b3b3b3", line: "#727272" };
const WHITE = "#ffffff";
const LIGHTS = [RED, YELLOW, GREEN];

// Every shape is drawn in a box of 24 by 24, the one of the icons of Excel.
const DOWN: Points = [[9.5, 1], [14.5, 1], [14.5, 15], [21, 10.5], [21, 16.5], [12, 22.5], [3, 16.5], [3, 10.5], [9.5, 15]];
const FALLING: Points = [[3, 6.5], [6.5, 3], [15.5, 12], [15.5, 8], [21, 3.5], [21, 21], [3.5, 21], [8, 15.5], [12, 15.5]];
const TRIANGLE: Points = [[12, 1.5], [23, 21.5], [1, 21.5]];
const DIAMOND: Points = [[12, 1], [23, 12], [12, 23], [1, 12]];
const FLAG: Points = [[8, 1.7], [20.3, 7.5], [8, 13.5]];
const CROSS: Points = [[1.5, 4.5], [4.5, 1.5], [12, 8.5], [19.5, 1.5], [22.5, 4.5], [15.5, 12], [22.5, 19.5], [19.5, 22.5], [12, 15.5], [4.5, 22.5], [1.5, 19.5], [8.5, 12]];
const TICK: Points = [[1.5, 13], [4.5, 10], [9, 15], [19.5, 2], [22.5, 4.5], [9, 22.5]];
const STAR: Points = Array.from({ length: 10 }, (_, i) => {
  const radius = i % 2 === 0 ? 11.5 : 4.8;
  const angle = (i * Math.PI) / 5 - Math.PI / 2;
  return [12 + radius * Math.cos(angle), 12.8 + radius * Math.sin(angle)] as const;
});

const reversed = (points: Points): Points => points.map(([x, y]) => [x, 24 - y] as const);
const turned = (points: Points): Points => points.map(([x, y]) => [y, x] as const);
const ARROWS = { down: DOWN, falling: FALLING, flat: turned(DOWN), rising: reversed(FALLING), up: reversed(DOWN) };

class Pen {
  constructor(
    private readonly ctx: Ctx,
    private readonly dark: boolean,
  ) {}

  /** Over a dark paper the edge of a black shape is light: it is what tells it from the paper. */
  private paint(ink: Ink): void {
    this.ctx.fillStyle = ink.fill;
    this.ctx.strokeStyle = this.dark && ink === BLACK ? "#9a9ea5" : ink.line;
    this.ctx.fill();
    this.ctx.stroke();
  }

  polygon(points: Points, ink: Ink): void {
    this.ctx.beginPath();
    for (const [x, y] of points) this.ctx.lineTo(x, y);
    this.ctx.closePath();
    this.paint(ink);
  }

  circle(ink: Ink, radius = 11): void {
    this.ctx.beginPath();
    this.ctx.arc(12, 12, radius, 0, 2 * Math.PI);
    this.paint(ink);
  }

  box(x: number, y: number, w: number, h: number, ink: Ink, radius = 0): void {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, radius);
    this.paint(ink);
  }

  /** A sign in white over a circle. */
  sign(points: Points, close = false): void {
    this.ctx.beginPath();
    points.forEach(([x, y], i) => (close && i % 2 === 0 ? this.ctx.moveTo(x, y) : this.ctx.lineTo(x, y)));
    this.ctx.strokeStyle = WHITE;
    this.ctx.lineWidth = 3;
    this.ctx.stroke();
    this.ctx.lineWidth = 1;
  }

  bars(full: number): void {
    const tops = [13.5, 8.7, 5, 1];
    tops.forEach((top, i) => this.box(1 + i * 5.2, top, 5.2, 22.5 - top, i < full ? BLUE : EMPTY));
  }

  quarter(count: number): void {
    this.circle({ fill: WHITE, line: BLACK.line });
    if (count === 0) return;
    this.ctx.beginPath();
    this.ctx.moveTo(12, 12);
    this.ctx.arc(12, 12, 11, -Math.PI / 2, -Math.PI / 2 + (count * Math.PI) / 2);
    this.ctx.closePath();
    this.ctx.fillStyle = BLACK.fill;
    this.ctx.fill();
    if (this.dark) this.circleLine();
  }

  private circleLine(): void {
    this.ctx.beginPath();
    this.ctx.arc(12, 12, 11, 0, 2 * Math.PI);
    this.ctx.strokeStyle = "#9a9ea5";
    this.ctx.stroke();
  }

  star(part: number): void {
    // Over a dark paper a white star would be the full one.
    const empty = this.dark ? { fill: "transparent", line: "#9a9ea5" } : { fill: WHITE, line: EMPTY.line };
    this.polygon(STAR, part === 1 ? YELLOW : empty);
    if (part !== 0.5) return;
    this.polygon([...STAR.slice(5), STAR[0]], YELLOW);
  }

  boxes(full: number): void {
    ([[1, 12], [12, 12], [1, 1], [12, 1]] as const).forEach(([x, y], i) => this.box(x, y, 11, 11, i < full ? BLUE : EMPTY, 1));
  }
}

const TREND = {
  3: [ARROWS.down, ARROWS.flat, ARROWS.up],
  4: [ARROWS.down, ARROWS.falling, ARROWS.rising, ARROWS.up],
  5: [ARROWS.down, ARROWS.falling, ARROWS.flat, ARROWS.rising, ARROWS.up],
} as const;

/** The colour of an arrow: red the lowest, green the highest, yellow the ones between. */
const trendInk = (index: number, count: number): Ink => (index === 0 ? RED : index === count - 1 ? GREEN : YELLOW);

function symbol(pen: Pen, index: number): void {
  if (index === 0) pen.polygon(CROSS, RED);
  else if (index === 1) {
    pen.polygon([[8.7, 1], [15.3, 1], [14, 16], [10, 16]], YELLOW);
    pen.polygon([[10, 18.5], [14, 18.5], [15, 20.7], [14, 23], [10, 23], [9, 20.7]], YELLOW);
  } else pen.polygon(TICK, GREEN);
}

function circled(pen: Pen, index: number): void {
  pen.circle(LIGHTS[index]);
  if (index === 0) pen.sign([[7, 7], [17, 17], [17, 7], [7, 17]], true);
  else if (index === 1) pen.sign([[12, 4], [12, 15.5], [12, 17.5], [12, 20.5]], true);
  else pen.sign([[6, 12.5], [10.5, 17], [17.5, 7]]);
}

const DRAW: Record<IconSetName, (pen: Pen, index: number) => void> = {
  "3Arrows": (pen, i) => pen.polygon(TREND[3][i], trendInk(i, 3)),
  "3ArrowsGray": (pen, i) => pen.polygon(TREND[3][i], GRAY),
  "3Flags": (pen, i) => {
    pen.box(5, 1, 1.4, 22, { fill: "#727272", line: "#727272" });
    pen.polygon(FLAG, LIGHTS[i]);
  },
  "3TrafficLights1": (pen, i) => pen.circle(LIGHTS[i]),
  "3TrafficLights2": (pen, i) => {
    pen.box(1, 1, 22, 22, BLACK, 2);
    pen.circle({ fill: LIGHTS[i].fill, line: LIGHTS[i].fill }, 7);
  },
  "3Signs": (pen, i) => (i === 0 ? pen.polygon(DIAMOND, RED) : i === 1 ? pen.polygon(TRIANGLE, YELLOW) : pen.circle(GREEN)),
  "3Symbols": circled,
  "3Symbols2": symbol,
  "3Stars": (pen, i) => pen.star(i / 2),
  "3Triangles": (pen, i) =>
    i === 0 ? pen.polygon([[1, 5.5], [23, 5.5], [12, 18]], RED) : i === 1 ? pen.box(1, 8.5, 22, 7, YELLOW) : pen.polygon([[1, 18], [12, 5.5], [23, 18]], GREEN),
  "4Arrows": (pen, i) => pen.polygon(TREND[4][i], trendInk(i, 4)),
  "4ArrowsGray": (pen, i) => pen.polygon(TREND[4][i], GRAY),
  "4RedToBlack": (pen, i) => pen.circle([BLACK, SILVER, PINK, RED][i]),
  "4Rating": (pen, i) => pen.bars(i + 1),
  "4TrafficLights": (pen, i) => pen.circle([BLACK, RED, YELLOW, GREEN][i]),
  "5Arrows": (pen, i) => pen.polygon(TREND[5][i], trendInk(i, 5)),
  "5ArrowsGray": (pen, i) => pen.polygon(TREND[5][i], GRAY),
  "5Rating": (pen, i) => pen.bars(i),
  "5Quarters": (pen, i) => pen.quarter(i),
  "5Boxes": (pen, i) => pen.boxes(i),
};

export const ICON_SETS = Object.keys(DRAW) as IconSetName[];

const sprites = new Map<string, OffscreenCanvas>();

/** The icon as a picture of `size` device pixels, drawn once. */
function sprite(icon: CellIcon, size: number, dark: boolean): OffscreenCanvas | null {
  const key = `${icon.set} ${icon.index} ${size} ${dark}`;
  const found = sprites.get(key);
  if (found) return found;
  const draw = DRAW[icon.set];
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx || !draw || icon.index < 0 || icon.index >= Number(icon.set[0])) return null;
  ctx.scale(size / 24, size / 24);
  ctx.lineWidth = 1;
  ctx.lineJoin = "round";
  draw(new Pen(ctx, dark), icon.index);
  if (sprites.size > 500) sprites.clear();
  sprites.set(key, canvas);
  return canvas;
}

export function drawIcon(ctx: Ctx, icon: CellIcon, x: number, y: number, size: number, dark: boolean): void {
  if (size < 1) return;
  if (typeof ctx.drawImage !== "function") {
    // The paper has no pixels: there it is drawn as it is.
    const draw = DRAW[icon.set];
    if (!draw || icon.index < 0 || icon.index >= Number(icon.set[0])) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";
    draw(new Pen(ctx, dark), icon.index);
    ctx.restore();
    return;
  }
  const picture = sprite(icon, size, dark);
  if (picture) ctx.drawImage(picture, x, y);
}

/** Room that an icon takes from its cell, from the left edge, in device pixels. */
export const iconInset = (scale: number): number => Math.max(1, Math.round(INSET * scale));
