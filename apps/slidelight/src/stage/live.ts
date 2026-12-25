/** The live slide: it shows the current one, and its shapes are taken, moved and written on it. */
import type { Deck } from "~/app/deck";
import { Picture } from "./drawing";
import { clickPlace, openThing } from "~/looks/stage";
import { readText, writeIn, type Writer } from "./text";

const EMU = 9525;
const squeeze = (text: string) => text.replace(/[\s\u200b]+/g, "");

export class Live {
  readonly element = document.createElement("div");
  private readonly picture: Picture;
  private readonly frame = document.createElement("div");
  private turn = 0;
  private done = 0;
  private asked = "";
  /** The slide that is drawn, which may still be the one before. */
  private shown = 0;
  private writer: Writer | null = null;
  private stopDrag: (() => void) | null = null;

  constructor(readonly deck: Deck, label: string, private readonly onFail: (failed: boolean) => void) {
    this.picture = new Picture(deck.size);
    this.picture.onScale = () => this.outline();
    this.element.className = "live";
    this.element.tabIndex = 0;
    this.element.setAttribute("role", "group");
    this.element.setAttribute("aria-label", label);
    this.frame.className = "frame";
    this.frame.hidden = true;
    this.element.append(this.picture.host, this.frame);
    const { root } = this.picture;
    root.addEventListener("pointerdown", (event) => this.down(event as PointerEvent));
    root.addEventListener("click", (event) => clickPlace(deck, event.target as Element));
    root.addEventListener("dblclick", (event) => this.write(this.shapeAt(event), event as MouseEvent));
    this.element.addEventListener("pointerdown", (event) => { if (!event.composedPath().includes(root)) deck.pick(null); });
    this.element.addEventListener("keydown", (event) => this.key(event));
  }

  private shapeAt(event: Event): HTMLElement | null {
    return (event.target as Element).closest?.<HTMLElement>(".s[data-id]") ?? null;
  }
  private find(): HTMLElement | null {
    const { picked } = this.deck;
    return picked && this.shown === this.deck.current ? this.picture.root.querySelector(`.s[data-id="${picked.id}"][data-nth="${picked.nth}"]`) : null;
  }

  /** Brings the drawing to the current slide. Called after anything changes. */
  update(): void {
    const { deck } = this;
    const { current: id, slide } = deck;
    const asked = `${id}/${slide?.rev}`;
    if (asked === this.asked) return this.outline();
    this.asked = asked;
    if (this.writer) return;
    const turn = (this.turn += 1);
    deck.draw(id).then((html) => {
      // A newer one may have come first. An older one of the same slide is still news.
      if (turn < this.done || this.writer || deck.current !== id) return;
      this.done = turn;
      this.picture.set(html);
      this.shown = id;
      this.element.dataset.slide = String(id);
      this.element.dataset.rev = String(slide?.rev);
      this.onFail(false);
      this.outline();
    }, () => { if (deck.current === id) this.onFail(true); });
  }

  private outline(): void {
    const shape = this.find();
    this.frame.hidden = !shape;
    if (!shape) return;
    const { scale } = this.picture;
    const { style } = this.frame;
    style.left = `${shape.offsetLeft * scale}px`;
    style.top = `${shape.offsetTop * scale}px`;
    style.width = `${shape.offsetWidth * scale}px`;
    style.height = `${shape.offsetHeight * scale}px`;
    style.transform = shape.style.transform.replace(/translate\(([-\d.]+)px, ([-\d.]+)px\)/, (_all, x: string, y: string) => `translate(${Number(x) * scale}px, ${Number(y) * scale}px)`);
    this.frame.toggleAttribute("data-writing", this.writer !== null);
  }

  // ---------------------------------------------------------------- moving

  private down(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary) return;
    if (this.writer) {
      if (event.composedPath().some((node) => node instanceof HTMLElement && node.isContentEditable)) return;
      this.stop();
    }
    const shape = this.shapeAt(event);
    event.preventDefault();
    this.element.focus({ preventScroll: true });
    if (!shape) return this.deck.pick(null);
    const id = Number(shape.dataset.id);
    const nth = Number(shape.dataset.nth);
    const again = this.deck.picked?.id === id && this.deck.picked.nth === nth;
    this.deck.pick({ id, nth });
    this.outline();
    const turned = shape.style.transform;
    const from = { x: event.clientX, y: event.clientY };
    let moving = false;
    let by = { x: 0, y: 0 };
    const move = (now: PointerEvent) => {
      if (now.pointerId !== event.pointerId) return;
      const x = now.clientX - from.x;
      const y = now.clientY - from.y;
      if (!moving && Math.hypot(x, y) < 4) return;
      if (!moving) this.element.setPointerCapture(event.pointerId);
      moving = true;
      by = { x: x / this.picture.scale, y: y / this.picture.scale };
      shape.style.transform = `translate(${by.x}px, ${by.y}px) ${turned}`;
      this.outline();
    };
    const end = (kept: boolean) => {
      this.element.removeEventListener("pointermove", move);
      this.element.removeEventListener("pointerup", up);
      this.element.removeEventListener("pointercancel", cancel);
      this.stopDrag = null;
      if (moving && kept) void this.deck.edit({ type: "move", slide: this.deck.current, id, nth, dx: Math.round(by.x * EMU), dy: Math.round(by.y * EMU) }).then((done) => { if (!done) this.picture.restore(); });
      else {
        shape.style.transform = turned;
        this.outline();
      }
    };
    const up = (now: PointerEvent) => {
      if (now.pointerId !== event.pointerId) return;
      end(true);
      // A second click on the same text goes into it.
      if (!moving && again && shape.querySelector(".t .p")) this.write(shape, now);
    };
    const cancel = () => end(false);
    this.stopDrag = cancel;
    this.element.addEventListener("pointermove", move);
    this.element.addEventListener("pointerup", up);
    this.element.addEventListener("pointercancel", cancel);
  }

  private key(event: KeyboardEvent): void {
    if (this.writer || event.ctrlKey || event.metaKey || event.altKey) return;
    const { deck } = this;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (event.key === "Escape" && (this.stopDrag || deck.picked)) {
      if (this.stopDrag) this.stopDrag();
      else deck.pick(null);
    } else if (deck.picked && step) {
      const by = event.shiftKey ? 10 : 1;
      void deck.edit({ type: "move", slide: deck.current, ...deck.picked, dx: step[0] * by * EMU, dy: step[1] * by * EMU }, event.repeat);
    } else if (deck.picked && (event.key === "Enter" || event.key === "F2")) this.write(this.find());
    else if (!deck.picked && (step || /^Page(Up|Down)$/.test(event.key))) {
      const by = event.key === "PageUp" || (step && step[0] + step[1] < 0) ? -1 : 1;
      const next = deck.order[deck.index + by];
      if (next !== undefined) deck.go(next);
    } else return;
    event.preventDefault();
  }

  // ---------------------------------------------------------------- writing

  /** What the script says is written in the script. Any other text, on the slide. */
  private write(shape: HTMLElement | null, at?: MouseEvent): void {
    if (shape && openThing(this.deck, shape, at)) return;
    const box = shape?.querySelector<HTMLElement>(":scope > .t");
    if (!shape || !box || this.writer || !box.querySelector(".p")) return;
    const { deck } = this;
    if (deck.script && deck.slide) {
      const spot = at && (at.target as Element).closest?.(".p");
      const paragraph = spot && box.contains(spot) ? spot : box.querySelector(".p")!;
      const clean = paragraph.cloneNode(true) as Element;
      clean.querySelector(".b")?.remove();
      const said = squeeze(clean.textContent ?? "");
      if ([deck.slide.title, ...deck.slide.lines.map(({ runs }) => runs)].some((runs) => squeeze(runs.map(({ text }) => text).join("")) === said)) {
        deck.script.goTo(deck.current, said);
        deck.script.view.focus();
        return;
      }
    }
    const slide = deck.current;
    const key = { id: Number(shape.dataset.id), nth: Number(shape.dataset.nth) };
    deck.pick(key);
    let last: string | null = readText(box);
    let pause = 0;
    const commit = () => {
      clearTimeout(pause);
      const text = this.writer?.read();
      if (text === undefined || text === last) return;
      last = text;
      // What was not taken is still to be sent.
      void deck.edit({ type: "text", slide, ...key, text }).then((done) => { if (!done && last === text) last = null; });
    };
    const stop = () => this.stop();
    this.writer = writeIn(box, this.picture.root, {
      input: () => {
        clearTimeout(pause);
        pause = window.setTimeout(commit, 900);
        deck.wrote();
        this.outline();
      },
      leave: stop,
      done: () => { stop(); this.element.focus({ preventScroll: true }); },
    });
    deck.draft?.close();
    deck.draft = { commit, close: stop, pending: () => this.writer !== null && this.writer.read() !== last };
    box.focus({ preventScroll: true });
    const selection = document.getSelection();
    const point = at && document.caretPositionFromPoint?.(at.clientX, at.clientY, { shadowRoots: [this.picture.root] });
    if (point && box.contains(point.offsetNode)) selection?.collapse(point.offsetNode, point.offset);
    else {
      selection?.selectAllChildren(box);
      selection?.collapseToEnd();
    }
    this.outline();
  }
  private stop(): void {
    if (!this.writer) return;
    const { draft } = this.deck;
    draft?.commit();
    const { writer } = this;
    this.writer = null;
    this.deck.draft = null;
    writer.stop();
    // Drawn again by the engine, also when nothing changed.
    this.picture.restore();
    this.asked = "";
    this.update();
  }

  destroy(): void {
    this.stop();
    this.picture.destroy();
  }
}
