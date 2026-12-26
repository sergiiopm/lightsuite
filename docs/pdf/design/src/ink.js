/* Ink. A stroke is one filled shape: circles along the curve and the quads between them, all turning the same way, so that
   where it crosses itself nothing is cut. The shape only grows, so what is drawn never moves and nothing jumps at the end. */
const INK = { thick: 3.5, thin: 1.15, step: 1.3 };
const f1 = n => Math.round(n * 100) / 100, grow = (b, x, y, r) => [Math.min(b[0], x - r), Math.min(b[1], y - r), Math.max(b[2], x + r), Math.max(b[3], y + r)], airy = (b, n) => [b[0] - n, b[1] - n, b[2] + n, b[3] + n].map(f1);
class Stroke {
  constructor(k = 1) { this.k = k; this.p = []; this.done = ""; this.w = INK.thick * .72; this.last = null; this.v = 0; this.len = 0; this.edge = [1e9, 1e9, -1e9, -1e9]; }
  add(x, y, t, press) {
    const p = this.p, q = p.at(-1); if (q && Math.hypot(x - q.x, y - q.y) < .7 / this.k) return;
    if (q) { this.len += Math.hypot(x - q.x, y - q.y); const v = Math.hypot(x - q.x, y - q.y) * this.k / Math.max(1, t - q.t); this.v += (v - this.v) * .35; }
    p.push({ x, y, t, v: this.v, press }); const n = p.length;
    if (n === 1) { this.dab(x, y, this.w / this.k); return; }
    /* From the middle of the last pair to the middle of this one, bending at the point between them. */
    const a = p[n - 2], b = p[n - 1], z = n > 2 ? p[n - 3] : a, m0 = n > 2 ? { x: (z.x + a.x) / 2, y: (z.y + a.y) / 2 } : a, m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const len = Math.hypot(a.x - m0.x, a.y - m0.y) + Math.hypot(m1.x - a.x, m1.y - a.y), c = Math.max(1, Math.ceil(len * this.k / INK.step)), goal = this.goal(b);
    for (let i = 1; i <= c; i++) { const s = i / c, r = 1 - s; this.w += (goal - this.w) * .11; this.dab(r * r * m0.x + 2 * r * s * a.x + s * s * m1.x, r * r * m0.y + 2 * r * s * a.y + s * s * m1.y, this.w / this.k); }
  }
  goal(b) { const s = b.press > 0 && b.press !== .5 ? .45 + b.press * 1.1 : 1; return (INK.thin + (INK.thick - INK.thin) / (1 + (b.v / .75) ** 1.7)) * s; }
  dab(x, y, w) { this.done += this.piece(this.last, x, y, w / 2); this.last = { x, y, r: w / 2 }; this.edge = grow(this.edge, x, y, w / 2); }
  piece(l, x, y, r) { let d = `M${f1(x - r)} ${f1(y)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0Z`; if (!l) return d; const dx = x - l.x, dy = y - l.y, n = Math.hypot(dx, dy); if (n < .01) return d; const nx = -dy / n, ny = dx / n;
    return d + `M${f1(l.x + nx * l.r)} ${f1(l.y + ny * l.r)}L${f1(x + nx * r)} ${f1(y + ny * r)} ${f1(x - nx * r)} ${f1(y - ny * r)} ${f1(l.x - nx * l.r)} ${f1(l.y - ny * l.r)}Z`; }
  /* The tip reaches the pointer with a straight piece, which the next point replaces by the curve. */
  get d() { const e = this.p.at(-1), l = this.last; return this.p.length < 2 || !l ? this.done : this.done + this.piece(l, e.x, e.y, l.r); } /* The outline of all that is drawn, that last piece too. */ get box() { const e = this.p.at(-1); return this.p.length < 2 || !this.last ? this.edge : grow(this.edge, e.x, e.y, this.last.r); }
}
/* The box of some strokes, and whether they are a signature. A press or a short line is not one, and it never takes the place of the one that is kept. */
const boxOf = l => l.reduce((a, s) => { const q = s.box; return [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[2], q[2]), Math.max(a[3], q[3])]; }, [1e9, 1e9, -1e9, -1e9]);
const isInk = l => { if (!l?.length) return false; const b = boxOf(l); return l.reduce((a, s) => a + s.len, 0) >= 60 && Math.max(b[2] - b[0], b[3] - b[1]) >= 24; }, SHORT = "Eso es muy corto para ser una firma. Sigue firmando.";
/* A signature kept from another day: a path walked at the speed of a hand, slower where it turns. */
function handwrite(path, scale = 1) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "path"); let d = "", box = [1e9, 1e9, -1e9, -1e9];
  for (const part of path.split(/(?=M)/)) { s.setAttribute("d", part); const L = s.getTotalLength(), k = new Stroke(); let t = 0; const at = u => s.getPointAtLength(Math.max(0, Math.min(L, u)));
    for (let u = 0; u <= L; u += 2) { const p = at(u), a = at(u - 5), b = at(u + 5); const turn = Math.abs(Math.atan2((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x), (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y))); const edge = Math.min(1, u / 14 + .25); t += 2 * scale / (Math.max(.22, 1.9 - turn * 2.3) * edge); k.add(p.x * scale, p.y * scale, t); }
    const b = k.box; d += k.d; box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])]; } box = airy(box, 5);
  return { d, vb: [box[0], box[1], box[2] - box[0], box[3] - box[1]].map(f1) };
}
const AMPARO = "M14 70C30 40 48 6 56 8 64 12 50 62 58 66 62 68 70 50 76 50 82 50 74 68 82 66 90 64 92 46 98 48 104 50 94 68 102 66 110 64 112 48 118 48 126 48 112 92 104 96 98 98 112 62 124 52 134 44 140 52 132 62 126 68 120 64 126 58 136 50 144 48 146 54 148 62 140 68 150 64 158 60 160 48 166 50 172 52 162 66 172 64 188 60 204 52 222 54M34 46C48 42 60 40 74 40";
const LUCIA = "M22 14C18 34 10 62 16 70 24 76 48 58 60 48 66 42 70 48 64 56 60 66 72 66 78 56 82 48 84 48 82 58 82 68 94 62 98 52M97 34L99 36M112 16C100 40 92 74 100 76 M96 40C112 30 130 22 146 20M104 52C120 48 130 44 140 44M146 58C152 48 164 44 160 54 156 66 146 64 152 58 164 50 170 44 174 48 176 56 168 70 180 62 188 56 190 46 198 48 206 50 192 66 206 62 226 56 244 40 262 42M20 88C80 76 180 74 250 80";
