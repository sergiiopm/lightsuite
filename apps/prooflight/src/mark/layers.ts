/** The notes over the page. Ours are drawn here, and those of the file are in its picture and only hear the pointer. */
import { t } from "@/app/i18n";
import type { Note, Rect } from "~/app/model";
import type { Paper } from "~/app/paper";
import { toView } from "~/read/geometry";
import { addLayer, addPress, place, type Leaf, type Reader } from "~/read/reader";
import { inkPath } from "~/sign/ink";
import { css, hold, moved, theirs } from "./marks";

const drawn = new WeakMap<HTMLElement, string>();
const kinds = { 1: "comment", 3: "text", 4: "shape", 5: "shape", 6: "shape", 9: "highlight", 10: "underline", 11: "underline", 12: "strike", 15: "ink" } as Record<number, string>;
/** What is being carried, before it is a change. */
let carried: { id: number; dx: number; dy: number } | null = null;

export const boxOf = (note: Note): Rect => {
  if (note.kind !== "ink") return [Math.min(...note.rects.map((r) => r[0])), Math.min(...note.rects.map((r) => r[1])), Math.max(...note.rects.map((r) => r[2])), Math.max(...note.rects.map((r) => r[3]))];
  const all = note.ink.flat();
  return [Math.min(...all.map((p) => p[0])) - 4, Math.min(...all.map((p) => p[1])) - 4, Math.max(...all.map((p) => p[0])) + 4, Math.max(...all.map((p) => p[1])) + 4];
};
function draw(leaf: Leaf, reader: Reader, note: Note): HTMLElement {
  const root = document.createElement("span");
  root.className = `note ${note.kind}`;
  root.dataset.note = String(note.id);
  const color = css(note.color);
  if (note.kind === "ink") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const { w, h } = leaf.sheet;
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.classList.add("ink-drawn");
    path.setAttribute("d", note.ink.map((stroke) => inkPath(stroke.map(([x, y, thick]) => [...toView([x, y], leaf.frame!), thick]))).join(""));
    path.setAttribute("fill", color);
    svg.append(path);
    root.append(svg);
  }
  const rects = note.kind === "ink" ? [boxOf(note)] : note.rects;
  for (const rect of rects) {
    const part = document.createElement("i");
    place(part, reader.box(leaf, rect), leaf.scale);
    // As `line` in notes.rs.
    if (note.kind === "underline" || note.kind === "strike") {
      const [l, b, r, up] = rect;
      const [high, at] = [up - b, b + (up - b) * (note.kind === "underline" ? 0.08 : 0.42)];
      const thick = Math.max(0.6, Math.min(2.5, high * 0.07));
      const line = document.createElement("b");
      place(line, reader.box(leaf, [l, at - thick / 2, r, at + thick / 2]), leaf.scale);
      line.style.background = color;
      root.append(line);
    } else if (note.kind !== "ink") part.style.background = color;
    root.append(part);
  }
  if (note.text && note.kind !== "comment") {
    // A small sign at its end says that there is something to read.
    const sign = document.createElement("em");
    const last = reader.box(leaf, rects.at(-1)!);
    Object.assign(sign.style, { left: `${(last.x + last.w) * leaf.scale}px`, top: `${last.y * leaf.scale}px` });
    root.append(sign);
  }
  return root;
}
addLayer((leaf, paper, reader) => {
  if (!leaf.frame) return;
  const notes = paper.doc.notes.filter(({ sheet }) => sheet === leaf.sheet.id);
  const known = leaf.page.querySelector<HTMLElement>(":scope > .notes");
  if (!known && !notes.length) return;
  const layer = leaf.over("notes");
  const key = `${leaf.scale} ${leaf.frame.turn} ${JSON.stringify(notes)}`;
  if (drawn.get(layer) !== key) {
    drawn.set(layer, key);
    layer.replaceChildren(...notes.map((note) => draw(leaf, reader, note)));
  }
  for (const node of layer.children as HTMLCollectionOf<HTMLElement>) {
    const id = Number(node.dataset.note);
    node.toggleAttribute("data-held", id === paper.held);
    const [dx, dy] = carried?.id === id ? [carried.dx, carried.dy] : [0, 0];
    node.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : "";
  }
});
/** The areas of those that came with the file. */
addLayer((leaf, paper, reader) => {
  if (!leaf.facts || !leaf.frame) return;
  const gone = new Set(paper.doc.gone.filter(({ source, page }) => source === leaf.sheet.source && page === leaf.sheet.page).map(({ index }) => index));
  const notes = leaf.facts.notes.filter(({ index, kind }) => kinds[kind] && !gone.has(index));
  const known = leaf.page.querySelector<HTMLElement>(":scope > .theirs");
  if (!known && !notes.length) return;
  const layer = leaf.over("theirs");
  const open = theirs.get();
  const key = `${leaf.scale} ${leaf.frame.turn} ${leaf.sheet.source}/${leaf.sheet.page} ${notes.map(({ index }) => index).join()} ${open?.sheet === leaf.sheet.id ? open.note.index : ""}`;
  if (drawn.get(layer) === key) return;
  drawn.set(layer, key);
  layer.replaceChildren(...notes.map((note) => {
    const root = document.createElement("span");
    root.className = "note";
    root.dataset.their = String(note.index);
    root.toggleAttribute("data-held", open?.sheet === leaf.sheet.id && open.note.index === note.index);
    for (const rect of note.rects.length ? note.rects : [note.rect]) {
      const part = document.createElement("i");
      place(part, reader.box(leaf, rect), leaf.scale);
      root.append(part);
    }
    return root;
  }));
});

/** The one under a point. They are under the text, so that it can be selected through them. */
function under(leaf: Leaf, event: PointerEvent): HTMLElement | null {
  const within = (node: Element) => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    return event.clientX >= left - 2 && event.clientX <= right + 2 && event.clientY >= top - 2 && event.clientY <= bottom + 2;
  };
  return [...leaf.page.querySelectorAll<HTMLElement>(":scope > .notes > .note, :scope > .theirs > .note")].findLast((node) => [...node.querySelectorAll("i")].some(within)) ?? null;
}
const closes = (paper: Paper) => { if (paper.held !== null || theirs.get()) hold(paper, null); };
addPress((event, leaf, paper, reader) => {
  if (paper.mode !== "read" || (event.target as Element).closest(".card, a, .field, .number")) return false;
  const node = leaf?.facts ? under(leaf, event) : null;
  if (!node || !leaf) {
    closes(paper);
    return false;
  }
  if (node.dataset.their) {
    const { sheet } = leaf;
    const note = leaf.facts!.notes.find(({ index }) => index === Number(node.dataset.their))!;
    // A press opens it, and a drag selects the text under it.
    const up = (next: PointerEvent) => {
      if (Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > 4 || paper.range) return;
      hold(paper, null);
      theirs.set({ paper, sheet: sheet.id, source: sheet.source, page: sheet.page, note });
      paper.pulse();
    };
    window.addEventListener("pointerup", up, { once: true });
    return false;
  }
  const note = paper.doc.notes.find(({ id }) => id === Number(node.dataset.note));
  if (!note) return false;
  if (note.kind !== "ink" && note.kind !== "comment") {
    window.addEventListener("pointerup", (next) => {
      if (Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) <= 4 && !paper.range) hold(paper, note.id);
    }, { once: true });
    return false;
  }
  event.preventDefault();
  paper.focus();
  hold(paper, note.id);
  const from = reader.point(leaf, event.clientX, event.clientY);
  const move = (next: PointerEvent) => {
    const [dx, dy] = [next.clientX - event.clientX, next.clientY - event.clientY];
    if (!carried && Math.hypot(dx, dy) < 3) return;
    carried = { id: note.id, dx, dy };
    paper.pulse();
  };
  const end = (next: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    if (!carried) return;
    const to = reader.point(leaf, next.clientX, next.clientY);
    const done = () => { carried = null; paper.pulse(); };
    if (next.type === "pointercancel") return done();
    // It stays where it was left until the change comes back.
    void paper.edit({ do: "note", note: moved(note, to[0] - from[0], to[1] - from[1]) }).then(done);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  return true;
});
export const noteName = (kind: string): string => t(`mark.${kind as "highlight"}`);
export const nameOfKind = (kind: number): string => kinds[kind] ?? "text";
