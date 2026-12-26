/**
 * A canvas that writes SVG. What draws the cells and the charts on the screen draws them here
 * for the paper, where texts stay texts and lines have no pixels. It has what those two use.
 */

type Matrix = readonly [number, number, number, number, number, number];

interface Clip {
  /** `null` when the clip is not a rectangle. */
  readonly rect: Rect | null;
  /** The id of the clip in the SVG, once something needs it. */
  id: string | null;
  readonly path: string;
  readonly parent: Clip | null;
}

interface Rect { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

interface State {
  matrix: Matrix;
  clip: Clip | null;
  fillStyle: string | Gradient;
  strokeStyle: string;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  dash: readonly number[];
}

const SAME: Matrix = [1, 0, 0, 1, 0, 0];

/** The stops of a gradient, for `fillStyle`. */
class Gradient {
  readonly stops: string[] = [];
  id: string | null = null;
  constructor(readonly ends: readonly [number, number, number, number]) {}
  addColorStop(offset: number, color: string): void {
    this.stops.push(`<stop offset="${num(offset)}" stop-color="${escape(color)}"/>`);
  }
}

const num = (value: number) => String(Math.round(value * 100) / 100);
export const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
// A control character would end the whole drawing.
const written = (text: string) => escape(text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""));

/** What several drawings of the same print share: the classes of the fonts and the numbers of the ids. */
export class SvgFonts {
  private readonly names = new Map<string, string>();
  private count = 0;
  private readonly measure: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private readonly baselines = new Map<string, number>();
  private current = "";

  constructor() {
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    if (!context) throw new Error("2D canvas unavailable");
    this.measure = context;
  }

  name(font: string): string {
    let name = this.names.get(font);
    if (!name) this.names.set(font, (name = `pf${this.names.size}`));
    return name;
  }

  id(): string {
    return `pc${this.count++}`;
  }

  text(font: string, text: string): TextMetrics {
    if (this.current !== font) this.measure.font = this.current = font;
    return this.measure.measureText(text);
  }

  /** From the line that the canvas aligns to the one where letters rest. */
  toBaseline(font: string, baseline: CanvasTextBaseline): number {
    if (baseline === "alphabetic") return 0;
    const key = `${baseline} ${font}`;
    let distance = this.baselines.get(key);
    if (distance === undefined) {
      this.measure.textBaseline = baseline;
      distance = -(this.text(font, "x").alphabeticBaseline || 0);
      this.measure.textBaseline = "alphabetic";
      this.baselines.set(key, distance);
    }
    return distance;
  }

  /** The style sheet of the drawings. */
  css(): string {
    return [...this.names].map(([font, name]) => `.${name}{font:${font.replace(/[{}<>]/g, "")}}`).join("");
  }
}

export class SvgContext {
  readonly canvas: { readonly width: number; readonly height: number };
  private readonly out: string[] = [];
  private readonly defs: string[] = [];
  private state: State;
  private readonly saved: State[] = [];
  private path = "";
  /** The path, when it is one straight rectangle. */
  private rects: Rect[] | null = [];
  private at: readonly [number, number] = [0, 0];
  /** The clip of the group that is open. */
  private open: string | null = null;

  constructor(readonly width: number, readonly height: number, private readonly fonts: SvgFonts) {
    this.canvas = { width, height };
    const whole: Clip = { rect: { x0: 0, y0: 0, x1: width, y1: height }, id: null, path: "", parent: null };
    this.state = {
      matrix: SAME, clip: whole, fillStyle: "#000000", strokeStyle: "#000000", font: "10px sans-serif", textAlign: "left", textBaseline: "alphabetic",
      lineWidth: 1, lineCap: "butt", lineJoin: "miter", dash: [],
    };
  }

  get fillStyle(): string | Gradient { return this.state.fillStyle; }
  set fillStyle(value: string | Gradient) { this.state.fillStyle = value; }
  get strokeStyle(): string { return this.state.strokeStyle; }
  set strokeStyle(value: string) { this.state.strokeStyle = value; }
  get font(): string { return this.state.font; }
  set font(value: string) { this.state.font = value; }
  get textAlign(): CanvasTextAlign { return this.state.textAlign; }
  set textAlign(value: CanvasTextAlign) { this.state.textAlign = value; }
  get textBaseline(): CanvasTextBaseline { return this.state.textBaseline; }
  set textBaseline(value: CanvasTextBaseline) { this.state.textBaseline = value; }
  get lineWidth(): number { return this.state.lineWidth; }
  set lineWidth(value: number) { this.state.lineWidth = value; }
  get lineCap(): CanvasLineCap { return this.state.lineCap; }
  set lineCap(value: CanvasLineCap) { this.state.lineCap = value; }
  get lineJoin(): CanvasLineJoin { return this.state.lineJoin; }
  set lineJoin(value: CanvasLineJoin) { this.state.lineJoin = value; }

  setLineDash(dash: readonly number[]): void { this.state.dash = [...dash]; }

  save(): void { this.saved.push({ ...this.state }); }
  restore(): void { this.state = this.saved.pop() ?? this.state; }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void { this.state.matrix = [a, b, c, d, e, f]; }
  getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number } {
    const [a, b, c, d, e, f] = this.state.matrix;
    return { a, b, c, d, e, f };
  }

  private by(m: Matrix): void {
    const [a, b, c, d, e, f] = this.state.matrix;
    this.state.matrix = [a * m[0] + c * m[1], b * m[0] + d * m[1], a * m[2] + c * m[3], b * m[2] + d * m[3], a * m[4] + c * m[5] + e, b * m[4] + d * m[5] + f];
  }

  translate(x: number, y: number): void { this.by([1, 0, 0, 1, x, y]); }
  scale(x: number, y: number): void { this.by([x, 0, 0, y, 0, 0]); }
  rotate(angle: number): void { this.by([Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]); }

  private point(x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = this.state.matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }

  private get isStraight(): boolean { return this.state.matrix[1] === 0 && this.state.matrix[2] === 0; }
  private get size(): number { return Math.sqrt(Math.abs(this.state.matrix[0] * this.state.matrix[3] - this.state.matrix[1] * this.state.matrix[2])); }

  private box(x: number, y: number, w: number, h: number): Rect {
    const [ax, ay] = this.point(x, y);
    const [bx, by] = this.point(x + w, y + h);
    return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
  }

  // ------------------------------------------------------------------ paths

  beginPath(): void { this.path = ""; this.rects = []; }
  closePath(): void { this.path += "Z"; }
  moveTo(x: number, y: number): void { this.go("M", x, y); }
  lineTo(x: number, y: number): void { this.go(this.path ? "L" : "M", x, y); }

  private go(letter: "M" | "L", x: number, y: number): void {
    const [px, py] = this.point(x, y);
    this.at = [x, y];
    this.path += `${letter}${num(px)} ${num(py)}`;
    this.rects = null;
  }

  rect(x: number, y: number, w: number, h: number): void {
    const before = this.rects;
    const [a, b, c, d] = [this.point(x, y), this.point(x + w, y), this.point(x + w, y + h), this.point(x, y + h)];
    this.path += [a, b, c, d].map(([px, py], i) => `${i ? "L" : "M"}${num(px)} ${num(py)}`).join("") + "Z";
    this.rects = before && this.isStraight ? [...before, this.box(x, y, w, h)] : null;
    this.at = [x, y];
  }

  roundRect(x: number, y: number, w: number, h: number, radius: number | readonly number[] = 0): void {
    const given = typeof radius === "number" ? radius : (radius[0] ?? 0);
    const r = Math.max(0, Math.min(given, w / 2, h / 2));
    this.moveTo(x + r, y);
    this.lineTo(x + w - r, y);
    this.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    this.lineTo(x + w, y + h - r);
    this.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    this.lineTo(x + r, y + h);
    this.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    this.lineTo(x, y + r);
    this.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    this.closePath();
  }

  arc(x: number, y: number, radius: number, from: number, to: number, backwards = false): void {
    const turn = 2 * Math.PI;
    let sweep = to - from;
    if (Math.abs(sweep) >= turn - 1e-9 && sweep < 0 === backwards) sweep = backwards ? -turn : turn;
    else if (backwards) sweep = -(((-sweep % turn) + turn) % turn);
    else sweep = ((sweep % turn) + turn) % turn;
    const spot = (angle: number): [number, number] => [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
    const start = spot(from);
    if (!this.path || Math.hypot(start[0] - this.at[0], start[1] - this.at[1]) > 1e-6 || this.rects) this.lineTo(...start);
    // Half a turn at most: a whole one has no ends to tell it by.
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / Math.PI - 1e-9) * (Math.abs(sweep) > 3 ? 2 : 1));
    const [a, b, c, d] = this.state.matrix;
    const flipped = a * d - b * c < 0;
    const r = num(radius * this.size);
    for (let i = 1; i <= steps; i++) {
      const end = spot(from + (sweep * i) / steps);
      const [px, py] = this.point(...end);
      this.path += `A${r} ${r} 0 0 ${sweep > 0 !== flipped ? 1 : 0} ${num(px)} ${num(py)}`;
      this.at = end;
    }
    this.rects = null;
  }

  // ------------------------------------------------------------------- clip

  clip(): void {
    const parent = this.state.clip;
    const rect = this.rects?.length === 1 ? this.rects[0] : null;
    if (rect && parent?.rect) {
      const p = parent.rect;
      const both = { x0: Math.max(p.x0, rect.x0), y0: Math.max(p.y0, rect.y0), x1: Math.min(p.x1, rect.x1), y1: Math.min(p.y1, rect.y1) };
      this.state.clip = { rect: both, id: null, path: "", parent: null };
    } else this.state.clip = { rect: null, id: null, path: this.path, parent };
  }

  private clipId(clip: Clip): string {
    if (clip.id) return clip.id;
    const id = this.fonts.id();
    const { rect } = clip;
    const inner = rect
      ? `<rect x="${num(rect.x0)}" y="${num(rect.y0)}" width="${num(Math.max(0, rect.x1 - rect.x0))}" height="${num(Math.max(0, rect.y1 - rect.y0))}"/>`
      : `<path d="${clip.path}"/>`;
    this.defs.push(`<clipPath id="${id}"${clip.parent ? ` clip-path="url(#${this.clipId(clip.parent)})"` : ""}>${inner}</clipPath>`);
    clip.id = id;
    return id;
  }

  /** Writes something that takes up `box`, cut only when it goes out of the clip. */
  private put(element: string, box: Rect | null): void {
    const { clip } = this.state;
    let id: string | null = null;
    if (clip) {
      const { rect } = clip;
      if (rect && box) {
        if (box.x1 <= rect.x0 || box.x0 >= rect.x1 || box.y1 <= rect.y0 || box.y0 >= rect.y1) return;
        if (box.x0 < rect.x0 || box.y0 < rect.y0 || box.x1 > rect.x1 || box.y1 > rect.y1) id = this.clipId(clip);
      } else id = this.clipId(clip);
    }
    if (id !== this.open) {
      if (this.open) this.out.push("</g>");
      if (id) this.out.push(`<g clip-path="url(#${id})">`);
      this.open = id;
    }
    this.out.push(element);
  }

  // ---------------------------------------------------------------- drawing

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): Gradient {
    return new Gradient([...this.point(x0, y0), ...this.point(x1, y1)]);
  }

  /** `null` for what is not seen. */
  private paint(style: string | Gradient): string | null {
    if (typeof style === "string") return style === "transparent" || style === "" ? null : escape(style);
    if (!style.id) {
      style.id = this.fonts.id();
      const [x1, y1, x2, y2] = style.ends.map(num);
      this.defs.push(`<linearGradient id="${style.id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${style.stops.join("")}</linearGradient>`);
    }
    return `url(#${style.id})`;
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const paint = this.paint(this.state.fillStyle);
    if (!paint || w === 0 || h === 0) return;
    if (!this.isStraight) {
      const { path, rects, at } = this;
      this.beginPath();
      this.rect(x, y, w, h);
      this.fill();
      [this.path, this.rects, this.at] = [path, rects, at];
      return;
    }
    let box = this.box(x, y, w, h);
    const cut = this.state.clip?.rect;
    // Cut here, a rectangle needs no clip.
    if (cut) box = { x0: Math.max(box.x0, cut.x0), y0: Math.max(box.y0, cut.y0), x1: Math.min(box.x1, cut.x1), y1: Math.min(box.y1, cut.y1) };
    if (box.x1 <= box.x0 || box.y1 <= box.y0) return;
    this.put(`<path fill="${paint}" d="M${num(box.x0)} ${num(box.y0)}H${num(box.x1)}V${num(box.y1)}H${num(box.x0)}Z"/>`, box);
  }

  clearRect(): void { /* The paper is blank. */ }

  fill(): void {
    const paint = this.paint(this.state.fillStyle);
    if (paint && this.path) this.put(`<path fill="${paint}" d="${this.path}"/>`, null);
  }

  stroke(): void {
    const paint = this.paint(this.state.strokeStyle);
    if (!paint || !this.path) return;
    const { lineCap, lineJoin, lineWidth, dash } = this.state;
    const size = this.size;
    const more = (lineCap === "butt" ? "" : ` stroke-linecap="${lineCap}"`) + (lineJoin === "miter" ? "" : ` stroke-linejoin="${lineJoin}"`) +
      (dash.length ? ` stroke-dasharray="${dash.map((d) => num(d * size)).join(" ")}"` : "");
    this.put(`<path fill="none" stroke="${paint}" stroke-width="${num(lineWidth * size)}"${more} d="${this.path}"/>`, null);
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    const { path, rects, at } = this;
    this.beginPath();
    this.rect(x, y, w, h);
    this.stroke();
    [this.path, this.rects, this.at] = [path, rects, at];
  }

  measureText(text: string): TextMetrics { return this.fonts.text(this.state.font, text); }

  fillText(text: string, x: number, y: number): void {
    const paint = this.paint(this.state.fillStyle);
    if (!paint || !text.trim()) return;
    const { font, textAlign, textBaseline, matrix } = this.state;
    const metrics = this.fonts.text(font, text);
    const line = y + this.fonts.toBaseline(font, textBaseline);
    const [a, b, c, d] = matrix;
    const anchor = textAlign === "center" ? "middle" : textAlign === "right" || textAlign === "end" ? "end" : null;
    const left = anchor === "middle" ? x - metrics.width / 2 : anchor === "end" ? x - metrics.width : x;
    let box: Rect | null = null;
    if (this.isStraight) {
      // The ink, that italics take out of the width.
      const x0 = Math.min(left, x - metrics.actualBoundingBoxLeft);
      const x1 = Math.max(left + metrics.width, x + metrics.actualBoundingBoxRight);
      box = this.box(x0, line - metrics.fontBoundingBoxAscent, x1 - x0, metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent);
    }
    const [px, py] = this.point(x, line);
    const place = a === 1 && b === 0 && c === 0 && d === 1
      ? `x="${num(px)}" y="${num(py)}"`
      : `transform="matrix(${[a, b, c, d].map((v) => Math.round(v * 1e5) / 1e5).join(" ")} ${num(px)} ${num(py)})"`;
    this.put(`<text class="${this.fonts.name(font)}" fill="${paint}"${anchor ? ` text-anchor="${anchor}"` : ""} ${place}>${written(text)}</text>`, box);
  }

  /** Something that is not drawn with the canvas, in the place that it takes up. */
  place(element: string, x: number, y: number, w: number, h: number): void {
    this.put(element, this.box(x, y, w, h));
  }

  /** The drawing, `width` by `height` px of the page. */
  svg(width: number, height: number, more = ""): string {
    const body = this.out.join("") + (this.open ? "</g>" : "");
    const defs = this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="0 0 ${num(this.width)} ${num(this.height)}" ${more}>${defs}${body}</svg>`;
  }
}

/** For those that draw on a canvas. */
export const asCanvas = (context: SvgContext) => context as unknown as CanvasRenderingContext2D;
