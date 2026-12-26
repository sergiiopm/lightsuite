/**
 * All the pages as sheets on a table. They stay in the page while one is here, because taking them out and in again stops
 * everything for a moment. Only their pictures come and go.
 */
import { t } from "@/app/i18n";
import { backend } from "~/app/backend";
import type { Sheet } from "~/app/model";
import type { Paper, Stage } from "~/app/paper";
import { usualWidth } from "~/read/layout";
import { begin, cancel, carrying, drop, move, over, setGround, toGap, type Load } from "./carry";
import { comfortable, gapAt, gapPlace, lay, LEAST, MOST, type Grid } from "./grid";
import { acting, choose, numbersOf, pagesOf, pick } from "./sheets";

const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));
const make = (className: string, name = "div"): HTMLElement => Object.assign(document.createElement(name), { className });
/** Pictures that are kept. Further ones are asked for again when they come back. */
const KEPT = 260;
const SMALL = 240;
export const TRAY = 92;

/** How big the sheets of each document were seen. */
const sizes = new WeakMap<Paper, number>();
/** Follows the pointer while something is carried. */
export function ghostOf(paper: Paper, sheets: readonly Sheet[], name: string, detail: string): HTMLElement {
  const ghost = make("ghost");
  const pile = make("ghost-pile");
  for (const sheet of sheets.slice(0, 3).reverse()) {
    const image = new Image();
    image.alt = "";
    image.src = backend.picture(paper.id, sheet.id, SMALL, sheet.turn);
    image.style.aspectRatio = `${sheet.w} / ${sheet.h}`;
    pile.append(image);
  }
  ghost.append(pile, Object.assign(make("", "span"), { textContent: name }), Object.assign(make("", "small"), { textContent: detail }));
  document.body.append(ghost);
  return ghost;
}
/** Goes with the pointer until it is let go. `far`: when it has been moved enough to be carried. `started` says what is carried, or null when it is not for here. */
export function carry(event: PointerEvent, paper: Paper, started: () => { load: Load; ghost: HTMLElement } | null, press?: () => void, far = ({ clientX, clientY }: PointerEvent) => Math.hypot(clientX - event.clientX, clientY - event.clientY) >= 6): void {
  let ghost: HTMLElement | null = null;
  let last = event;
  let rolling = 0;
  const roll = () => {
    const scroll = document.querySelector<HTMLElement>(".table");
    if (scroll && !carrying.get()?.tray) {
      const { top, bottom } = scroll.getBoundingClientRect();
      const by = last.clientY < top + 56 ? last.clientY - top - 56 : last.clientY > bottom - TRAY - 40 && last.clientY < bottom - TRAY ? last.clientY - bottom + TRAY + 40 : 0;
      if (by) {
        scroll.scrollTop += clamp(-26, by / 3, 26);
        over(last.clientX, last.clientY, last.ctrlKey);
      }
    }
    rolling = requestAnimationFrame(roll);
  };
  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    if (!ghost) {
      if (!far(next)) return;
      const what = started();
      if (!what) return stop();
      ghost = what.ghost;
      begin(paper, what.load);
      document.body.dataset.carrying = "";
      rolling = requestAnimationFrame(roll);
    }
    last = next;
    ghost.style.transform = `translate(${next.clientX + 13}px, ${next.clientY + 13}px)`;
    over(next.clientX, next.clientY, next.ctrlKey);
  };
  const up = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    const going = ghost !== null;
    stop();
    if (!going) return press?.();
    // The press ends here, and is not one of what is under it.
    const quiet = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
    window.addEventListener("click", quiet, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", quiet, true));
    if (next.type === "pointerup") void drop();
    else cancel();
  };
  const key = (next: KeyboardEvent) => {
    if (next.key === "Escape" && ghost) {
      next.preventDefault();
      next.stopPropagation();
      stop();
      cancel();
    }
  };
  const stop = () => {
    cancelAnimationFrame(rolling);
    ghost?.remove();
    delete document.body.dataset.carrying;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    window.removeEventListener("keydown", key, true);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  window.addEventListener("keydown", key, true);
}
/** The pages that are chosen, taken by one of them. */
export function carrySheets(event: PointerEvent, paper: Paper, sheet: number, press?: () => void): void {
  carry(event, paper, () => {
    if (!paper.may.pages) return null;
    if (!paper.chosen.includes(sheet)) pick(paper, sheet);
    const sheets = acting(paper);
    const numbers = numbersOf(paper, sheets);
    const list = numbers.map((number) => paper.sheets[number - 1]);
    return { load: { kind: "sheets", sheets }, ghost: ghostOf(paper, list, list.length === 1 ? t("read.pageOf", { at: numbers[0] }) : pagesOf(list.length), "") };
  }, press);
}

export class Table implements Stage {
  readonly paper: Paper;
  readonly scroll = make("table");
  grid: Grid;
  private readonly ground = make("ground");
  private readonly slot = make("slot");
  private readonly band = make("band");
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly watch: ResizeObserver;
  private readonly stops: (() => void)[];
  private sheets: readonly Sheet[] = [];
  private cell: number;
  private drawn = "";
  private frame = 0;
  private readonly nearer: (sheet: number) => void;

  /** `nearer`: one of them is to be read. */
  constructor(paper: Paper, host: HTMLElement, nearer: (sheet: number) => void) {
    this.paper = paper;
    this.nearer = nearer;
    this.scroll.tabIndex = 0;
    this.scroll.setAttribute("role", "listbox");
    this.scroll.setAttribute("aria-multiselectable", "true");
    this.scroll.setAttribute("aria-label", t("table.name"));
    this.ground.append(this.slot, this.band);
    this.slot.hidden = this.band.hidden = true;
    this.scroll.append(this.ground);
    host.append(this.scroll);
    this.cell = sizes.get(paper) ?? comfortable(paper.sheets.length, host.clientWidth, host.clientHeight);
    this.grid = lay(paper.sheets, host.clientWidth, host.clientHeight, this.cell);
    paper.stage = this;
    this.update();
    this.goTo(paper.now);
    this.scroll.addEventListener("scroll", () => this.pictures(), { passive: true });
    this.scroll.addEventListener("pointerdown", (event) => this.down(event));
    this.scroll.addEventListener("pointermove", (event) => { if (carrying.get()?.hands) over(event.clientX, event.clientY); });
    this.scroll.addEventListener("dblclick", (event) => {
      const sheet = this.sheetOf(event.target);
      if (sheet !== null) nearer(sheet);
    });
    this.scroll.addEventListener("keydown", (event) => this.key(event));
    this.scroll.addEventListener("wheel", (event) => this.wheel(event), { passive: false });
    this.watch = new ResizeObserver(() => { if (this.scroll.clientWidth !== this.grid.W || this.scroll.clientHeight !== this.grid.H) { this.update(); paper.pulse(); } });
    this.watch.observe(this.scroll);
    this.stops = [carrying.subscribe(() => this.carried())];
    setGround({ gap: (x, y) => this.gap(x, y), reveal: (to) => this.reveal(to) });
    this.carried();
  }
  destroy(): void {
    setGround(null);
    this.stops.forEach((stop) => stop());
    this.watch.disconnect();
    cancelAnimationFrame(this.frame);
    this.scroll.remove();
    if (this.paper.stage === this) this.paper.stage = null;
  }
  get width(): number { return (this.cell * usualWidth(this.sheets)) / Math.max(1, ...this.sheets.slice(0, 1).map(({ w }) => w)); }
  focus(): void { this.scroll.focus({ preventScroll: true }); }
  scrollBy(pixels: number): void { this.scroll.scrollTop += pixels; }
  sees(at: number): boolean {
    const y = this.grid.tops[Math.floor(at)] - this.scroll.scrollTop;
    return y > 0 && y + this.grid.high < this.grid.H;
  }
  goTo(at: number): void {
    const { paper, grid } = this;
    const index = clamp(0, Math.floor(at), paper.sheets.length - 1);
    if (!this.sees(index)) this.scroll.scrollTop = grid.tops[index] - Math.max(40, (grid.H - grid.high) * 0.4);
    if (paper.now !== index) {
      paper.now = index;
      paper.pulse();
    }
    this.pictures();
  }

  // ------------------------------------------------------------ drawing

  update(): void {
    const { paper, scroll, nodes } = this;
    const [W, H] = [scroll.clientWidth, scroll.clientHeight];
    const { find, chosen } = paper;
    const heads = paper.heads();
    if (paper.sheets !== this.sheets || W !== this.grid.W || H !== this.grid.H || this.cell !== this.grid.cell) {
      this.sheets = paper.sheets;
      this.grid = lay(paper.sheets, W, H, this.cell);
      this.ground.style.height = `${this.grid.height}px`;
      const here = new Set(paper.sheets.map(({ id }) => id));
      for (const [id, node] of nodes) if (!here.has(id)) { node.remove(); nodes.delete(id); }
      let last: HTMLElement | null = null;
      paper.sheets.forEach((sheet, index) => {
        let node = nodes.get(sheet.id);
        if (!node) {
          nodes.set(sheet.id, (node = make("sheet")));
          node.dataset.sheet = String(sheet.id);
          node.setAttribute("role", "option");
          node.append(make("sheet-head"), make("sheet-page"), make("sheet-number"));
        }
        if ((last ? last.nextSibling : this.ground.firstChild) !== node) { if (last) last.after(node); else this.ground.prepend(node); }
        last = node;
        const { lefts, tops, widths, heights } = this.grid;
        Object.assign(node.style, { left: `${lefts[index]}px`, top: `${tops[index]}px`, width: `${widths[index]}px`, height: `${heights[index]}px` });
        node.lastElementChild!.textContent = String(index + 1);
        node.setAttribute("aria-label", t("read.pageOf", { at: index + 1 }));
        node.id = `sheet-${sheet.id}`;
      });
      this.drawn = "";
      this.pictures(true);
    }
    const stamp = `${chosen.join()} ${paper.now} ${heads.length} ${find ? `${find.hits.length} ${find.busy}` : ""}`;
    if (stamp === this.drawn) return;
    this.drawn = stamp;
    const picked = new Set(chosen);
    const counts = new Map<number, number>();
    find?.hits.forEach(({ sheet }) => counts.set(sheet, (counts.get(sheet) ?? 0) + 1));
    const names = new Map<number, string>();
    for (const { at, title, level, joined } of heads) if ((level <= (heads.some((head) => head.joined) ? 1 : 0) || joined) && !names.has(Math.floor(at))) names.set(Math.floor(at), title);
    paper.sheets.forEach(({ id }, index) => {
      const node = nodes.get(id)!;
      node.setAttribute("aria-selected", String(picked.has(id)));
      node.toggleAttribute("data-now", index === paper.now);
      node.toggleAttribute("data-without", find !== null && find.words.trim().length > 1 && !counts.has(id));
      const head = node.firstElementChild as HTMLElement;
      const name = names.get(index) ?? "";
      if (head.textContent !== name) {
        head.textContent = name;
        // As far as the next one, or the end of the row.
        let room = 1;
        while (room < 4 && (index + room) % this.grid.across && !names.has(index + room)) room += 1;
        head.style.width = `${room * this.grid.stepX - 14}px`;
      }
      const number = node.lastElementChild as HTMLElement;
      if (counts.has(id)) number.dataset.hits = String(counts.get(id));
      else delete number.dataset.hits;
    });
    this.scroll.setAttribute("aria-activedescendant", `sheet-${paper.current.id}`);
  }
  private pictures(now = false): void {
    if (!now) {
      this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.pictures(true); });
      return;
    }
    const { grid, scroll, paper } = this;
    const [from, to] = [scroll.scrollTop - grid.H * 0.6, scroll.scrollTop + grid.H * 1.6];
    const width = this.cell * devicePixelRatio > SMALL ? SMALL * 2 : SMALL;
    const loaded: { node: HTMLElement; away: number }[] = [];
    paper.sheets.forEach((sheet, index) => {
      const node = this.nodes.get(sheet.id);
      if (!node) return;
      const page = node.children[1] as HTMLElement;
      const near = grid.tops[index] + grid.high > from && grid.tops[index] < to;
      if (near) {
        const gone = paper.doc.gone.filter(({ source, page: own }) => source === sheet.source && own === sheet.page).length;
        const src = backend.picture(paper.id, sheet.id, width, `${sheet.turn}-${gone}`);
        const image = page.firstElementChild as HTMLImageElement | null;
        if (page.dataset.src !== src) {
          page.dataset.src = src;
          const next = new Image();
          next.alt = "";
          next.draggable = false;
          next.src = src;
          void next.decode().then(() => { if (page.dataset.src === src) page.replaceChildren(next); }, () => { if (page.dataset.src === src && !image) delete page.dataset.src; });
        }
      } else if (page.dataset.src) loaded.push({ node: page, away: Math.abs(grid.tops[index] - scroll.scrollTop) });
    });
    if (loaded.length > KEPT) for (const { node } of loaded.sort((a, b) => b.away - a.away).slice(0, loaded.length - KEPT)) {
      delete node.dataset.src;
      node.replaceChildren();
    }
  }

  // ------------------------------------------------------------ what is carried over it

  private gap(x: number, y: number): { to: number | null; tray: boolean } {
    const { left, top, right, bottom } = this.scroll.getBoundingClientRect();
    if (x < left || x > right || y < top || y > bottom) return { to: null, tray: false };
    const load = carrying.get()?.load.kind;
    if (y > bottom - TRAY && load !== "tab" && !carrying.get()?.hands) return { to: null, tray: true };
    return { to: gapAt(this.grid, this.sheets.length, x - left + this.scroll.scrollLeft, y - top + this.scroll.scrollTop), tray: false };
  }
  private reveal(to: number): void {
    const index = Math.min(to, this.sheets.length - 1);
    if (!this.sees(index)) this.scroll.scrollTop = this.grid.tops[index] - this.grid.H * 0.4;
  }
  private carried(): void {
    const now = carrying.get();
    const mine = now?.paper === this.paper ? now : null;
    const { grid } = this;
    const to = mine?.to ?? null;
    this.scroll.toggleAttribute("data-carrying", mine !== null);
    this.slot.hidden = to === null;
    const taken = new Set(mine?.load.kind === "sheets" && !mine.copy ? mine.load.sheets : []);
    let row = -1;
    if (to !== null) {
      const at = gapPlace(grid, to, mine!.x ? mine!.x - this.scroll.getBoundingClientRect().left : 0);
      Object.assign(this.slot.style, { left: `${at.x}px`, top: `${at.y}px`, height: `${at.h}px` });
      row = Math.round((at.y - grid.top) / grid.stepY);
    }
    // Those of the same row make room, half each side.
    this.sheets.forEach(({ id }, index) => {
      const node = this.nodes.get(id);
      if (!node) return;
      node.toggleAttribute("data-taken", taken.has(id));
      const shift = to === null || Math.floor(index / grid.across) !== row ? "" : index < to ? "-9px" : "9px";
      if (node.style.translate !== shift) node.style.translate = shift;
    });
  }

  // ------------------------------------------------------------ the pointer and the keys

  private sheetOf(target: EventTarget | null): number | null {
    const node = (target as Element).closest<HTMLElement>(".sheet");
    return node ? Number(node.dataset.sheet) : null;
  }
  private down(event: PointerEvent): void {
    if (event.button !== 0) return;
    const { paper } = this;
    event.preventDefault();
    if (carrying.get()?.hands) {
      over(event.clientX, event.clientY);
      return void drop();
    }
    this.focus();
    const sheet = this.sheetOf(event.target);
    if (sheet === null) return this.lasso(event);
    paper.now = paper.indexOf(sheet);
    const keys = { more: event.ctrlKey, range: event.shiftKey };
    const alone = paper.chosen.includes(sheet) && !keys.more && !keys.range;
    if (alone) paper.pulse();
    else pick(paper, sheet, keys);
    // One of several that is pressed and not carried is left alone.
    carrySheets(event, paper, sheet, () => { if (alone && paper.chosen.length > 1) pick(paper, sheet); });
  }
  /** Those that a box drawn over the table touches. */
  private lasso(event: PointerEvent): void {
    const { scroll, band, grid, paper } = this;
    const { left, top } = scroll.getBoundingClientRect();
    const point = ({ clientX, clientY }: PointerEvent) => [clientX - left + scroll.scrollLeft, clientY - top + scroll.scrollTop];
    const [x, y] = point(event);
    const before = event.ctrlKey || event.shiftKey ? paper.chosen : [];
    if (paper.chosen.length && !before.length) choose(paper, []);
    const move = (next: PointerEvent) => {
      const [x2, y2] = point(next);
      const [l, r, a, b] = [Math.min(x, x2), Math.max(x, x2), Math.min(y, y2), Math.max(y, y2)];
      if (band.hidden && r - l < 4 && b - a < 4) return;
      band.hidden = false;
      Object.assign(band.style, { left: `${l}px`, top: `${a}px`, width: `${r - l}px`, height: `${b - a}px` });
      const inside = this.sheets.filter((_, index) => grid.lefts[index] < r && grid.lefts[index] + grid.widths[index] > l && grid.tops[index] < b && grid.tops[index] + grid.heights[index] > a).map(({ id }) => id);
      const list = [...new Set([...before, ...inside])];
      if (list.join() !== paper.chosen.join()) choose(paper, list);
      if (next.clientY < top + 20) scroll.scrollTop -= 14;
      else if (next.clientY > top + grid.H - 20) scroll.scrollTop += 14;
    };
    const end = () => {
      band.hidden = true;
      scroll.removeEventListener("pointermove", move);
      scroll.removeEventListener("lostpointercapture", end);
    };
    scroll.setPointerCapture(event.pointerId);
    scroll.addEventListener("pointermove", move);
    scroll.addEventListener("lostpointercapture", end);
  }
  private key(event: KeyboardEvent): void {
    const { paper, grid } = this;
    const now = carrying.get();
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: grid.across, ArrowUp: -grid.across, PageDown: grid.across * 3, PageUp: -grid.across * 3, Home: -1e6, End: 1e6 }[event.key];
    if (now?.hands) {
      if (step) toGap((now.to ?? 0) + step);
      else if (event.key === "Enter" || event.key === " ") void drop();
      else if (event.key === "Escape") cancel();
      else return;
      event.preventDefault();
      return event.stopPropagation();
    }
    if (event.altKey && step && paper.chosen.length && paper.may.pages) {
      const numbers = numbersOf(paper);
      event.preventDefault();
      return void move(paper, paper.chosen, step < 0 ? Math.max(0, numbers[0] - 1 + step) : Math.min(this.sheets.length, numbers.at(-1)! + step));
    }
    if (step && !event.altKey) {
      const next = clamp(0, paper.now + step, this.sheets.length - 1);
      if (event.shiftKey) {
        if (!paper.chosen.length) pick(paper, paper.current.id);
        pick(paper, this.sheets[next].id, { range: true });
      } else if (!event.ctrlKey) pick(paper, this.sheets[next].id);
      this.goTo(next);
    } else if (event.key === " " && event.ctrlKey) pick(paper, paper.current.id, { more: true });
    else if ((event.key === "Enter" || event.key === " ") && !event.ctrlKey) this.nearer(paper.current.id);
    else return;
    event.preventDefault();
  }
  private wheel(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    if (event.buttons || !event.deltaY) return;
    const { left, top } = this.scroll.getBoundingClientRect();
    this.resize(Math.exp(-clamp(-120, event.deltaMode ? event.deltaY * 33 : event.deltaY, 120) * 0.0022), event.clientX - left, event.clientY - top);
  }
  /** The sheet under the hand stays there. Bigger than the biggest, it is to be read. */
  resize(by: number, x = this.grid.W / 2, y = this.grid.H / 2): void {
    const { scroll, paper, grid } = this;
    const index = clamp(0, gapAt(grid, this.sheets.length, x - grid.stepX / 2, y + scroll.scrollTop), this.sheets.length - 1);
    if (by > 1 && this.cell >= MOST) return this.nearer(this.sheets[index].id);
    const within = y + scroll.scrollTop - grid.tops[index];
    this.cell = clamp(LEAST, this.cell * by, MOST);
    sizes.set(paper, this.cell);
    this.update();
    scroll.scrollTop = this.grid.tops[index] + (within * this.grid.cell) / grid.cell - y;
    paper.pulse();
  }
}
