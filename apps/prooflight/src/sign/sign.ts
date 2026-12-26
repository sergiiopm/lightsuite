/** Signing by hand, on the page itself. It is a drawing: it does not prove who signed. */
import { createStore } from "@/app/store";
import { beforeFile } from "~/app/files";
import type { Paper } from "~/app/paper";
import { fromView, toView } from "~/read/geometry";
import { addLayer, addPress, type Leaf, type Reader } from "~/read/reader";
import { addNote, hold } from "~/mark/marks";
import { edges, inkPath, isInk, Stroke, type Dab } from "./ink";

/** Blue enough to be told from what is printed. */
const COLOR: [number, number, number] = [0.07, 0.11, 0.34];
const IDLE = 1600;
interface Signing { paper: Paper; sheet: number | null; strokes: Dab[][]; wet: Stroke | null }
export const signing = createStore<Signing | null>(null);
/** The last one, as it is seen, from its corner. */
const STORAGE = "prooflight.signature";
const read = (): Dab[][] | null => {
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE) ?? "null") as Dab[][] | null;
    return Array.isArray(kept) && isInk(kept) ? kept : null;
  } catch {
    return null;
  }
};
export const last = createStore<Dab[][] | null>(read());
export function forget(): void {
  last.set(null);
  localStorage.removeItem(STORAGE);
}
function keep(strokes: Dab[][]): void {
  const { left, low } = edges(strokes);
  const own = strokes.map((stroke) => stroke.map(([x, y, thick]): Dab => [Math.round((x - left) * 100) / 100, Math.round((y - low) * 100) / 100, thick]));
  last.set(own);
  try { localStorage.setItem(STORAGE, JSON.stringify(own)); } catch { /* It lasts until the window closes. */ }
}
let waiting = 0;
const idle = () => {
  clearTimeout(waiting);
  waiting = window.setTimeout(() => { if (ready()) void done(); }, IDLE);
};
export const ready = (): boolean => isInk(signing.get()?.strokes ?? []);

export function begin(paper: Paper): void {
  const other = signing.get()?.paper;
  if (other && other !== paper) other.mode = "read";
  Object.assign(paper, { mode: "sign", range: null, chosen: [], held: null, find: null });
  signing.set({ paper, sheet: null, strokes: [], wet: null });
  paper.pulse();
  paper.focus();
}
export function end(paper: Paper): void {
  clearTimeout(waiting);
  signing.set(null);
  paper.mode = "read";
  paper.pulse();
  paper.focus();
}
export function again(): void {
  clearTimeout(waiting);
  signing.set((now) => now && { ...now, sheet: null, strokes: [], wet: null });
  signing.get()?.paper.pulse();
}
/** Takes the last stroke away, and answers whether there was one. */
export function less(): boolean {
  const now = signing.get();
  if (!now?.strokes.length) return false;
  const strokes = now.strokes.slice(0, -1);
  signing.set({ ...now, strokes, sheet: strokes.length ? now.sheet : null });
  now.paper.pulse();
  idle();
  return true;
}
const leafOf = (paper: Paper, sheet: number): Leaf | undefined => (paper.stage as Reader).shown.find((leaf) => leaf.sheet.id === sheet);
async function put(paper: Paper, leaf: Leaf, strokes: Dab[][]): Promise<void> {
  const ink = strokes.map((stroke) => stroke.map(([x, y, thick]): Dab => [...fromView([x, y], leaf.frame!), thick]));
  const made = await addNote(paper, { sheet: leaf.sheet.id, kind: "ink", rects: [], color: COLOR, text: "", ink });
  if (signing.get()?.paper === paper) end(paper);
  if (made) hold(paper, made.id);
}
export async function done(): Promise<void> {
  const now = signing.get();
  if (!now || now.sheet === null || !isInk(now.strokes)) return;
  clearTimeout(waiting);
  const leaf = leafOf(now.paper, now.sheet);
  if (!leaf?.frame) return;
  keep(now.strokes);
  await put(now.paper, leaf, now.strokes);
}
beforeFile.push(async (paper) => { if (signing.get()?.paper === paper && ready()) await done(); });
/** The one that is kept, in the middle of what is seen. */
export async function useLast(paper: Paper): Promise<void> {
  const kept = last.get();
  const reader = paper.stage as Reader;
  const { top, height } = reader.scroll.getBoundingClientRect();
  const leaf = reader.under(top + height / 2);
  if (!kept || !leaf?.frame) return;
  const page = leaf.page.getBoundingClientRect();
  const { right, high } = edges(kept);
  const [w, h] = [page.width / leaf.scale, page.height / leaf.scale];
  const fit = Math.min(1, (w * 0.6) / right);
  const x = (w - right * fit) / 2;
  const y = Math.max(4, Math.min(h - high * fit - 4, (top + height / 2 - page.top) / leaf.scale - (high * fit) / 2));
  await put(paper, leaf, kept.map((stroke) => stroke.map(([a, b, thick]): Dab => [x + a * fit, y + b * fit, thick * fit])));
}

addLayer((leaf, paper) => {
  const now = signing.get();
  const known = leaf.page.querySelector(":scope > .wet");
  if (!now || now.paper !== paper || now.sheet !== leaf.sheet.id) return void known?.replaceChildren();
  const layer = leaf.over("wet");
  let svg = layer.querySelector("svg");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("ink-drawn");
    svg.append(document.createElementNS("http://www.w3.org/2000/svg", "path"));
    layer.replaceChildren(svg);
  }
  svg.setAttribute("viewBox", `0 0 ${leaf.sheet.w} ${leaf.sheet.h}`);
  svg.firstElementChild!.setAttribute("d", [...now.strokes, ...(now.wet ? [now.wet.whole] : [])].map(inkPath).join(""));
});
addPress((event, leaf, paper, reader) => {
  if (paper.mode !== "sign") return false;
  const now = signing.get();
  event.preventDefault();
  // One signature is of one page.
  if (!now || now.wet || !leaf?.frame || (now.sheet !== null && now.sheet !== leaf.sheet.id)) return true;
  const point = ({ clientX, clientY }: PointerEvent) => toView(reader.point(leaf, clientX, clientY), leaf.frame!);
  const wet = new Stroke(leaf.scale);
  clearTimeout(waiting);
  wet.add(...point(event), event.timeStamp, event.pressure);
  signing.set({ ...now, sheet: leaf.sheet.id, wet });
  paper.pulse();
  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    const all = next.getCoalescedEvents?.() ?? [];
    for (const one of all.length ? all : [next]) wet.add(...point(one), one.timeStamp, one.pressure);
    paper.pulse();
  };
  const stop = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    signing.set((last) => last && { ...last, wet: null, strokes: [...last.strokes, wet.whole] });
    paper.pulse();
    idle();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
  return true;
});
