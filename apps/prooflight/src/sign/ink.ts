/**
 * Ink. A stroke is a list of points with how thick it is at each one, and it is drawn as circles joined by quads that all
 * turn the same way, so that where it crosses itself nothing is cut. `notes.rs` draws the same with round lines.
 */
export type Dab = [x: number, y: number, thick: number];
const [THICK, THIN, STEP] = [2.6, 0.9, 1.6];
const round = (value: number) => Math.round(value * 100) / 100;

/** What the hand does, in points of the page. `scale`: pixels for each point. */
export class Stroke {
  dabs: Dab[] = [];
  length = 0;
  private readonly points: { x: number; y: number; at: number }[] = [];
  private speed = 0;
  private thick = THICK * 0.72;
  private readonly scale: number;
  constructor(scale: number) { this.scale = scale; }
  add(x: number, y: number, at: number, press: number): void {
    const last = this.points.at(-1);
    const far = last ? Math.hypot(x - last.x, y - last.y) : 0;
    if (last && far * this.scale < 0.7) return;
    if (last) {
      this.length += far;
      this.speed += ((far * this.scale) / Math.max(1, at - last.at) - this.speed) * 0.35;
    }
    this.points.push({ x, y, at });
    const list = this.points;
    if (list.length === 1) return void this.dabs.push([round(x), round(y), round(this.thick)]);
    // From the middle of the last pair to the middle of this one, bending at the point between them.
    const [a, b] = [list.at(-2)!, list.at(-1)!];
    const before = list.at(-3);
    const from = before ? { x: (before.x + a.x) / 2, y: (before.y + a.y) / 2 } : a;
    const to = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const long = Math.hypot(a.x - from.x, a.y - from.y) + Math.hypot(to.x - a.x, to.y - a.y);
    const count = Math.max(1, Math.ceil(long / STEP));
    const goal = (THIN + (THICK - THIN) / (1 + (this.speed / 0.75) ** 1.7)) * (press > 0 && press !== 0.5 ? 0.45 + press * 1.1 : 1);
    for (let step = 1; step <= count; step += 1) {
      const s = step / count;
      const r = 1 - s;
      this.thick += (goal - this.thick) * 0.14;
      this.dabs.push([round(r * r * from.x + 2 * r * s * a.x + s * s * to.x), round(r * r * from.y + 2 * r * s * a.y + s * s * to.y), round(this.thick)]);
    }
  }
  /** Until the last point, which the curve has not reached. */
  get whole(): Dab[] {
    const last = this.points.at(-1);
    return this.points.length < 2 || !last ? this.dabs : [...this.dabs, [round(last.x), round(last.y), round(this.thick)]];
  }
}
export function inkPath(dabs: readonly (readonly number[])[]): string {
  let path = "";
  let last: readonly number[] | null = null;
  for (const dab of dabs) {
    const [x, y, thick] = dab;
    const r = thick / 2;
    path += `M${round(x - r)} ${round(y)}a${round(r)} ${round(r)} 0 1 0 ${round(2 * r)} 0a${round(r)} ${round(r)} 0 1 0 ${round(-2 * r)} 0Z`;
    if (last) {
      const [dx, dy] = [x - last[0], y - last[1]];
      const far = Math.hypot(dx, dy);
      if (far > 0.01) {
        const [nx, ny, l] = [-dy / far, dx / far, last[2] / 2];
        path += `M${round(last[0] + nx * l)} ${round(last[1] + ny * l)}L${round(x + nx * r)} ${round(y + ny * r)} ${round(x - nx * r)} ${round(y - ny * r)} ${round(last[0] - nx * l)} ${round(last[1] - ny * l)}Z`;
      }
    }
    last = dab;
  }
  return path;
}
export function edges(ink: readonly (readonly (readonly number[])[])[]): { left: number; low: number; right: number; high: number } {
  const all = ink.flat();
  return { left: Math.min(...all.map((p) => p[0])), low: Math.min(...all.map((p) => p[1])), right: Math.max(...all.map((p) => p[0])), high: Math.max(...all.map((p) => p[1])) };
}
/** A press or a short line is not a signature, and never takes the place of the one that is kept. */
export function isInk(ink: readonly (readonly (readonly number[])[])[]): boolean {
  if (!ink.some((stroke) => stroke.length)) return false;
  const long = ink.reduce((sum, stroke) => sum + stroke.reduce((part, dab, index) => (index ? part + Math.hypot(dab[0] - stroke[index - 1][0], dab[1] - stroke[index - 1][1]) : 0), 0), 0);
  const { left, low, right, high } = edges(ink);
  return long >= 45 && Math.max(right - left, high - low) >= 18;
}
