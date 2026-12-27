/**
 * The pages, one under another. Only those near the window exist. Drawn by hand and not by React, because it changes with
 * every pixel that the wheel moves.
 */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend, describeError } from "~/app/backend";
import type { Facts, Rect, Sheet } from "~/app/model";
import type { Paper, Spot, Stage, TextRange } from "~/app/paper";
import { boxToView, frameOf, fromView, type Box, type Frame } from "./geometry";
import { Letters } from "./letters";
import { heightOf, measure, pageAt, placeAt, type Layout } from "./layout";

export interface Leaf {
  sheet: Sheet; index: number;
  /** The whole place of the page, with its number. */
  root: HTMLElement;
  /** The paper. */
  page: HTMLElement;
  /** What is over the picture, by layers. */
  over(layer: string): HTMLElement;
  facts?: Facts;
  frame?: Frame;
  /** Pixels for each point. */
  scale: number;
}
/** Draws one thing over a page. Called again each time that something changes, so it compares before touching. */
export type Layer = (leaf: Leaf, paper: Paper, reader: Reader) => void;
const layers: Layer[] = [];
export const addLayer = (layer: Layer): void => void layers.push(layer);
/** Hears a press on the paper before the text does. True when it is for it. */
export type Press = (event: PointerEvent, leaf: Leaf | undefined, paper: Paper, reader: Reader) => boolean;
const presses: Press[] = [];
export const addPress = (press: Press): void => void presses.push(press);

/** Pixels of a picture. Over it, the page is a little soft and what is seen is asked for apart. */
const MOST = 5e6;
export const LEAST_ZOOM = 0.4;
export const MOST_ZOOM = 6;
const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));
const make = (className: string, name = "div"): HTMLElement => Object.assign(document.createElement(name), { className });

const known = new WeakMap<Facts, Letters>();
export const lettersOf = (facts: Facts): Letters => {
  let letters = known.get(facts);
  if (!letters) known.set(facts, (letters = new Letters(facts)));
  return letters;
};
export const place = (element: HTMLElement, { x, y, w, h }: Box, scale: number): void => {
  Object.assign(element.style, { left: `${x * scale}px`, top: `${y * scale}px`, width: `${w * scale}px`, height: `${h * scale}px` });
};
export const inOrder = (paper: Paper, a: Spot, b: Spot): TextRange =>
  (paper.indexOf(a.sheet) - paper.indexOf(b.sheet) || a.at - b.at) <= 0 ? { from: a, to: b } : { from: b, to: a };

export class Reader implements Stage {
  readonly paper: Paper;
  readonly scroll = make("scroll");
  layout: Layout;
  private readonly column = make("column");
  private readonly leaves = new Map<number, Leaf>();
  private readonly pictures = new Map<number, Picture>();
  private readonly watch: ResizeObserver;
  private readonly moved = new Set<() => void>();
  private sheets: readonly Sheet[] = [];
  private zoom: number;
  private frame = 0;
  private settle = 0;
  private anchor: Spot | null = null;
  private pressed: { x: number; y: number; at: number; count: number } = { x: 0, y: 0, at: 0, count: 0 };
  private rolling = 0;

  private readonly farther: () => void;

  /** `farther`: seen from so far that it is the table. */
  constructor(paper: Paper, host: HTMLElement, farther: () => void) {
    this.paper = paper;
    this.farther = farther;
    this.zoom = paper.zoom;
    this.scroll.tabIndex = 0;
    this.scroll.setAttribute("aria-label", t("read.document"));
    this.scroll.setAttribute("role", "document");
    this.scroll.append(this.column);
    host.append(this.scroll);
    this.layout = measure(paper.sheets, host.clientWidth, host.clientHeight, paper.zoom);
    this.arrange();
    this.restore();
    this.scroll.addEventListener("scroll", () => this.scrolled(), { passive: true });
    this.scroll.addEventListener("pointerdown", (event) => this.down(event));
    this.scroll.addEventListener("pointermove", (event) => this.hover(event));
    this.scroll.addEventListener("wheel", (event) => this.wheel(event), { passive: false });
    this.scroll.addEventListener("keydown", (event) => this.key(event));
    this.watch = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = this.scroll;
      if (!clientWidth || (clientWidth === this.layout.W && clientHeight === this.layout.H)) return;
      this.arrange();
      this.restore();
      paper.pulse();
    });
    this.watch.observe(this.scroll);
    paper.stage = this;
  }
  get width(): number { return this.layout.col; }
  destroy(): void {
    this.watch.disconnect();
    clearTimeout(this.settle);
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.rolling);
    this.pictures.forEach((picture) => picture.stop());
    this.scroll.remove();
    if (this.paper.stage === this) this.paper.stage = null;
  }
  /** Called with each movement, for what goes with the pages and is not one. */
  onMove(listener: () => void): () => void {
    this.moved.add(listener);
    return () => void this.moved.delete(listener);
  }
  focus(): void { this.scroll.focus({ preventScroll: true }); }

  // ------------------------------------------------------------ where everything is

  /** Something of the paper changed. */
  update(): void {
    const { paper } = this;
    if (paper.zoom !== this.zoom || paper.sheets !== this.sheets) {
      this.arrange();
      this.restore();
    } else this.paint();
  }
  private arrange(): void {
    const { paper, scroll } = this;
    this.sheets = paper.sheets;
    this.zoom = paper.zoom;
    this.layout = measure(paper.sheets, scroll.clientWidth, scroll.clientHeight, paper.zoom);
    Object.assign(this.column.style, { width: `${this.layout.width}px`, height: `${this.layout.height}px` });
  }
  private restore(): void {
    const { place: was } = this.paper;
    if (was) {
      const found = this.paper.indexOf(was.sheet);
      const index = clamp(0, found >= 0 ? found : was.index, this.sheets.length - 1);
      this.scroll.scrollTop = this.layout.tops[index] + was.part * this.layout.heights[index] + was.over - was.y;
    }
    this.scrolled(true);
  }
  /** The place counted in pages at a height of the window. */
  at(y = 0): number { return placeAt(this.layout, this.scroll.scrollTop + y); }
  goTo(at: number, down?: number): void {
    const { layout } = this;
    const index = clamp(0, Math.floor(at), this.sheets.length - 1);
    const y = heightOf(layout, clamp(0, at, this.sheets.length));
    this.scroll.scrollTop = at - index < 0.012 && down === undefined ? y - 20 : y - layout.H * (down ?? 0.14);
    this.scrolled();
  }
  sees(at: number): boolean {
    const y = heightOf(this.layout, at) - this.scroll.scrollTop;
    return y > 8 && y < this.layout.H - 40;
  }
  scrollBy(pixels: number): void {
    this.scroll.scrollTop += pixels;
    this.scrolled();
  }
  /** What is under a point of the window stays under it. Without one, what is read. */
  zoomTo(zoom: number, x = this.layout.W / 2, y = this.layout.H * 0.38): void {
    const { paper, scroll } = this;
    // Further away there is nothing to read, and all of them are seen at once.
    if (zoom < LEAST_ZOOM && paper.zoom === LEAST_ZOOM) return this.farther();
    const next = clamp(LEAST_ZOOM, zoom, MOST_ZOOM);
    if (next === paper.zoom) return;
    const at = this.at(y);
    const part = (scroll.scrollLeft + x - this.layout.x) / this.layout.col;
    paper.zoom = next;
    this.arrange();
    scroll.scrollTop = heightOf(this.layout, at) - y;
    scroll.scrollLeft = this.layout.x + part * this.layout.col - x;
    this.scrolled(true);
    paper.pulse();
  }
  private wheel(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    if (event.buttons || !event.deltaY) return;
    const { left, top } = this.scroll.getBoundingClientRect();
    const by = clamp(-120, event.deltaMode ? event.deltaY * 33 : event.deltaY, 120);
    this.zoomTo(this.paper.zoom * Math.exp(-by * 0.0016), event.clientX - left, event.clientY - top);
  }

  // ------------------------------------------------------------ pages on screen

  private scrolled(now = false): void {
    const { scroll, layout, paper } = this;
    const { scrollTop } = scroll;
    const index = pageAt(layout, scrollTop);
    const within = scrollTop - layout.tops[index];
    const part = clamp(0, within / layout.heights[index], 1);
    paper.place = { sheet: this.sheets[index].id, index, part, over: within - part * layout.heights[index], y: 0 };
    const read = scrollTop + layout.H >= scroll.scrollHeight - 1 && scrollTop > 0 ? this.sheets.length - 1 : pageAt(layout, scrollTop + layout.H * 0.38);
    this.mount(now);
    this.moved.forEach((listener) => listener());
    if (read !== paper.now) {
      paper.now = read;
      paper.pulse();
    } else this.paint();
  }
  private mount(now: boolean): void {
    const { layout, sheets, leaves } = this;
    const { scrollTop } = this.scroll;
    const [from, to] = [scrollTop - layout.H * 0.7, scrollTop + layout.H * 1.7];
    const keep = new Set<number>();
    for (let index = Math.max(0, pageAt(layout, from)); index < sheets.length && layout.tops[index] < to; index += 1) keep.add(sheets[index].id);
    for (const [id, leaf] of leaves) {
      // A field that is being filled in, or a note half written, stays until it is left.
      if (keep.has(id) && this.paper.indexOf(id) >= 0) continue;
      if (this.paper.indexOf(id) >= 0 && leaf.root.contains(document.activeElement)) continue;
      this.pictures.get(id)?.stop();
      this.pictures.delete(id);
      leaf.root.remove();
      leaves.delete(id);
    }
    for (const id of keep) {
      const index = this.paper.indexOf(id);
      if (!leaves.has(id)) leaves.set(id, this.leaf(sheets[index], index));
    }
    for (const [id, leaf] of leaves) {
      const index = this.paper.indexOf(id);
      const sheet = sheets[index];
      const [x, y, w, h] = [layout.lefts[index], layout.tops[index], layout.widths[index], layout.heights[index]];
      const where = `${x} ${y} ${w} ${h}`;
      leaf.index = index;
      if (leaf.sheet !== sheet) {
        leaf.sheet = sheet;
        leaf.frame = undefined;
      }
      leaf.scale = w / sheet.w;
      if (leaf.root.dataset.where !== where) {
        leaf.root.dataset.where = where;
        Object.assign(leaf.root.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
        leaf.root.querySelector(".number")!.textContent = String(index + 1);
        leaf.root.setAttribute("aria-label", t("read.pageOf", { at: index + 1 }));
      }
    }
    // Asked for at once when the page is new here, and after a moment while it moves or changes its size.
    clearTimeout(this.settle);
    if (now) this.draw(false);
    else if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(false); });
    this.settle = window.setTimeout(() => this.draw(true), 140);
  }
  private leaf(sheet: Sheet, index: number): Leaf {
    const [root, number, page] = [make("leaf", "section"), make("number", "button"), make("page")];
    Object.assign(number, { type: "button", tabIndex: -1 });
    number.dataset.sheet = String(sheet.id);
    const side = make("side");
    side.append(number);
    root.append(side, page);
    // In the order of the pages, which is how they are heard.
    const next = [...this.leaves.values()].filter((leaf) => leaf.index > index).sort((a, b) => a.index - b.index)[0];
    if (next) next.root.before(root);
    else this.column.append(root);
    const overs = new Map<string, HTMLElement>();
    const over = (layer: string): HTMLElement => {
      let element = overs.get(layer);
      if (!element) {
        overs.set(layer, (element = make(`over ${layer}`)));
        page.append(element);
      }
      return element;
    };
    this.pictures.set(sheet.id, new Picture(page));
    return { sheet, index, root, page, over, scale: 1 };
  }
  /** `still`: nothing moves any more, so it is worth to ask for what is only seen from near. */
  private draw(still: boolean): void {
    const { layout, scroll, paper } = this;
    const ratio = devicePixelRatio;
    for (const [id, leaf] of this.leaves) {
      const picture = this.pictures.get(id)!;
      const [w, h] = [layout.widths[leaf.index], layout.heights[leaf.index]];
      const whole = Math.round(w * ratio);
      const most = Math.round(Math.sqrt((MOST * w) / h));
      const width = Math.min(whole, most);
      const stamp = `${leaf.sheet.turn}-${paper.doc.gone.filter(({ source, page }) => source === leaf.sheet.source && page === leaf.sheet.page).map(({ index }) => index).join(".")}`;
      // While the size changes the picture that there is grows with the page.
      if (!picture.src || still || picture.stamp !== stamp) picture.show(backend.picture(paper.id, id, width, stamp), stamp);
      if (whole <= most || !still) {
        if (whole <= most) picture.hide();
        continue;
      }
      const left = clamp(0, scroll.scrollLeft - layout.lefts[leaf.index], w);
      const top = clamp(0, scroll.scrollTop - layout.tops[leaf.index], h);
      const right = clamp(0, scroll.scrollLeft + layout.W - layout.lefts[leaf.index], w);
      const bottom = clamp(0, scroll.scrollTop + layout.H - layout.tops[leaf.index], h);
      if (right - left < 1 || bottom - top < 1) {
        picture.hide();
        continue;
      }
      const part = [left, top, right - left, bottom - top].map((value) => Math.round(value * ratio));
      picture.detail(backend.picture(paper.id, id, whole, stamp, part), { x: part[0] / ratio / w, y: part[1] / ratio / h, w: part[2] / ratio / w, h: part[3] / ratio / h });
    }
  }
  private paint(): void {
    const { paper } = this;
    for (const leaf of this.leaves.values()) {
      leaf.root.toggleAttribute("data-now", leaf.index === paper.now);
      leaf.root.toggleAttribute("data-chosen", paper.chosen.includes(leaf.sheet.id));
      // A page whose text was just recognised has the shape that it had, which serves until its new letters come.
      const facts = paper.facts(leaf.sheet) ?? leaf.facts;
      if (facts && (leaf.facts !== facts || !leaf.frame)) {
        leaf.facts = facts;
        leaf.frame = frameOf(facts, leaf.sheet);
      }
      layers.forEach((layer) => layer(leaf, paper, this));
    }
  }
  /** Those that are on screen now. */
  get shown(): Leaf[] { return [...this.leaves.values()]; }
  /** The page at a height of the window, or the nearest one. */
  under(y: number): Leaf | undefined {
    const { top } = this.scroll.getBoundingClientRect();
    const down = y - top + this.scroll.scrollTop;
    const { layout } = this;
    let index = pageAt(layout, down);
    // In the gap, the one that is nearer.
    if (down > layout.tops[index] + layout.heights[index] && index + 1 < this.sheets.length && layout.tops[index + 1] - down < down - layout.tops[index] - layout.heights[index]) index += 1;
    return this.leaves.get(this.sheets[index].id);
  }
  /** A point of the window, in points of the page. */
  point(leaf: Leaf, x: number, y: number): [number, number] {
    const { left, top } = leaf.page.getBoundingClientRect();
    return fromView([(x - left) / leaf.scale, (y - top) / leaf.scale], leaf.frame!);
  }
  box(leaf: Leaf, rect: Rect): Box { return boxToView(rect, leaf.frame!); }

  // ------------------------------------------------------------ selecting text

  private spot(x: number, y: number): (Spot & { on: boolean; letter: number; letters: Letters }) | null {
    const leaf = this.under(y);
    if (!leaf?.facts || !leaf.frame) return null;
    const letters = lettersOf(leaf.facts);
    const near = letters.near(this.point(leaf, x, y));
    return near && { sheet: leaf.sheet.id, at: near.at, on: near.on, letter: near.letter, letters };
  }
  select(range: TextRange | null): void {
    this.paper.range = range && (range.from.sheet !== range.to.sheet || range.from.at !== range.to.at) ? range : null;
    this.paper.pulse();
  }
  private down(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target as Element;
    const leaf = [...this.leaves.values()].find(({ root }) => root.contains(target));
    if (presses.some((press) => press(event, leaf, this.paper, this))) return;
    if (target.closest("a, button, input, textarea, select, label") || (event.offsetX > this.scroll.clientWidth && target === this.scroll)) return;
    if (document.activeElement !== this.scroll) this.focus();
    const spot = leaf ? this.spot(event.clientX, event.clientY) : null;
    const near = Math.hypot(event.clientX - this.pressed.x, event.clientY - this.pressed.y) < 5 && event.timeStamp - this.pressed.at < 450;
    this.pressed = { x: event.clientX, y: event.clientY, at: event.timeStamp, count: near ? (this.pressed.count % 3) + 1 : 1 };
    event.preventDefault();
    if (!spot) return this.select(null);
    const { count } = this.pressed;
    const whole = (at: { sheet: number; letter: number; letters: Letters }): TextRange => {
      const [from, to] = count === 2 ? at.letters.word(at.letter) : at.letters.line(at.letter);
      return { from: { sheet: at.sheet, at: from }, to: { sheet: at.sheet, at: to } };
    };
    const plain = ({ sheet, at }: Spot): Spot => ({ sheet, at });
    let start: TextRange;
    if (count > 1 && spot.on) this.select((start = whole(spot)));
    else if (event.shiftKey && this.anchor && this.paper.indexOf(this.anchor.sheet) >= 0) {
      start = { from: this.anchor, to: this.anchor };
      this.select(inOrder(this.paper, this.anchor, plain(spot)));
    } else {
      start = { from: plain(spot), to: plain(spot) };
      this.select(null);
      // Out of the text a press only takes the selection off.
      if (!spot.on) this.anchor = null;
    }
    this.anchor = start.from;
    let last = event;
    const reach = () => {
      const now = this.spot(last.clientX, last.clientY);
      if (!now) return;
      const to = count > 1 ? whole(now) : { from: plain(now), to: plain(now) };
      const [a, b] = [inOrder(this.paper, start.from, to.from), inOrder(this.paper, start.to, to.to)];
      this.select({ from: a.from, to: b.to });
    };
    const roll = () => {
      const { top, bottom } = this.scroll.getBoundingClientRect();
      const by = last.clientY < top + 12 ? last.clientY - top - 12 : last.clientY > bottom - 12 ? last.clientY - bottom + 12 : 0;
      if (by) {
        this.scrollBy(clamp(-40, by / 2, 40));
        reach();
      }
      this.rolling = requestAnimationFrame(roll);
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      if (last === event && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 3) return;
      if (last === event) this.rolling = requestAnimationFrame(roll);
      last = next;
      reach();
    };
    const end = () => {
      cancelAnimationFrame(this.rolling);
      this.scroll.removeEventListener("pointermove", move);
      this.scroll.removeEventListener("lostpointercapture", end);
    };
    this.scroll.setPointerCapture(event.pointerId);
    this.scroll.addEventListener("pointermove", move);
    this.scroll.addEventListener("lostpointercapture", end);
  }
  private hover(event: PointerEvent): void {
    if (event.buttons || this.paper.mode === "sign") return;
    const over = (event.target as Element).closest(".page") ? this.spot(event.clientX, event.clientY) : null;
    this.scroll.toggleAttribute("data-text", over?.on ?? false);
  }

  // ------------------------------------------------------------ the keyboard

  private key(event: KeyboardEvent): void {
    if (event.target !== this.scroll || event.altKey) return;
    const { H } = this.layout;
    const { now } = this.paper;
    if (event.ctrlKey && !/^(Home|End)$/.test(event.key)) return;
    const by = { ArrowDown: 64, ArrowUp: -64, PageDown: H - 60, PageUp: 60 - H, " ": event.shiftKey ? 60 - H : H - 60 }[event.key];
    if (by !== undefined) this.scrollBy(by);
    else if (event.key === "Home") this.scrollBy(-1e9);
    else if (event.key === "End") this.scrollBy(1e9);
    else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      // A page seen big moves inside the window first.
      const side = event.key === "ArrowRight" ? 1 : -1;
      if (this.layout.width > this.layout.W) this.scroll.scrollLeft += side * 64;
      else this.goTo(clamp(0, now + side, this.sheets.length - 1));
    } else return;
    event.preventDefault();
  }
}

/** The picture of a page. The one that there is stays until the next one is ready, so nothing goes white. */
class Picture {
  src = "";
  stamp = "";
  private wanted = "";
  private image: HTMLImageElement | null = null;
  private near: HTMLImageElement | null = null;
  private nearWanted = "";
  private readonly page: HTMLElement;
  constructor(page: HTMLElement) { this.page = page; }

  show(src: string, stamp: string): void {
    if (this.wanted === src) return;
    this.wanted = src;
    this.stamp = stamp;
    this.src = src;
    void this.load(src).then((image) => {
      if (this.wanted !== src) return;
      image.className = "picture";
      if (this.image) this.image.replaceWith(image);
      else this.page.prepend(image);
      this.image = image;
      this.page.dataset.ready = "";
    }, () => {
      if (this.wanted !== src) return;
      this.wanted = this.src = "";
      if (!this.image) this.page.dataset.failed = t("read.failed");
    });
  }
  /** A part of the page, with all its pixels. `box` is in parts of the page, so it grows with it until the next one comes. */
  detail(src: string, box: Box): void {
    if (this.nearWanted === src) return;
    this.nearWanted = src;
    void this.load(src).then((image) => {
      if (this.nearWanted !== src) return;
      image.className = "picture near";
      Object.assign(image.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` });
      this.near?.remove();
      this.near = image;
      if (this.image) this.image.after(image);
      else this.page.prepend(image);
    }, () => { if (this.nearWanted === src) this.nearWanted = ""; });
  }
  hide(): void {
    this.nearWanted = "";
    this.near?.remove();
    this.near = null;
  }
  stop(): void { this.wanted = this.nearWanted = ""; }
  private async load(src: string): Promise<HTMLImageElement> {
    const image = new Image();
    image.alt = "";
    image.draggable = false;
    image.src = src;
    await image.decode();
    return image;
  }
}

// ---------------------------------------------------------------- the text that is selected

/** More than this takes long to read, and no program takes it well when it is pasted. */
const COPIED = 2000;
export async function selectedText(paper: Paper, range = paper.range): Promise<string> {
  if (!range) return "";
  const [first, last] = [paper.indexOf(range.from.sheet), paper.indexOf(range.to.sheet)];
  if (last - first > COPIED) throw new Error(t("read.tooMuch"));
  const parts: string[] = [];
  for (let index = first; index <= last; index += 1) parts.push(part(paper, await paper.read(paper.sheets[index]), index, first, last, range));
  return parts.join("\n");
}
const part = (paper: Paper, facts: Facts, index: number, first: number, last: number, { from, to }: TextRange): string => {
  void paper;
  return lettersOf(facts).text(index === first ? from.at : 0, index === last ? to.at : undefined);
};
/** The same without waiting. Null when a page has not been read yet. */
export function textNow(paper: Paper): string | null {
  const { range } = paper;
  if (!range) return "";
  const [first, last] = [paper.indexOf(range.from.sheet), paper.indexOf(range.to.sheet)];
  if (last - first > 40) return null;
  const parts: string[] = [];
  for (let index = first; index <= last; index += 1) {
    const facts = paper.facts(paper.sheets[index]);
    if (!facts) return null;
    parts.push(part(paper, facts, index, first, last, range));
  }
  return parts.join("\n");
}
/** The clipboard of the browser is only at hand inside the event, so a long text goes the other way. */
export function onCopy(event: ClipboardEvent, paper: Paper): void {
  event.preventDefault();
  if (!paper.may.copy) return void notify({ tone: "error", document: paper.key, tag: "copy", text: t("why.copy") });
  const text = textNow(paper);
  if (text !== null) return event.clipboardData!.setData("text/plain", text);
  void selectedText(paper).then((late) => navigator.clipboard.writeText(late)).catch((error: unknown) => notify({ tone: "error", document: paper.key, tag: "copy", text: error instanceof Error ? error.message : describeError(error) }));
}
