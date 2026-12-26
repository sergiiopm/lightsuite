/** The live slide: it shows the current one, and its shapes are taken, placed and written on it. */
import { t, type MessageKey } from "@/app/i18n";
import { notify } from "@/app/messages";
import { holdKeys } from "@/app/hold";
import { sameShape, type Deck } from "~/app/deck";
import { plain, type Cell, type Coat, type Dress, type Edit, type End, type Picked, type Run, type ShapeInfo, type Shift, type Styled, type TableChange } from "~/app/model";
import { dressBlock } from "~/format/apply";
import { freshStyles, knownStyles } from "~/format/styles";
import "~/table/locales";
import { beside, cellAt, edgesOf, next, placeOf, seenAt, textOf, type CellPlace, type Entry, type Way } from "./cells";
import { Picture } from "./drawing";
import { openPlace, openThing } from "~/looks/stage";
import { atEdge } from "~/zoom/edge";
import { removePicture } from "~/looks/pictures";
import { growth } from "./fit";
import {
  EMU, boundsOf, centre, endsOf, isStill, nearest, resized, shiftTo, snap, together, turn, turnedTo, within, type Bounds, type Box, type Guide, type Handle, type Point,
  familyOf,
} from "./places";
import { LINES, isLine, sizeOf, wayOf, type Drawing } from "~/shapes/list";
import { isTool, writeIn, type Reach, type Writer } from "./text";

const squeeze = (text: string) => text.replace(/[\s\u200b]+/g, "");
const HANDLES: readonly Handle[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
/** Pixels of the window. */
const NEAR = 6;
const JOIN = 14;
const EMPTY = "\u200b";

/** How narrow a column can be made and how low a row, in pixels of the slide. */
const LEAST = 16;
/** What cannot be written here yet, by what it is. */
const CLOSED: Record<string, MessageKey> = { chart: "tables.closedChart", diagram: "tables.closedDiagram" };
interface Into { at?: Pick<MouseEvent, "clientX" | "clientY">; /** What was selected in it. */ reach?: Reach; cell?: Cell; entry?: Entry }
interface Drag { move(by: Point, event: PointerEvent): void; end(moved: boolean, event: PointerEvent): void; cancel(): void }

export class Live {
  readonly element = document.createElement("div");
  private readonly picture: Picture;
  /** Frames, handles and guides, over the slide. */
  private readonly over = document.createElement("div");
  private readonly holes = document.createElement("div");
  private readonly marks = document.createElement("div");
  private readonly guides = document.createElement("div");
  private turn = 0;
  private done = 0;
  private asked = "";
  /** The slide that is drawn, which may still be the one before. */
  private shown = 0;
  writer: Writer | null = null;
  /** Another drawing of the text that is being written. */
  private rewrite: (() => Promise<void>) | null = null;
  /** The cell that is being written. */
  private inCell: Cell | null = null;
  /** The last text sent, until the engine has it. */
  private leaving: Promise<unknown> | null = null;
  /** Taller by this much while it is written. */
  private grown = 0;
  private stopDrag: (() => void) | null = null;
  /** Changes on their way. Until they are drawn nobody knows from where a drag starts. */
  private sending = 0;
  private drawn = "";
  /** What the pointer did meanwhile. */
  private late: PointerEvent[] = [];
  /** Ends the wait of the keys for them. */
  private caught: (() => void) | null = null;
  /** Where the taken shapes are while a drag goes on. */
  private going: Map<string, Box> | null = null;
  private goingEnds: [End, End] | null = null;
  /** A box of text just made. If nothing is written in it, it goes. */
  private fresh: { shape: Picked; revision: number } | null = null;

  constructor(readonly deck: Deck, private readonly label: string, private readonly onFail: (failed: boolean) => void) {
    this.picture = new Picture(deck.size);
    this.picture.onScale = () => this.outline();
    this.element.className = "live";
    this.element.tabIndex = 0;
    this.element.setAttribute("role", "group");
    this.element.setAttribute("aria-label", label);
    this.over.className = "over";
    this.over.append(this.holes, this.marks, this.guides);
    this.element.append(this.picture.host, this.over);
    // Who gives the focus back knows the slide, and not the text inside of it.
    this.picture.host.focus = () => this.focus();
    this.element.addEventListener("pointerdown", (event) => {
      if (this.isReady && !this.late.length) return this.down(event);
      event.preventDefault();
      this.element.setPointerCapture(event.pointerId);
      this.late.push(event);
      this.wait();
    });
    for (const type of ["pointermove", "pointerup", "pointercancel"] as const) this.element.addEventListener(type, (event) => {
      if (!this.late.length || !event.isTrusted) return;
      if (type === "pointermove" && this.late.at(-1)!.type === type) this.late.pop();
      this.late.push(event);
      event.stopImmediatePropagation();
    });
    this.element.addEventListener("dblclick", (event) => {
      const leaf = this.leafAt(event);
      if (leaf) void this.write(leaf, { at: event });
    });
    this.element.addEventListener("keydown", (event) => this.key(event));
    // A letter that waited is repeated as this.
    this.element.addEventListener("keypress", (event) => {
      if (!event.isTrusted && !this.writer && this.letter(event.key)) event.preventDefault();
    });
    document.addEventListener("focusin", this.away);
    deck.canvas = this;
  }

  // ---------------------------------------------------------------- shapes

  private get shapes(): readonly ShapeInfo[] {
    return this.shown === this.deck.current ? this.deck.shapes : [];
  }
  private info(shape: Picked): ShapeInfo | undefined {
    return this.shapes.find((item) => sameShape(item, shape));
  }
  private node(shape: Picked): HTMLElement | null {
    return this.picture.root.querySelector(`.s[data-id="${shape.id}"][data-nth="${shape.nth}"]`);
  }
  private tableOf(shape: Picked): HTMLTableElement | null {
    return this.node(shape)?.querySelector("table") ?? null;
  }
  get cell(): CellPlace | null {
    const table = this.inCell && this.deck.picked && this.tableOf(this.deck.picked);
    const cell = table && seenAt(table, this.inCell!);
    return cell ? placeOf(table, cell) : null;
  }
  private get isReady(): boolean {
    const { deck } = this;
    return !this.sending && (this.writer !== null || this.drawn === `${deck.current}/${deck.slide?.rev}`);
  }
  /** What the pointer did while there was something on its way, now that it is drawn. */
  private catchUp(): void {
    this.replay();
    if (!this.late.length) this.caught?.();
  }
  /** What is typed after a press that waits is for what it will take. */
  private wait(): void {
    if (this.caught) return;
    const release = holdKeys();
    const timer = window.setTimeout(() => this.caught?.(), 3000);
    this.caught = () => {
      this.caught = null;
      clearTimeout(timer);
      release(true);
    };
  }
  private replay(): void {
    while (this.late.length && this.isReady) {
      const event = this.late.shift()!;
      if (event.type === "pointerdown") this.down(event);
      else this.element.dispatchEvent(new PointerEvent(event.type, event));
    }
  }
  /** What is under the pointer now, also inside of the slide. */
  private hit({ clientX, clientY }: MouseEvent): Element | null {
    const found = document.elementFromPoint(clientX, clientY);
    return found === this.picture.host ? this.picture.root.elementFromPoint(clientX, clientY) : found;
  }
  /** The shape under the pointer, the innermost one. */
  private leafAt(event: MouseEvent): ShapeInfo | null {
    const found = this.hit(event)?.closest<HTMLElement>("[data-id]");
    return (found && this.info({ id: Number(found.dataset.id), nth: Number(found.dataset.nth) })) ?? null;
  }
  /** The group around everything it is in. */
  private topOf(shape: ShapeInfo): ShapeInfo {
    for (let at = this.shapes.indexOf(shape); at >= 0; at--) if (this.shapes[at].depth === 0) return this.shapes[at];
    return shape;
  }
  /** The shape and all it holds. */
  private family(shape: ShapeInfo): ShapeInfo[] {
    return familyOf(this.shapes, shape);
  }
  private get taken(): ShapeInfo[] {
    return this.shown === this.deck.current ? this.deck.taken : [];
  }
  private boxOf(shape: ShapeInfo): Box {
    const going = this.going?.get(`${shape.id}/${shape.nth}`);
    // Rows are as tall as their text, whatever the file says.
    const rows = !going && shape.kind === "table" ? (this.tableOf(shape)?.offsetHeight ?? 0) * EMU : 0;
    if (rows) return { ...shape, h: rows };
    const box = going ?? shape;
    return this.writer && this.grown && this.deck.picked && sameShape(this.deck.picked, shape) ? { ...box, ...this.growing(shape, box) } : box;
  }
  private get slideBounds(): Bounds {
    const [w, h] = this.deck.size;
    return [0, 0, w * EMU, h * EMU];
  }
  /** Pixels of the window for each unit of the file. */
  private get zoom(): number {
    return this.picture.scale / EMU;
  }
  private pointOf(event: MouseEvent): Point {
    const { left, top } = this.picture.host.getBoundingClientRect();
    return [(event.clientX - left) / this.zoom, (event.clientY - top) / this.zoom];
  }

  // ---------------------------------------------------------------- drawing

  /** Brings the drawing to the current slide. Called after anything changes. */
  update(): void {
    const { deck } = this;
    const { current: id, slide } = deck;
    this.element.toggleAttribute("data-drawing", deck.drawing !== null);
    const asked = `${id}/${slide?.rev}`;
    if (asked === this.asked) return this.outline();
    this.asked = asked;
    if (this.writer) return;
    const turned = (this.turn += 1);
    Promise.all([deck.draw(id), deck.map(id)]).then(([html, shapes]) => {
      // A newer one may have come first. An older one of the same slide is still news.
      if (turned < this.done || deck.current !== id) return;
      // It waits for the hand, or for the text.
      if (this.writer || this.stopDrag) return void (this.asked = "");
      this.done = turned;
      this.drawn = asked;
      this.picture.set(html);
      this.shown = id;
      deck.drew(shapes);
      this.element.dataset.slide = String(id);
      this.element.dataset.rev = String(slide?.rev);
      this.onFail(false);
      const still = deck.chosen.filter((shape) => this.info(shape));
      if (still.length !== deck.chosen.length) deck.pick(still);
      this.outline();
      // For what is painted over its letters.
      this.element.dispatchEvent(new Event("drawn", { bubbles: true }));
      this.catchUp();
    }, () => { if (deck.current === id) { this.drawn = asked; this.onFail(true); this.catchUp(); } });
  }
  /** Back to what the engine says. */
  private redraw(): void {
    this.going = null;
    this.goingEnds = null;
    this.picture.restore();
    this.asked = "";
    this.update();
  }

  private place(node: HTMLElement, { x, y, w, h, rot }: Box): void {
    const { zoom } = this;
    node.style.cssText += `;left:${x * zoom}px;top:${y * zoom}px;width:${w * zoom}px;height:${h * zoom}px;transform:${rot ? `rotate(${rot}deg)` : "none"}`;
  }
  private outline(): void {
    const { taken, zoom } = this;
    const writing = this.writer !== null;
    // Places that wait for a text. On slides of a script the script asks for it.
    const empty = this.deck.scripted ? [] : this.shapes.filter((shape) => shape.empty !== null && !(writing && this.deck.picked && sameShape(shape, this.deck.picked)));
    this.holes.replaceChildren(...empty.map((shape) => {
      const hole = document.createElement("div");
      hole.className = "hole";
      hole.dataset.id = String(shape.id);
      hole.dataset.nth = String(shape.nth);
      hole.textContent = shape.empty || t(/^(pic|clipArt)$/.test(shape.placeholder ?? "") ? "pictures.insert" : /^(title|ctrTitle)$/.test(shape.placeholder ?? "") ? "stage.emptyTitle" : "stage.emptyText");
      this.place(hole, this.boxOf(shape));
      return hole;
    }));
    const marks: HTMLElement[] = [];
    const frame = (box: Box, className: string) => {
      const node = document.createElement("div");
      node.className = className;
      this.place(node, box);
      marks.push(node);
      return node;
    };
    const handle = (parent: HTMLElement | null, name: string, [x, y]: Point, cursor: string) => {
      const node = document.createElement("i");
      node.dataset.handle = name;
      node.style.cursor = cursor;
      if (parent) {
        node.style.left = `${x}%`;
        node.style.top = `${y}%`;
        parent.append(node);
      } else {
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
        marks.push(node);
      }
    };
    const handles = (node: HTMLElement, box: Box) => {
      for (const [hx, hy] of HANDLES) {
        // On a small one there is only room for the corners.
        if ((!hx && box.w * zoom < 40) || (!hy && box.h * zoom < 40)) continue;
        const angle = ((Math.atan2(hy, hx) * 180) / Math.PI + box.rot + 360) % 180;
        handle(node, `${hx},${hy}`, [(hx + 1) * 50, (hy + 1) * 50], ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.round(angle / 45) % 4]);
      }
    };
    const [one] = taken;
    if (taken.length === 1 && one.line && !writing) {
      const ends = this.goingEnds ?? endsOf({ ...one, ...this.boxOf(one) });
      ends.forEach(({ x, y }, index) => handle(null, `end${index}`, [x * zoom, y * zoom], "crosshair"));
    } else if (taken.length === 1) {
      const box = this.boxOf(one);
      if (one.kind === "table" && one.resizes && !this.going) this.edges(one, box, marks);
      const node = frame(box, "frame");
      node.toggleAttribute("data-writing", writing);
      if (!writing && one.resizes) handles(node, box);
      if (!writing && one.turns) handle(node, "turn", [50, 0], "grab");
    } else if (taken.length) {
      for (const shape of taken) frame(this.boxOf(shape), "frame frame-thin");
      const [l, top, r, b] = together(taken.map((shape) => boundsOf(this.boxOf(shape))));
      const all = { x: l, y: top, w: r - l, h: b - top, rot: 0 };
      const node = frame(all, "frame frame-all");
      if (taken.every(({ resizes }) => resizes)) handles(node, all);
    }
    this.marks.replaceChildren(...marks);
    this.element.toggleAttribute("data-chosen", taken.length > 0);
    this.element.setAttribute("aria-label", taken.length ? `${this.label}. ${taken.map(({ name }) => name).join(", ")}` : this.label);
  }
  /** What is dragged to give a table other columns and rows. */
  private edges(shape: ShapeInfo, { x, y, w, h }: Box, marks: HTMLElement[]): void {
    const table = this.tableOf(shape);
    if (!table) return;
    const { zoom } = this;
    const { columns, rows } = edgesOf(table);
    const strip = (name: string, left: number, top: number, wide: number, tall: number) => {
      const node = document.createElement("b");
      node.dataset.edge = name;
      node.style.cssText = `left:${left}px;top:${top}px;width:${wide}px;height:${tall}px`;
      marks.push(node);
    };
    rows.forEach((at, index) => strip(`row,${index}`, x * zoom, (y + at * EMU) * zoom - 3, w * zoom, 6));
    columns.forEach((at, index) => strip(`column,${index}`, (x + at * EMU) * zoom - 3, y * zoom, 6, h * zoom));
  }
  private guide(guides: readonly Guide[], points: readonly Point[] = []): void {
    const { zoom } = this;
    this.guides.replaceChildren(...guides.map(({ at, from, to, across }) => {
      const line = document.createElement("div");
      line.className = "guide";
      line.style.cssText = across ? `left:${from * zoom}px;top:${at * zoom}px;width:${(to - from) * zoom}px;height:1px` : `left:${at * zoom}px;top:${from * zoom}px;width:1px;height:${(to - from) * zoom}px`;
      return line;
    }), ...points.map(([x, y]) => {
      const dot = document.createElement("div");
      dot.className = "site";
      dot.style.cssText = `left:${x * zoom}px;top:${y * zoom}px`;
      return dot;
    }));
  }

  // ---------------------------------------------------------------- dragging

  private drag(event: PointerEvent, { move, end, cancel }: Drag): void {
    const { element } = this;
    let moved = false;
    // Of the slide, which may move or change its size under the hand.
    const from = this.pointOf(event);
    const onMove = (now: PointerEvent) => {
      if (now.pointerId !== event.pointerId) return;
      const to = this.pointOf(now);
      const by: Point = [to[0] - from[0], to[1] - from[1]];
      if (!moved && Math.hypot(...by) * this.zoom < 4) return;
      if (!moved && !element.hasPointerCapture(event.pointerId) && now.isTrusted) element.setPointerCapture(event.pointerId);
      moved = true;
      move(by, now);
      edge.follow(now, () => onMove(now));
    };
    const edge = atEdge(element);
    const stop = () => {
      edge.stop();
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onCancel);
      this.stopDrag = null;
      this.guide([]);
    };
    const onUp = (now: PointerEvent) => {
      if (now.pointerId !== event.pointerId) return;
      stop();
      end(moved, now);
      if (!this.asked) this.update();
    };
    const onCancel = () => {
      stop();
      cancel();
    };
    this.stopDrag = onCancel;
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointercancel", onCancel);
  }
  /** Sends a change. Until it is drawn, the page keeps showing what the hand left. */
  private send(edit: Edit, merge = false): Promise<boolean> {
    this.sending += 1;
    return this.deck.edit(edit, merge).then((done) => {
      this.sending -= 1;
      this.going = null;
      this.goingEnds = null;
      if (!done) this.redraw();
      this.catchUp();
      return done;
    });
  }

  private down(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary || this.stopDrag) return;
    if (this.writer) {
      if (event.composedPath().some((node) => node instanceof HTMLElement && node.isContentEditable)) return;
      this.stop();
    }
    event.preventDefault();
    this.focus();
    const { drawing } = this.deck;
    if (drawing) return this.make(event, drawing);
    const { handle, edge } = (this.hit(event) as HTMLElement | null)?.dataset ?? {};
    if (edge) return this.pullEdge(event, edge);
    if (handle?.startsWith("end")) return this.pullEnd(event, Number(handle.slice(3)) as 0 | 1);
    if (handle === "turn") return this.pullTurn(event);
    if (handle) return this.pull(event, handle.split(",").map(Number) as unknown as Handle);
    const leaf = this.leafAt(event);
    if (leaf) this.take(event, leaf);
    else this.sweep(event);
  }

  private take(event: PointerEvent, leaf: ShapeInfo): void {
    const { deck } = this;
    const top = this.topOf(leaf);
    const has = (shape: Picked) => deck.chosen.some((item) => sameShape(item, shape));
    // Inside a group once something of it was taken.
    const entered = this.taken.some((shape) => shape.depth > 0 && this.topOf(shape) === top);
    const shape = entered ? leaf : top;
    const more = event.shiftKey || event.ctrlKey;
    const already = has(shape);
    const others = entered ? [] : this.taken.filter(({ depth }) => depth === 0);
    if (!already) deck.pick(more ? [...others, shape] : shape);
    this.outline();
    const { taken } = this;
    const start = together(taken.map(boundsOf));
    const parts = taken.flatMap((item) => this.family(item)).map((item) => this.node(item)).filter((node) => node !== null);
    const old = parts.map((node) => node.style.transform);
    const targets = this.targets(taken);
    let by: Point = [0, 0];
    const show = () => {
      const [x, y] = by.map((value) => value / EMU);
      parts.forEach((node, index) => { node.style.transform = `translate(${x}px, ${y}px) ${old[index]}`; });
      this.going = new Map(taken.map((item) => [`${item.id}/${item.nth}`, { ...item, x: item.x + by[0], y: item.y + by[1] }]));
      this.outline();
    };
    this.drag(event, {
      move: ([x, y], now) => {
        // With Shift it goes straight.
        if (now.shiftKey) [x, y] = Math.abs(x) > Math.abs(y) ? [x, 0] : [0, y];
        const moving = start.map((value, index) => value + (index % 2 ? y : x)) as Bounds;
        const { by: more, guides } = now.altKey ? { by: [0, 0] as const, guides: [] } : snap(moving, targets, NEAR / this.zoom, now.shiftKey ? [x ? [0, 1, 2] : [], y ? [0, 1, 2] : []] : undefined);
        by = [x + more[0], y + more[1]];
        this.guide(guides);
        show();
      },
      end: (moved, now) => {
        if (!moved) {
          if (!more && openPlace(deck, this.node(leaf))) return this.outline();
          // As everywhere, a click in a cell writes in it.
          if (!more && leaf === shape && leaf.kind === "table" && leaf.writes) return void this.write(leaf, { at: now });
          if (more) {
            if (already) deck.pick(deck.chosen.filter((item) => !sameShape(item, shape)));
          } else if (already) {
            if (taken.length > 1) deck.pick(shape);
            else if (shape !== leaf) deck.pick(leaf);
            // A second click on the same text goes into it.
            else if (leaf.empty !== null || this.node(leaf)?.querySelector(".t .p")) void this.write(leaf, { at: now });
          } else if (leaf.empty !== null && !deck.scripted) void this.write(leaf, { at: now });
          return this.outline();
        }
        const [dx, dy] = by.map(Math.round);
        if (now.ctrlKey && taken.every(({ copies }) => copies)) void this.send({ type: "copy", slide: deck.current, shapes: [...deck.chosen], dx, dy });
        else if (dx || dy) void this.send({ type: "arrange", slide: deck.current, shapes: taken.map(({ id, nth }) => ({ id, nth, dx, dy })) });
        else this.redraw();
      },
      cancel: () => this.redraw(),
    });
  }
  /** What the rest snaps to: the slide and the shapes that stay. */
  private targets(moving: readonly ShapeInfo[]): Bounds[] {
    const own = new Set(moving.flatMap((shape) => this.family(shape)));
    const inside = moving.some(({ depth }) => depth > 0);
    return [this.slideBounds, ...this.shapes.filter((shape) => !own.has(shape) && !shape.line && (inside ? shape.kind !== "grpSp" : shape.depth === 0)).map(boundsOf)];
  }

  /** From an empty place: takes everything that ends inside. */
  private sweep(event: PointerEvent): void {
    const { deck } = this;
    const more = event.shiftKey || event.ctrlKey;
    const before = more ? [...deck.chosen] : [];
    const from = this.pointOf(event);
    this.drag(event, {
      move: ([x, y]) => {
        const area: Bounds = [Math.min(from[0], from[0] + x), Math.min(from[1], from[1] + y), Math.max(from[0], from[0] + x), Math.max(from[1], from[1] + y)];
        const inside = this.shapes.filter((shape) => {
          const [l, top, r, b] = boundsOf(shape);
          return shape.depth === 0 && l >= area[0] && top >= area[1] && r <= area[2] && b <= area[3];
        });
        deck.pick([...before, ...inside.filter((shape) => !before.some((item) => sameShape(item, shape)))]);
        this.outline();
        const band = document.createElement("div");
        band.className = "band";
        this.place(band, { x: area[0], y: area[1], w: area[2] - area[0], h: area[3] - area[1], rot: 0 });
        this.guides.replaceChildren(band);
      },
      end: (moved) => { if (!moved && !more) deck.pick(null); },
      cancel: () => deck.pick(before),
    });
  }

  // ---------------------------------------------------------------- size and turn

  private latest = 0;
  private drawingNow = false;
  private wanted: (() => Promise<void>) | null = null;
  /** Draws the slide as it would be. Only the last one asked for matters. */
  private preview(edit: () => Edit, after?: () => boolean): void {
    const turned = (this.latest += 1);
    this.wanted = async () => {
      for (let times = 0; times < 2; times++) {
        const html = await this.deck.preview(this.deck.current, edit()).catch(() => null);
        if (html === null || !this.stopDrag || turned < this.latest - 1) return;
        this.picture.root.innerHTML = html;
        this.picture.refit();
        if (!after?.()) return;
      }
    };
    const next = async () => {
      if (this.drawingNow) return;
      this.drawingNow = true;
      while (this.wanted) {
        const work = this.wanted;
        this.wanted = null;
        await work();
      }
      this.drawingNow = false;
    };
    void next();
  }
  /** The boxes that are as tall as their text, once it is laid out at another width. True when one changed. */
  private settle(shapes: readonly ShapeInfo[], boxes: Map<string, Box>): boolean {
    let changed = false;
    for (const shape of shapes) {
      const text = this.node(shape)?.querySelector<HTMLElement>(':scope > .t[data-fit="shape"]');
      const more = text ? growth(text) : 0;
      if (Math.abs(more) < 0.6) continue;
      const key = `${shape.id}/${shape.nth}`;
      const box = boxes.get(key) ?? shape;
      const h = box.h + more * EMU;
      const [mx, my] = turn([0, (h - box.h) / 2], box.rot);
      const [cx, cy] = centre(box);
      boxes.set(key, { ...box, h, x: cx + mx - box.w / 2, y: cy + my - h / 2 });
      changed = true;
    }
    if (changed) this.outline();
    return changed;
  }

  private pull(event: PointerEvent, handle: Handle): void {
    const { taken, deck } = this;
    const [one] = taken;
    if (!one) return;
    const alone = taken.length === 1;
    const start = alone ? boundsOf(one) : together(taken.map(boundsOf));
    const base: Box = alone ? one : { x: start[0], y: start[1], w: start[2] - start[0], h: start[3] - start[1], rot: 0 };
    const targets = this.targets(taken);
    const boxes = new Map<string, Box>();
    const shifts = () => taken.map((shape) => shiftTo(shape, boxes.get(`${shape.id}/${shape.nth}`) ?? shape)).filter((shift) => !isStill(shift));
    const edit = (): Edit => ({ type: "arrange", slide: deck.current, shapes: shifts() });
    const pull = (by: Point, now: PointerEvent) => {
      const corner = handle[0] !== 0 && handle[1] !== 0;
      const picture = taken.every(({ kind }) => kind === "pic");
      const keep = corner && picture !== now.shiftKey;
      let box = resized(base, handle, by, keep, now.ctrlKey);
      let guides: Guide[] = [];
      if (!base.rot && !now.altKey && !keep) {
        // The sides that move, and only those.
        const sides = handle.map((side) => (side ? [side + 1] : [])) as [number[], number[]];
        const found = snap(boundsOf(box), targets, NEAR / this.zoom, sides);
        box = resized(base, handle, [by[0] + found.by[0], by[1] + found.by[1]], keep, now.ctrlKey);
        guides = found.guides;
      }
      const to = boundsOf(box);
      for (const shape of taken) boxes.set(`${shape.id}/${shape.nth}`, alone ? box : within(shape, start, to));
      this.going = boxes;
      this.guide(guides);
      this.outline();
      this.preview(edit, () => this.settle(taken, boxes));
    };
    this.drag(event, {
      move: pull,
      end: (moved) => {
        if (!moved) return;
        void deck.during(this.finish(taken, boxes));
      },
      cancel: () => this.redraw(),
    });
  }
  /** The last word on heights is said by the text at its last width. */
  private async finish(shapes: readonly ShapeInfo[], boxes: Map<string, Box>): Promise<void> {
    this.sending += 1;
    await this.finished(shapes, boxes).finally(() => { this.sending -= 1; });
    this.catchUp();
  }
  private async finished(shapes: readonly ShapeInfo[], boxes: Map<string, Box>): Promise<void> {
    const { deck } = this;
    const slide = deck.current;
    const edit = (): Edit & { type: "arrange" } => ({ type: "arrange", slide, shapes: shapes.map((shape) => shiftTo(shape, boxes.get(`${shape.id}/${shape.nth}`) ?? shape)).filter((shift) => !isStill(shift)) });
    this.latest += 1;
    if (this.picture.root.querySelector('.t[data-fit="shape"]') && edit().shapes.length) {
      const html = await deck.preview(slide, edit()).catch(() => null);
      if (deck.current !== slide) return;
      if (html !== null) {
        this.picture.root.innerHTML = html;
        this.picture.refit();
        this.settle(shapes, boxes);
      }
    }
    const last = edit();
    if (last.shapes.length) await this.send(last);
    else this.redraw();
  }

  private pullTurn(event: PointerEvent): void {
    const [one] = this.taken;
    if (!one) return;
    const [cx, cy] = centre(one);
    const { deck } = this;
    let to = one.rot;
    const edit = (): Edit => ({ type: "arrange", slide: deck.current, shapes: [{ id: one.id, nth: one.nth, turn: to - one.rot }] });
    this.drag(event, {
      move: (_by, now) => {
        const [x, y] = this.pointOf(now);
        to = turnedTo((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 90, now.shiftKey);
        this.going = new Map([[`${one.id}/${one.nth}`, { ...one, rot: to }]]);
        this.outline();
        this.preview(edit);
      },
      end: (moved) => { if (moved && to !== one.rot) void this.send(edit()); else this.redraw(); },
      cancel: () => this.redraw(),
    });
  }

  /** The edge after a column or below a row. */
  private pullEdge(event: PointerEvent, name: string): void {
    const [one] = this.taken;
    const table = one && this.tableOf(one);
    if (!table) return;
    const { deck } = this;
    const [what, index] = [name.split(",")[0], Number(name.split(",")[1])];
    const across = what === "row";
    const ends = edgesOf(table)[across ? "rows" : "columns"];
    const start = ends[index];
    const least = LEAST - (start - (ends[index - 1] ?? 0));
    const most = !across && index < ends.length - 1 ? ends[index + 1] - start - LEAST : Infinity;
    // A row can be taller than it is said to be.
    const more = across ? table.rows[index].offsetHeight - parseFloat(table.rows[index].style.height) : 0;
    let by = 0;
    const box = this.boxOf(one);
    const edit = (): Edit => ({ type: "table", slide: deck.current, id: one.id, nth: one.nth, change: across ? { do: "height", row: index, by: Math.round((by + more) * EMU) } : { do: "edge", column: index, by: Math.round(by * EMU) } });
    const show = () => {
      const at = (across ? box.y : box.x) + (start + by) * EMU;
      this.guide([across ? { at, from: box.x, to: box.x + box.w, across } : { at, from: box.y, to: box.y + box.h, across }]);
    };
    show();
    this.drag(event, {
      move: (to) => {
        by = Math.min(Math.max(to[across ? 1 : 0] / EMU, least), most);
        show();
        this.preview(edit, () => {
          // Its text says how low it can be.
          const row = across && this.tableOf(one)?.rows[index];
          if (row) by = Math.max(by, row.offsetHeight - (start - (ends[index - 1] ?? 0)));
          show();
          this.outline();
          return false;
        });
      },
      end: (moved) => { if (moved && by) void this.send(edit()); else if (moved) this.redraw(); },
      cancel: () => this.redraw(),
    });
  }

  /** An end of a line, which joins the shape it is left on. */
  private pointed(event: PointerEvent, other: Point, moving: readonly Picked[]): { end: End; dots: Point[] } {
    const [x, y] = this.pointOf(event);
    const joinable = this.shapes.filter((shape) => shape.sites.length && !moving.some((item) => sameShape(item, shape)));
    const near = event.altKey ? null : nearest(joinable, [x, y], JOIN / this.zoom);
    // The places of the shape under the pointer, to see where it can be joined.
    const under = joinable.filter((shape) => {
      const [l, top, r, b] = boundsOf(shape);
      const reach = JOIN / this.zoom;
      return x > l - reach && x < r + reach && y > top - reach && y < b + reach;
    }).at(-1);
    const dots = under && !event.altKey ? under.sites : [];
    if (near) return { end: near, dots };
    let end: End = { x, y };
    const [dx, dy] = [x - other[0], y - other[1]];
    if (event.shiftKey) {
      const length = Math.hypot(dx, dy);
      const angle = (Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 45) * Math.PI) / 4;
      end = { x: other[0] + length * Math.cos(angle), y: other[1] + length * Math.sin(angle) };
    } else if (!event.altKey) {
      if (Math.abs(dy) < NEAR / this.zoom) end.y = other[1];
      if (Math.abs(dx) < NEAR / this.zoom) end.x = other[0];
    }
    return { end, dots };
  }
  private pullEnd(event: PointerEvent, which: 0 | 1): void {
    const [line] = this.taken;
    if (!line) return;
    const { deck } = this;
    const start = endsOf(line);
    const ends: [End, End] = [...start];
    const edit = (): Edit => ({ type: "line", slide: deck.current, line: { id: line.id, nth: line.nth }, ends });
    this.drag(event, {
      move: (_by, now) => {
        const other = ends[1 - which];
        const { end, dots } = this.pointed(now, [other.x, other.y], [line]);
        ends[which] = end;
        this.goingEnds = ends;
        this.guide([], dots);
        this.outline();
        this.preview(edit);
      },
      end: (moved) => { if (moved) void this.send(edit()); },
      cancel: () => this.redraw(),
    });
  }

  // ---------------------------------------------------------------- new ones

  private make(event: PointerEvent, drawing: Drawing): void {
    const { deck } = this;
    const from = this.pointOf(event);
    const line = isLine(drawing);
    const ends: [End, End] = [this.pointed(event, [Infinity, Infinity], []).end, { x: from[0], y: from[1] }];
    let box: Box | null = null;
    this.drag(event, {
      move: ([x, y], now) => {
        if (line) {
          const { end, dots } = this.pointed(now, [ends[0].x, ends[0].y], []);
          ends[1] = end;
          this.guide([], dots);
          const way = wayOf(drawing, [ends[0].x * this.zoom, ends[0].y * this.zoom], [end.x * this.zoom, end.y * this.zoom]);
          this.guides.insertAdjacentHTML("afterbegin", `<svg class="stroke"><path d="${way}"/><path d="${way}"/></svg>`);
          return;
        }
        // With Shift, as wide as it is tall.
        const [w, h] = now.shiftKey ? [Math.max(Math.abs(x), Math.abs(y)), Math.max(Math.abs(x), Math.abs(y))] : [Math.abs(x), Math.abs(y)];
        box = { x: x < 0 ? from[0] - w : from[0], y: y < 0 ? from[1] - h : from[1], w, h, rot: 0 };
        const band = document.createElement("div");
        band.className = "band";
        this.place(band, box);
        this.guides.replaceChildren(band);
      },
      end: (moved) => {
        deck.draws(null);
        const [w, h] = sizeOf(drawing).map((size) => size * EMU);
        if (line && !moved) ends[1] = { x: ends[0].x + w, y: ends[0].y };
        void this.insert(drawing, line ? ends : (box ?? { x: from[0], y: from[1], w, h, rot: 0 }));
      },
      cancel: () => deck.draws(null),
    });
  }
  /** Puts a new shape on the slide, in its middle when nobody says where. */
  async insert(drawing: Drawing, at?: Box | [End, End], text?: string): Promise<void> {
    // What is typed from now on is for it.
    const release = holdKeys();
    try {
      await this.inserted(drawing, at, text);
    } finally {
      release(true);
    }
  }
  private async inserted(drawing: Drawing, at?: Box | [End, End], text?: string): Promise<void> {
    const { deck } = this;
    this.stop();
    const [w, h] = sizeOf(drawing).map((size) => size * EMU);
    const [, , sw, sh] = this.slideBounds;
    const slide = deck.current;
    if (isLine(drawing)) {
      const [route, ...arrows] = LINES[drawing];
      const ends = (at as [End, End]) ?? [{ x: (sw - w) / 2, y: sh / 2 }, { x: (sw + w) / 2, y: sh / 2 }];
      await this.send({ type: "line", slide, route, arrows, ends });
      return this.focus();
    }
    const box = (at as Box) ?? { x: (sw - w) / 2, y: (sh - h) / 2, w, h };
    const made = await this.send({ type: "shape", slide, kind: drawing, at: [box.x, box.y, Math.max(box.w, 8 * EMU), Math.max(box.h, 8 * EMU)].map(Math.round) as [number, number, number, number] });
    this.focus();
    if (!made || !deck.picked) return;
    if (drawing !== "text") return void await this.arrives(slide);
    const { revision, picked } = deck;
    const shapes = await deck.map(slide);
    if (deck.current !== slide) return;
    this.shown = slide;
    deck.drew(shapes);
    this.fresh = { shape: picked, revision };
    const info = this.info(picked);
    if (info) await this.write(info);
    if (text && this.writer) this.writer.add(text);
  }
  async insertTable(rows: number, columns: number): Promise<void> {
    const { deck } = this;
    const release = holdKeys();
    try {
      this.stop();
      const slide = deck.current;
      if (!await this.send({ type: "insertTable", slide, rows, columns }) || !await this.arrives(slide)) return;
      const [made] = this.taken;
      if (made) await this.write(made, { cell: [0, 0] });
    } finally {
      release(this.writer !== null);
    }
  }
  /** Changes the table that is taken. `next`: the cell to go on writing in. */
  async table(change: TableChange, next?: Cell, entry: Entry = "end"): Promise<void> {
    const { deck } = this;
    const [one] = this.taken;
    if (!one) return;
    const release = holdKeys();
    try {
      this.stop();
      const [slide, key] = [deck.current, { id: one.id, nth: one.nth }];
      const done = await this.send({ type: "table", slide, ...key, change });
      if (!done || !await this.arrives(slide)) return;
      const info = this.info(key);
      if (info && next) await this.write(info, { cell: next, entry });
      else this.focus();
    } finally {
      release(this.writer !== null);
    }
  }
  /** From the cell that is being written to another one. False when there is none. */
  private walk(to: HTMLTableCellElement | undefined, entry: Entry): boolean {
    const [one] = this.taken;
    if (!to || !one) return false;
    const cell = cellAt(to);
    const release = holdKeys();
    this.stop();
    void this.write(one, { cell, entry }).finally(() => release(this.writer !== null));
    return true;
  }
  private leaveCell(way: Way | "next" | "previous", x = 0): boolean {
    const { picked } = this.deck;
    const table = picked && this.tableOf(picked);
    const from = table && this.inCell && seenAt(table, this.inCell);
    if (!from) return false;
    if (way !== "next" && way !== "previous") return this.walk(next(table, from, way), way === "left" ? "end" : way === "right" ? "start" : { x, from: way === "up" ? "below" : "above" });
    const to = beside(table, from, way === "next" ? 1 : -1);
    // After the last one there is one more row.
    if (!to && way === "next") void this.table({ do: "addRow", at: cellAt(from), after: true }, [table.rows.length, 0]);
    return this.walk(to, "all");
  }
  async open(slide: number, shape: Picked, para: number): Promise<void> {
    const { deck } = this;
    await this.arrives(slide);
    const info = deck.current === slide ? this.info(shape) : undefined;
    if (!info) return;
    this.focus();
    const cells = info.kind === "table" ? (await this.parasOf(slide, shape)).flatMap(({ cell }) => (cell ? [cell] : [])) : [];
    const cell = cells[para];
    await this.write(info, { cell });
    const at = cell ? para - cells.findIndex(([row, column]) => row === cell[0] && column === cell[1]) : para;
    if (this.writer?.read()[at]) this.writer.select({ from: { para: at, at: Infinity }, to: { para: at, at: Infinity } });
  }
  /** The words of some shapes, from top to bottom of the stack. */
  textOf(shapes: readonly Picked[]): string {
    return shapes.flatMap((shape) => [...this.node(shape)?.querySelectorAll(".p") ?? []]).map((line) => (line.textContent ?? "").replaceAll(EMPTY, "")).filter(Boolean).join("\n");
  }

  // ---------------------------------------------------------------- the keyboard

  private key(event: KeyboardEvent): void {
    // The text already did something with it, and may have closed.
    if (event.defaultPrevented) return;
    if (this.writer) {
      // A key that waited is repeated on the slide, and it is for the text.
      const box = this.picture.root.activeElement;
      if (event.isTrusted || !box || event.composedPath().includes(box)) return;
      if (!box.dispatchEvent(new KeyboardEvent("keydown", event))) event.preventDefault();
      return;
    }
    if (event.metaKey) return;
    if (event.key.length === 1 && !event.isComposing && (event.getModifierState("AltGraph") || !(event.ctrlKey || event.altKey)) && this.letter(event.key)) return event.preventDefault();
    const { deck, taken } = this;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const some = taken.length > 0;
    const arrange = (shapes: Shift[]) => void this.send({ type: "arrange", slide: deck.current, shapes }, event.repeat);
    if (event.key === "Escape" && (this.stopDrag || deck.drawing || deck.chosen.length)) {
      if (this.stopDrag) this.stopDrag();
      else if (deck.drawing) deck.draws(null);
      else {
        // Out of a group to the group, and then to nothing.
        const inner = taken.find(({ depth }) => depth > 0);
        deck.pick(inner ? this.topOf(inner) : null);
      }
    } else if (event.key === "a" && event.ctrlKey && !event.altKey) deck.pick(this.shapes.filter(({ depth }) => depth === 0));
    else if (event.key === "Tab" && !event.ctrlKey && !event.altKey) {
      const all = this.shapes.filter(({ depth }) => depth === 0);
      const last = taken.at(-1);
      const at = last ? all.indexOf(this.topOf(last)) : event.shiftKey ? all.length : -1;
      const next = all[at + (event.shiftKey ? -1 : 1)];
      // At the end the keys go on to the next thing of the window.
      if (!next) return deck.pick(null);
      deck.pick(next);
      // Seen big, it may be out of sight.
      requestAnimationFrame(() => this.marks.firstElementChild?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    } else if (some && step && event.altKey) {
      if (!step[0]) return;
      arrange(taken.filter(({ turns }) => turns).map(({ id, nth }) => ({ id, nth, turn: step[0] * (event.shiftKey ? 1 : 15) })));
    } else if (some && step && event.ctrlKey) {
      const by = (event.shiftKey ? 10 : 1) * EMU;
      const boxes = new Map(taken.map((shape) => [`${shape.id}/${shape.nth}`, resized(shape, [1, 1], turn([step[0] * by, step[1] * by], shape.rot))] as const));
      const sizeable = taken.filter(({ resizes, line }) => resizes && !line);
      if (sizeable.length) void deck.during(this.finish(sizeable, boxes));
    } else if (event.ctrlKey || event.altKey) return;
    else if (some && step) {
      const by = (event.shiftKey ? 10 : 1) * EMU;
      arrange(taken.map(({ id, nth }) => ({ id, nth, dx: step[0] * by, dy: step[1] * by })));
    } else if (some && (event.key === "Delete" || event.key === "Backspace")) void (removePicture(deck) || this.send({ type: "remove", slide: deck.current, shapes: [...deck.chosen] }));
    else if (taken.length === 1 && (event.key === "Enter" || event.key === "F2")) void this.write(taken[0]);
    else if (!some && (step || /^Page(Up|Down)$/.test(event.key))) {
      const by = event.key === "PageUp" || (step && step[0] + step[1] < 0) ? -1 : 1;
      const next = deck.order[deck.index + by];
      if (next !== undefined) deck.go(next);
    } else return;
    event.preventDefault();
  }

  // ---------------------------------------------------------------- writing

  /** With a shape taken, a letter is written over its text. False when there is nothing to write in. */
  private letter(text: string): boolean {
    const { taken } = this;
    const [one] = taken;
    if (taken.length !== 1 || !one.writes || one.kind === "table" || this.stopDrag) return false;
    void this.writeOver(one, text);
    return true;
  }
  private async writeOver(shape: ShapeInfo, text: string): Promise<void> {
    const { deck } = this;
    const slide = deck.current;
    const release = holdKeys();
    let written = false;
    try {
      // A change of its format may be on its way.
      await deck.rest();
      const paras = deck.script ? await this.parasOf(slide, shape) : [];
      if (paras.length && paras.every(({ title, line }) => title || line !== null)) {
        written = deck.script!.writeOver(slide, paras.some(({ title }) => title), paras.flatMap(({ line }) => (line === null ? [] : [line])), text);
        if (written) deck.script!.view.focus();
      }
      if (written) return;
      await this.write(shape, { entry: "all" });
      const { writer } = this;
      writer?.add(text);
      written = writer !== null;
    } finally {
      release(written);
    }
  }

  /** How a box that gets taller moves, by where its text is held. */
  private growing(shape: ShapeInfo, box: Box): Pick<Box, "y" | "h"> {
    const held = this.node(shape)?.querySelector<HTMLElement>(":scope > .t")?.style.justifyContent;
    const up = shape.rot || held === "center" ? 0.5 : held === "flex-end" ? 1 : 0;
    return { y: box.y - this.grown * EMU * up, h: box.h + this.grown * EMU };
  }
  /** What the script says is written in the script. Any other text, on the slide. */
  private async write(shape: ShapeInfo, into: Into = {}): Promise<void> {
    const node = this.node(shape);
    const inTable = shape.kind === "table" && shape.writes;
    const under = into.at && this.hit(into.at as MouseEvent);
    if (this.writer || (node && !inTable && openThing(this.deck, node, under))) return;
    const { deck } = this;
    if (!shape.writes) {
      if (!shape.line && shape.kind !== "grpSp" && shape.kind !== "pic") notify({ document: deck.key, tag: "closed", text: t(CLOSED[shape.kind] ?? "tables.closedObject") });
      return;
    }
    const slide = deck.current;
    const key = { id: shape.id, nth: shape.nth };
    const table = inTable ? this.tableOf(key) : null;
    const first = table && (under?.closest<HTMLTableCellElement>("td[data-cell]") ?? seenAt(table, into.cell ?? [0, 0]));
    const cell = first ? cellAt(first) : null;
    if (inTable && !cell) return;
    const find = () => {
      if (!cell) return this.node(key)?.querySelector<HTMLElement>(":scope > .t") ?? null;
      const drawn = this.tableOf(key);
      return drawn && textOf(seenAt(drawn, cell));
    };
    if (!cell && deck.script && deck.slide && find()) {
      const box = find()!;
      const spot = under?.closest(".p");
      const paragraph = spot && box.contains(spot) ? spot : box.querySelector(".p");
      const clean = paragraph?.cloneNode(true) as Element | undefined;
      clean?.querySelector(".b")?.remove();
      const said = squeeze(clean?.textContent ?? "");
      if (said && [deck.slide.title, ...deck.slide.lines.map(({ runs }) => runs)].some((runs) => squeeze(plain(runs)) === said)) {
        deck.script.goTo(deck.current, said);
        deck.script.view.focus();
        return;
      }
    }
    deck.pick(key);
    // What is typed from now on is for this text.
    const release = holdKeys();
    try {
      await this.opened(shape, slide, key, cell, find, into);
    } finally {
      release(this.writer !== null);
    }
  }
  /** The paragraphs of a text as the engine says that they look. */
  private async parasOf(slide: number, { id, nth }: Picked, cell: Cell | null = null): Promise<Styled[]> {
    await freshStyles(this.deck, [slide]).catch(() => undefined);
    return knownStyles(this.deck, slide)?.paras.filter((para) => para.id === id && para.nth === nth && (!cell || (para.cell?.[0] === cell[0] && para.cell[1] === cell[1]))) ?? [];
  }
  private async opened(given: ShapeInfo, slide: number, key: Picked, cell: Cell | null, find: () => HTMLElement | null, { at, reach, entry }: Into): Promise<void> {
    const { deck } = this;
    // What was written before in another place has to be drawn.
    if (!this.isReady && !await this.arrives(slide)) return;
    const shape = this.info(key) ?? given;
    const own = cell ? { ...key, cell } : key;
    const isHere = () => !this.writer && deck.current === slide && deck.picked !== null && sameShape(deck.picked, key);
    // Nothing is drawn of a shape without text. The engine says how a letter in it would be.
    const withLetter = () => deck.preview(slide, { type: "text", slide, ...own, text: EMPTY }).catch(() => null);
    const [paras, html] = await Promise.all([this.parasOf(slide, key, cell), find()?.querySelector(".p") ? null : withLetter()]);
    if (!isHere()) return;
    if (html !== null) {
      this.picture.root.innerHTML = html;
      this.picture.refit();
    }
    const text = find();
    if (!text?.querySelector(".p")) return this.redraw();
    let pause = 0;
    /** What the engine already knows that it grew. */
    let told = 0;
    let sent: [number, number] = [0, 0];
    let tall = parseFloat(text.style.height);
    const table = cell && this.tableOf(key);
    const rows = table?.offsetHeight ?? 0;
    this.grown = 0;
    const settle = () => {
      if (table) this.grown = table.offsetHeight - rows;
      if (text.dataset.fit !== "shape") return;
      this.grown += growth(text);
      // Back where it was, and not almost.
      if (Math.abs(this.grown) < 0.5) this.grown = 0;
      text.style.height = `${tall + this.grown}px`;
    };
    /** `merge`: with the change just before. */
    const commit = (merge = false) => {
      clearTimeout(pause);
      const { writer } = this;
      if (!writer) return;
      const runs: Run[][] = writer.read();
      const now = JSON.stringify(runs);
      const more = this.grown - told;
      if (now === last && Math.abs(more) < 0.5) return;
      const before = { last, told, sent };
      last = now;
      told = this.grown;
      const { y, h } = this.growing(shape, shape);
      const whole: [number, number] = [Math.round(y - shape.y), Math.round(h - shape.h)];
      const grow: [number, number] | undefined = Math.abs(more) < 0.5 ? undefined : [whole[0] - sent[0], whole[1] - sent[1]];
      if (grow) sent = whole;
      // What was not taken is still to be sent.
      const work = deck.edit({ type: "text", slide, ...own, text: runs.map(plain).join("\n"), ...(writer.sure && { runs }), grow }, merge).then((done) => {
        if (!done && last === now) ({ last, told, sent } = before);
        if (this.leaving === work) this.leaving = null;
      });
      this.leaving = work;
    };
    const stop = () => this.stop();
    this.writer = writeIn(text, this.picture.root, paras, paras[0]?.para ?? 0, {
      input: () => {
        clearTimeout(pause);
        pause = window.setTimeout(commit, 900);
        settle();
        deck.wrote();
        this.outline();
      },
      leave: stop,
      done: () => { stop(); this.focus(); },
      ...(cell && { edge: (way: Way, x: number) => this.leaveCell(way, x) }),
      tab: (back, inside) => {
        if (cell) return this.leaveCell(back ? "previous" : "next") || true;
        if (inside && !back) return false;
        void dressBlock(deck, { step: back ? -1 : 1 });
        return true;
      },
    });
    this.inCell = cell;
    const { writer } = this;
    let last: string | null = JSON.stringify(writer.read());
    this.rewrite = async () => {
      const [now, known] = await Promise.all([deck.draw(slide), this.parasOf(slide, key, cell)]);
      const page = document.createElement("template");
      const box = (from: string) => {
        page.innerHTML = from;
        const drawnTable = cell && page.content.querySelector<HTMLTableElement>(`.s[data-id="${key.id}"][data-nth="${key.nth}"] table`);
        if (drawnTable) return textOf(seenAt(drawnTable, cell));
        return page.content.querySelector<HTMLElement>(`.s[data-id="${key.id}"][data-nth="${key.nth}"] > .t`);
      };
      let drawn = box(now);
      if (!drawn?.querySelector(".p")) drawn = box((await withLetter()) ?? "");
      if (!drawn || this.writer !== writer) return;
      const drawnIn = drawn.parentElement!;
      const around = drawnIn.style.cssText;
      writer.refill(drawn, known);
      if (!cell) {
        const holder = text.parentElement!;
        holder.style.cssText = around;
        // Its fill and its line too.
        for (const node of [...holder.childNodes]) if (node !== text) node.remove();
        text.before(...[...drawnIn.childNodes].filter((node) => node !== drawn));
        tall = parseFloat(text.style.height) - told;
      }
      last = JSON.stringify(writer.read());
      settle();
      commit(true);
      this.outline();
    };
    deck.draft?.close();
    deck.draft = {
      commit, close: stop, pending: () => this.writer !== null && JSON.stringify(this.writer.read()) !== last,
      again: () => {
        const where = writer.reach();
        return () => this.back(slide, key, { reach: where, ...(cell && { cell }) });
      },
      vanishes: () => this.fresh !== null && !writer.read().flat().length && deck.revision === this.fresh.revision,
    };
    text.focus({ preventScroll: true });
    const selection = document.getSelection();
    const end = { para: Infinity, at: Infinity };
    const where = typeof entry === "object" ? this.entering(text, entry) : at;
    // The handles that the table had until now would be before its letters.
    this.over.style.display = "none";
    const point = where && document.caretPositionFromPoint?.(where.clientX, where.clientY, { shadowRoots: [this.picture.root] });
    this.over.style.display = "";
    if (reach) writer.select(reach);
    else if (entry === "start" || entry === "all") writer.select({ from: { para: 0, at: 0 }, to: entry === "all" ? end : { para: 0, at: 0 } });
    else if (point && text.contains(point.offsetNode)) selection?.collapse(point.offsetNode, point.offset);
    else {
      selection?.selectAllChildren(text);
      selection?.collapseToEnd();
    }
    this.outline();
    deck.writes();
    document.dispatchEvent(new Event("selectionchange"));
  }
  /** The first or the last line of a cell, under where the caret was. */
  private entering(text: HTMLElement, { x, from }: Exclude<Entry, string>): Into["at"] {
    const lines = [...text.querySelectorAll(".p")];
    const range = document.createRange();
    range.selectNodeContents(lines[from === "above" ? 0 : lines.length - 1]);
    const all = [...range.getClientRects()].filter(({ width }) => width > 0);
    if (!all.length) return undefined;
    const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
    const one = from === "above" ? all[0] : all[all.length - 1];
    const line = all.filter((box) => Math.abs(middle(box) - middle(one)) < one.height / 2);
    const [left, right] = [Math.min(...line.map((box) => box.left)), Math.max(...line.map((box) => box.right))];
    // In the middle of its letters, where there is no doubt.
    return { clientX: Math.min(Math.max(x, left + 0.5), right - 0.5), clientY: middle(one) };
  }
  /** Goes on writing after the deck was drawn again. */
  private async back(slide: number, key: Picked, into: Into): Promise<void> {
    if (!await this.arrives(slide)) return;
    const info = this.info(key);
    if (info && !info.empty) await this.write(info, into);
    else this.element.focus({ preventScroll: true });
  }
  /** Waits until a slide is drawn as it is now. */
  private async arrives(slide: number): Promise<boolean> {
    const late = Date.now() + 3000;
    this.update();
    while (this.deck.current === slide && !(this.shown === slide && this.isReady) && Date.now() < late) await new Promise((resolve) => setTimeout(resolve, 10));
    return this.deck.current === slide;
  }
  async format(places: Dress[]): Promise<void> {
    const { deck, writer } = this;
    if (!places.length) return;
    const [{ slide }] = places;
    // Those that it is about. By now another one can be taken.
    const shapes = this.shapes.filter((shape) => places.some((place) => sameShape(place, shape)));
    const release = writer ? holdKeys() : () => undefined;
    try {
      if (writer || deck.current !== slide) {
        if (await deck.edit({ type: "format", places })) await this.rewrite?.();
        return;
      }
      if (!(await this.send({ type: "format", places })) || !(await this.arrives(slide))) return;
      // Letters of another size may need a box of another height.
      const boxes = new Map<string, Box>();
      if (this.settle(shapes, boxes)) await this.send({ type: "arrange", slide, shapes: shapes.map((shape) => shiftTo(shape, boxes.get(`${shape.id}/${shape.nth}`) ?? shape)).filter((shift) => !isStill(shift)) }, true);
    } finally {
      release(true);
    }
  }
  async paint(coat: Coat, merge = false, shapes: readonly Picked[] = this.taken.map(({ id, nth }) => ({ id, nth })), slide = this.deck.current): Promise<void> {
    const { deck, writer } = this;
    // As in `inTurn` of `apply.ts`.
    const release = writer ? holdKeys() : () => undefined;
    try {
      if (shapes.length && await deck.edit({ type: "paint", slide, shapes: [...shapes], coat }, merge) && this.writer === writer) await this.rewrite?.();
    } finally {
      release(true);
    }
  }
  private stop(): void {
    if (!this.writer) return;
    const { writer, fresh, deck } = this;
    const nothing = !writer.read().some((runs) => plain(runs).trim());
    deck.draft?.commit();
    this.writer = null;
    this.rewrite = null;
    this.inCell = null;
    this.fresh = null;
    this.grown = 0;
    deck.draft = null;
    writer.stop();
    if (fresh && nothing && deck.revision === fresh.revision) {
      // Nobody wrote in it: as if it had not been made.
      void deck.travel("undo");
    } else if (fresh && nothing) void deck.edit({ type: "remove", slide: deck.current, shapes: [fresh.shape] });
    // Drawn again by the engine, also when nothing changed. Until then what was written stays.
    this.picture.forget();
    const { leaving } = this;
    const draw = () => {
      if (this.writer) return;
      this.asked = "";
      this.update();
    };
    if (!leaving) return draw();
    this.drawn = "";
    this.outline();
    void leaving.then(draw);
  }

  /** Writing in the script leaves the shapes. */
  private readonly away = ({ target }: FocusEvent) => {
    if (this.writer && !this.element.contains(target as Node) && !isTool(target)) this.stop();
    if ((target as Element).closest(".script-page .text")) this.deck.pick(null);
  };
  focus(): void {
    if (!this.resume()) this.element.focus({ preventScroll: true });
  }
  resume(): boolean {
    this.writer?.focus();
    return this.writer !== null;
  }
  destroy(): void {
    document.removeEventListener("focusin", this.away);
    if (this.deck.canvas === this) this.deck.canvas = null;
    this.deck.draws(null);
    this.caught?.();
    this.stop();
    this.picture.destroy();
  }
}
