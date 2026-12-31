/**
 * An open deck as the page sees it. The engine has the only one that counts: here are the text being
 * written, what the engine last said of each slide, and the queue of changes on their way to it.
 *
 * One request at a time, in order. What is typed while one is on its way goes together in the next.
 */
import type { Drawing } from "~/shapes/list";
import type { Node } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { holdKeys } from "@/app/hold";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { follow, nameOf } from "~/links/links";
import { editPicture } from "~/looks/open";
import { APART, pictureIn } from "~/script/commands";
import { header, headersOf } from "~/order/sections";
import { installGrip } from "~/order/script";
import { ScriptEditor } from "~/script/editor";
import { learnLooks } from "~/script/looks";
import { saysSame, written } from "~/script/schema";
import { copied, copy, pasteShapes } from "~/stage/clipboard";
import { bringFonts, isTooMuch, measure, prepare } from "~/stage/drawing";
import type { CellPlace } from "~/stage/cells";
import type { Writer } from "~/stage/text";
import { BackendError, backend, describeError, type OpenedDeck } from "./backend";
import { COLOR_NAMES, type Arrived, type Changed, type Coat, type Dress, type Edit, type Picked, type PictureInfo, type Section, type ShapeInfo, type SlideInfo, type TableChange, type Cell, type Theme } from "./model";

/** What the interface shows of a deck in its tab. Replaced, never changed. */
export interface DeckView {
  key: string;
  title: string;
  path: string | null;
  access: OpenedDeck["access"];
  dirty: boolean;
  saving: boolean;
}
export interface Hooks { pulse(): void; view(): void; edited(): void }
/** The canvas of the deck while it is on the screen. */
export interface Canvas { insert(drawing: Drawing, at?: undefined, text?: string): Promise<void>; textOf(shapes: readonly Picked[]): string; /** To write in a paragraph of a shape, as soon as its slide is there. */ open(slide: number, shape: Picked, para: number): Promise<void>; focus(): void; /** The text that is being written has the keys again. False when there is none. */ resume(): boolean; /** What is being written. */ readonly writer: Writer | null; /** Changes the format of what is written, or of the shapes that are taken. */ format(places: Dress[]): Promise<void>; /** Changes the fill and the line of what is taken. `merge`: together with the change before. */ paint(coat: Coat, merge?: boolean, shapes?: readonly Picked[], slide?: number): Promise<void>; /** The cell where one writes. */ readonly cell: CellPlace | null; /** Changes the table that is taken, and goes on writing in a cell of it. */ table(change: TableChange, next?: Cell): Promise<void>; insertTable(rows: number, columns: number): Promise<void> }
/** What the next press on the slide draws. */
export const sameShape = (a: Picked, b: Picked): boolean => a.id === b.id && a.nth === b.nth;
/** Something half written outside the script: a text on the slide or the notes. */
export interface Draft {
  commit(): void; close(): void; pending(): boolean;
  /** Goes on with it where it was, after something else changed the deck. */
  again?(): () => Promise<void>;
  /** It was made for nothing: closing it already undoes it. */
  vanishes?(): boolean;
}

/** `joins`: it goes to the same entry of the history as the one before. */
interface Step { doc: Node; joins: boolean; caret: string }

/** Typing again before this goes to the same entry of the history. */
const TOGETHER = 900;

export class Deck {
  readonly id: string;
  readonly size: [number, number];
  readonly scripted: boolean;
  readonly kind: string;
  readonly language: string;
  view: DeckView;
  order: number[] = [];
  sections: readonly Section[] = [];
  slides = new Map<number, SlideInfo>();
  current = 0;
  /** Shapes of the current slide that are taken. */
  chosen: readonly Picked[] = [];
  drawing: Drawing | null = null;
  /** The shapes of the slide that is drawn. */
  shapes: readonly ShapeInfo[] = [];
  canvas: Canvas | null = null;
  canUndo = false;
  canRedo = false;
  revision = 0;
  /** Its colors and fonts, to offer them. */
  theme: Theme | null = null;
  /** What became of the slides that the last change brought, when it brought any. */
  arrived: Arrived | null = null;
  readonly script: ScriptEditor | null = null;
  draft: Draft | null = null;

  private readonly first: number;
  private unfit = new Set<number>();
  private full = new Set<number>();
  private maps = new Map<number, { rev: number; shapes: ShapeInfo[] }>();
  private drawings = new Map<number, { rev: number; html: string }>();
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  /** The engine has something that is not in the file. */
  private unsaved = false;
  /** Changes that the engine did not take. */
  private refused = 0;

  // The script on its way to the engine.
  private sent: Node | null = null;
  /** What the script says that the engine has not taken yet: the text after each thing that is undone by itself. */
  private steps: Step[] = [];
  /** Sending it is already in the queue. */
  private called = false;
  /** The next letter starts an entry of the history. */
  private apart = true;
  private typedAt = 0;
  private lastSlide = 0;
  /** Pictures by their line, also of lines that went away and may be pasted again. */
  private byLine = new Map<number, PictureInfo>();
  /** What is picked was selected in the script. */
  private ofScript = false;

  constructor(readonly key: string, file: OpenedDeck, title: string, private readonly hooks: Hooks) {
    this.id = file.id;
    this.size = file.size;
    this.scripted = file.scripted;
    this.kind = file.kind;
    this.language = file.language;
    this.view = { key, title, path: file.path, access: file.access, dirty: file.deck.dirty, saving: false };
    this.unsaved = file.deck.dirty;
    this.first = file.deck.revision;
    this.learn(file.deck);
    [this.current = 0] = this.order;
    if (this.scripted) {
      this.script = new ScriptEditor({
        slide: (id) => this.slides.get(id),
        isFull: (id) => this.full.has(id),
        newSlideId: () => this.newSlideId(),
        changed: (transaction, before) => this.typed(transaction, before),
        moved: () => this.follow(),
        pick: (slide, thing) => { this.go(slide); this.pick(thing); },
        key: file.id,
        picture: (line) => this.byLine.get(line),
        pictureUrl: (part) => backend.mediaUrl(file.id, part),
        openPicture: () => editPicture(this),
        leftPictures: () => notify({ document: this.key, tag: "pictures", text: t("pictures.left") }),
        linkName: (href) => nameOf(this, href),
        follow: (href) => follow(this, href),
        copied: (key, lines) => copy(this.query(() => backend.copy(this.id, key, { lines }))),
        adopt: (key, lines) => this.adopt(key, lines),
        headers: (slide) => headersOf(this.sections, slide),
        header: (section) => header(this, section, () => this.script!.element),
        pasteShapes: (html) => pasteShapes(this, html),
      }, file.deck.slides);
      this.sent = this.script.view.state.doc;
      installGrip(this);
    }
    void this.askTheme();
  }

  /** Never touched and never saved: opening a file takes its place. */
  get untouched(): boolean {
    return !this.view.path && !this.waiting && this.revision === this.first && !this.view.dirty;
  }
  private get waiting(): boolean {
    return this.steps.length > 0;
  }
  get index(): number {
    return this.order.indexOf(this.current);
  }
  get picked(): Picked | null {
    return this.chosen.length === 1 ? this.chosen[0] : null;
  }
  /** What is known of the shapes that are chosen. */
  get taken(): ShapeInfo[] {
    return this.chosen.map((shape) => this.shapes.find((item) => sameShape(item, shape))).filter((shape) => shape !== undefined);
  }
  get slide(): SlideInfo | undefined {
    return this.slides.get(this.current);
  }
  isFull(id: number): boolean {
    return this.full.has(id);
  }
  newSlideId(): number {
    this.lastSlide = Math.max(this.lastSlide, 255, ...this.order) + 1;
    return this.lastSlide;
  }
  set(patch: Partial<DeckView>): void {
    if (!Object.entries(patch).some(([name, value]) => this.view[name as keyof DeckView] !== value)) return;
    this.view = { ...this.view, ...patch };
    this.hooks.view();
  }
  private mark(): void {
    this.set({ dirty: this.unsaved || this.waiting || this.works.size > 0 || (this.draft?.pending() ?? false) });
  }
  /** A letter in something half written. It counts at once, so that closing asks and the copy is made. */
  wrote(): void {
    this.mark();
    this.hooks.edited();
  }
  /** The file is not there any more. */
  lost(): void {
    this.unsaved = true;
    this.mark();
  }
  focus(): void {
    if (this.canvas?.resume()) return;
    if (this.canvas && this.chosen.length && !this.ofScript) this.canvas.focus();
    else if (this.script) this.script.view.focus();
    else document.querySelector<HTMLElement>(".thumbs [aria-current], .read [aria-current], .live")?.focus();
  }

  private async askTheme(): Promise<void> {
    const theme = await this.run(() => backend.theme(this.id)).catch(() => null);
    if (!theme || this.closed) return;
    this.theme = theme;
    COLOR_NAMES.forEach((names, index) => { for (const name of names) this.script?.element.style.setProperty(`--deck-${name}`, `#${theme.colors[index]}`); });
    this.hooks.pulse();
  }

  // ---------------------------------------------------------------- the queue

  private works = new Set<Promise<unknown>>();
  /** A change that needs something else before it is sent. Saving, closing and undoing wait for it. */
  async during(work: Promise<unknown>): Promise<void> {
    this.works.add(work);
    this.mark();
    await work.catch(() => undefined);
    this.works.delete(work);
    this.mark();
  }
  /** Until those are done. */
  async rest(): Promise<void> {
    while (this.works.size) await Promise.all([...this.works].map((work) => work.catch(() => undefined)));
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(() => {
      if (this.closed) throw new BackendError("closed");
      return work();
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
  private failed(error: unknown): void {
    if (error instanceof BackendError && error.code === "closed") return;
    notify({ tone: "error", document: this.key, tag: "edit", text: t("files.editFailed", { reason: describeError(error) }) });
  }

  private learn(changed: Changed): void {
    learnLooks(changed.looks);
    this.order = changed.order;
    // The same ones keep their place in memory, so nothing is drawn again for them.
    if (JSON.stringify(changed.sections) !== JSON.stringify(this.sections)) this.sections = changed.sections;
    this.lastSlide = Math.max(this.lastSlide, ...changed.order);
    for (const slide of changed.slides) {
      this.slides.set(slide.id, slide);
      for (const picture of slide.pictures) if (picture.line !== null) this.byLine.set(picture.line, picture);
    }
    if (this.slides.size > changed.order.length) {
      const alive = new Set(changed.order);
      for (const id of [...this.slides.keys()]) if (!alive.has(id)) { this.slides.delete(id); this.drawings.delete(id); this.maps.delete(id); this.full.delete(id); }
    }
    this.unfit = new Set(changed.unfit);
    this.revision = changed.revision;
    this.canUndo = changed.undo;
    this.canRedo = changed.redo;
    this.arrived = changed.arrived ?? null;
  }
  /** After an answer. `theirs`: the engine knows better than the script what it says. */
  private take(changed: Changed, theirs: boolean): void {
    const at = this.index;
    const before = this.current;
    this.learn(changed);
    if (this.script) {
      if (theirs) {
        // What was typed since the last text sent is newer than this answer.
        const newer = new Set<number>();
        const { doc } = this.script.view.state;
        const had = new Map(this.sent?.children.map((node) => [node.attrs.id as number, node]));
        doc.forEach((node) => {
          const id = node.attrs.id as number;
          if (!had.has(id) || !saysSame(had.get(id)!, node)) newer.add(id);
        });
        this.script.take(changed.order, changed.slides, changed.caret, (id) => newer.has(id));
        if (!newer.size) this.sent = this.script.view.state.doc;
        // What waits to be sent was written over the text before this answer.
        if (this.steps.length) this.steps = [{ ...this.steps[0], doc: this.script.view.state.doc }];
      } else this.script.redraw();
      this.current = this.script.current;
      this.order = this.script.order;
      this.followPicture();
    } else {
      const place = changed.caret ? Number(changed.caret) : this.current;
      this.current = this.slides.has(place) ? place : this.order[Math.min(Math.max(at, 0), this.order.length - 1)];
    }
    if (this.current !== before) this.chosen = [];
    if (changed.made.length) this.chosen = changed.made;
    this.unsaved = changed.dirty;
    this.mark();
    this.hooks.edited();
    this.hooks.pulse();
  }

  // ---------------------------------------------------------------- the script

  private typed(transaction: Transaction, before: EditorState): void {
    const now = performance.now();
    const more = transaction.doc.childCount !== before.doc.childCount || transaction.getMeta("paste") || transaction.getMeta(APART) || pictureIn(before) !== null;
    const joins = !this.apart && !more && now - this.typedAt < TOGETHER;
    const last = this.steps.at(-1);
    if (last && joins) last.doc = this.script!.view.state.doc;
    else this.steps.push({ doc: this.script!.view.state.doc, joins, caret: this.script!.caret(before) });
    if (!this.called) {
      this.called = true;
      void this.run(() => this.send()).catch((error: unknown) => this.failed(error));
    }
    this.apart = Boolean(more);
    this.typedAt = now;
    // The next key may ask for them before the engine answers.
    if (more) this.order = this.script!.order;
    this.canUndo = true;
    this.canRedo = false;
    if (!this.view.dirty) this.mark();
  }
  /** Inside the queue only. */
  private async send(): Promise<void> {
    this.called = false;
    for (let step = this.steps.shift(); step; step = this.steps.shift()) await this.sendStep(step);
  }
  private async sendStep(step: Step): Promise<void> {
    const { doc } = step;
    const old = this.sent;
    const known = new Map(old?.children.map((node) => [node.attrs.id as number, node]));
    const touched = doc.children.filter((node) => known.get(node.attrs.id as number) !== node);
    const order = doc.children.map((node) => node.attrs.id as number);
    const sameOrder = old?.childCount === order.length && old.children.every((node, index) => node.attrs.id === order[index]);
    this.sent = doc;
    if (!touched.length && sameOrder) return;
    const slides = touched.filter((node) => {
      const before = known.get(node.attrs.id as number);
      return !before || !saysSame(before, node);
    }).map(written);
    try {
      this.take(await backend.edit(this.id, { type: "script", slides, ...(!sameOrder && { order }) }, step.joins, step.caret, this.steps[0]?.caret ?? this.script!.caret()), false);
    } catch (error) {
      // The engine is as it was. All of it goes again with the next letter, and before saving.
      this.sent = null;
      this.steps.unshift(step);
      throw error;
    }
  }
  private follow(): void {
    const { current } = this.script!;
    if (current !== this.current) {
      this.current = current;
      this.chosen = [];
      this.apart = true;
    }
    this.followPicture();
    this.hooks.pulse();
  }
  /** A picture selected in the script is the one taken on the slide, and is let go with it. */
  private followPicture(): void {
    const line = this.script?.picture ?? null;
    const found = line === null ? undefined : this.slide?.pictures.find((picture) => picture.line === line);
    if (found) this.chosen = [{ id: found.id, nth: found.nth }];
    else if (this.ofScript) this.chosen = [];
    this.ofScript = found !== undefined;
  }

  // ---------------------------------------------------------------- other changes

  /** What is half written goes on its way. */
  commit(): void {
    this.draft?.commit();
  }
  /** A change that is not of the text of the script. */
  async edit(edit: Edit, merge = false): Promise<boolean> {
    if (edit.type !== "text" && edit.type !== "notes") this.commit();
    // The next key may be about the order of the slides, which is not known until this is done.
    const release = ["order", "sections", "duplicate", "insert", "delete", "pasteSlides"].includes(edit.type) ? holdKeys() : null;
    try {
      await this.run(async () => {
        await this.send();
        const caret = this.script?.caret() ?? String(this.current);
        const made = this.script ? null : edit.type === "duplicate" ? edit.copy : edit.type === "insert" ? edit.slide : edit.type === "pasteSlides" ? edit.ids.at(-1)! : null;
        const after = made === null ? caret : String(made);
        const changed = await backend.edit(this.id, edit, merge, caret, after).catch((error: unknown) => {
          this.refused += 1;
          throw error;
        });
        this.apart = true;
        this.take(made === null ? changed : { ...changed, caret: after }, true);
      });
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    } finally {
      release?.(true);
      if (edit.type === "theme") void this.askTheme();
    }
  }
  /** Keys wait, because the text they are for may be about to change. */
  async travel(way: "undo" | "redo"): Promise<void> {
    if (way === "undo" && this.draft?.vanishes?.()) return this.draft.close();
    this.draft?.commit();
    const again = this.draft?.again?.();
    this.draft?.close();
    const release = holdKeys();
    try {
      await this.rest();
      await this.run(async () => {
        await this.send();
        const changed = await backend[way](this.id);
        this.apart = true;
        if (changed) this.take(changed, true);
      });
    } catch (error) {
      this.failed(error);
    } finally {
      await again?.().catch(() => undefined);
      release(true);
      void this.askTheme();
    }
  }

  /** Pictures copied in another deck, for new lines of this script. Keys wait: what follows is written after them. */
  private async adopt(key: string, lines: [number, number][]): Promise<ReadonlySet<number>> {
    const release = holdKeys();
    try {
      await copied();
      return new Set(await this.run(() => backend.adopt(this.id, key, lines)));
    } catch {
      return new Set();
    } finally {
      // After who waits for the answer.
      setTimeout(() => release(true));
    }
  }

  // ---------------------------------------------------------------- moving around

  go(id: number): void {
    if (!this.slides.has(id) || id === this.current) return;
    this.draft?.commit();
    this.draft?.close();
    this.chosen = [];
    if (this.script) this.script.goTo(id);
    else {
      this.current = id;
      this.hooks.pulse();
    }
  }
  pick(shape: Picked | readonly Picked[] | null): void {
    const next = shape === null ? [] : "length" in shape ? shape : [shape];
    if (next.length === this.chosen.length && next.every((item, index) => sameShape(item, this.chosen[index]))) return;
    this.chosen = next.map(({ id, nth }) => ({ id, nth }));
    this.hooks.pulse();
  }
  /** What is drawn, from the canvas. */
  drew(shapes: readonly ShapeInfo[]): void {
    this.shapes = shapes;
    this.hooks.pulse();
  }
  /** The canvas began to write in something: what can be done now is another thing. */
  writes(): void {
    this.hooks.pulse();
  }
  /** The next press on the slide draws this. */
  draws(drawing: Drawing | null): void {
    if (this.drawing === drawing) return;
    this.drawing = drawing;
    this.hooks.pulse();
  }

  // ---------------------------------------------------------------- drawing

  /** The slide as it is now, with its texts measured. */
  async draw(id: number): Promise<string> {
    const ready = () => {
      const drawn = this.drawings.get(id);
      return drawn && drawn.rev === this.slides.get(id)?.rev && !this.unfit.has(id) ? drawn.html : null;
    };
    await prepare();
    return ready() ?? this.run(async () => {
      // Another one may have asked for it meanwhile.
      const already = ready();
      if (already !== null) return already;
      const rev = this.slides.get(id)?.rev ?? 0;
      let [html] = await backend.render(this.id, [id]);
      if (this.unfit.has(id)) {
        const { html: fitted, texts } = await measure(html, this.slides.get(id)?.touched);
        html = fitted;
        if (await backend.fit(this.id, id, rev, texts)) this.unfit.delete(id);
      } else await bringFonts(html);
      this.drawings.set(id, { rev, html });
      const full = isTooMuch(html);
      if (full !== this.full.has(id)) {
        this.full[full ? "add" : "delete"](id);
        this.script?.redraw();
      }
      return html;
    });
  }
  /** Where the shapes of a slide are. */
  async map(id: number): Promise<ShapeInfo[]> {
    const known = () => {
      const map = this.maps.get(id);
      return map && map.rev === this.slides.get(id)?.rev ? map.shapes : null;
    };
    return known() ?? this.run(async () => {
      const already = known();
      if (already) return already;
      const rev = this.slides.get(id)?.rev ?? 0;
      const shapes = await backend.shapes(this.id, id);
      this.maps.set(id, { rev, shapes });
      return shapes;
    });
  }
  /** A slide as a change would leave it. */
  preview(id: number, edit: Edit): Promise<string> {
    return prepare().then(() => this.run(async () => {
      const keys = edit.type === "arrange" ? edit.shapes : edit.type === "text" ? [edit] : [];
      return (await measure(await backend.preview(this.id, id, edit), this.scripted ? null : [...(this.slides.get(id)?.touched ?? []), ...keys])).html;
    }));
  }
  /** The current slide with each composition. */
  previews(id: number): Promise<{ composition: string; html: string }[]> {
    return prepare().then(() => this.run(async () => Promise.all((await backend.previews(this.id, id)).map(async ([composition, html]) => ({ composition, html: (await measure(html)).html })))));
  }

  /** Asks the engine something about the deck as it is now, with everything written in it. */
  query<T>(work: () => Promise<T>): Promise<T> {
    return prepare().then(() => this.run(async () => {
      await this.send();
      return work();
    }));
  }

  // ---------------------------------------------------------------- the way out

  /**
   * Everything written is in the engine, and every text is measured. The only door to saving,
   * for the file and for the recovery copy.
   */
  async flush(): Promise<void> {
    const { refused } = this;
    this.commit();
    await this.rest();
    await this.run(() => this.send());
    // Saving without it would say that all is safe.
    if (this.refused !== refused) throw new BackendError("notTaken");
    const tried = new Set<number>();
    for (;;) {
      const next = [...this.unfit].find((id) => !tried.has(id));
      if (next === undefined) return;
      tried.add(next);
      // One that cannot be drawn is saved as it is.
      await this.draw(next).catch(() => undefined);
    }
  }
  saved(path: string, title: string, revision: number): void {
    this.unsaved = this.revision !== revision;
    this.set({ path, title, access: "write" });
    this.mark();
  }
  /** Until what is written, even a moment ago, counts in `view.dirty`. */
  async settled(): Promise<void> {
    this.commit();
    await this.rest();
    await this.run(() => this.send()).catch(() => undefined);
    this.mark();
  }
  destroy(): void {
    this.closed = true;
    this.script?.destroy();
  }
}
