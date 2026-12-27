/** An open document as the window has it: what the engine says of it, and where one is in it. */
import { t } from "@/app/i18n";
import { notices, notify, type Notice } from "@/app/messages";
import { backend, describeError, type Opened, type Saved } from "./backend";
import type { Bookmark, Edit, Facts, Found, May, Sheet, View } from "./model";

export interface PaperView { key: string; title: string; path: string | null; dirty: boolean; saving: boolean }
interface Listeners { pulse(): void; view(): void; edited(): void }

/** A place between two letters. */
export interface Spot { sheet: number; at: number }
export interface TextRange { from: Spot; to: Spot }
/** What is being read: a point of a sheet, by its height, at `y` pixels of the window. `over`: pixels out of the sheet, in the gap. */
export interface Place { sheet: number; index: number; part: number; over: number; y: number }
/** What the page on screen can be asked for. */
export interface Stage {
  /** `at`: the sheet and how far down it. `down`: where in the window, as a part of its height. */
  goTo(at: number, down?: number): void;
  scrollBy(pixels: number): void;
  /** Whether a place is on screen. */
  sees(at: number): boolean;
  /** Pixels of a page of the usual size. */
  readonly width: number;
  focus(): void;
}
/** What is being done. It decides the bar. */
export type Mode = "read" | "find" | "shrink" | "sign";
/** A heading. `at`: where, counted in sheets. */
export interface Head { level: number; title: string; at: number; joined: boolean }

type Doc = View & { sheets: Sheet[] };
/** A place where the words are. `at` counts in sheets. */
export interface Hit { sheet: number; at: number; found: Found }
export interface Search { words: string; hits: Hit[]; at: number; busy: boolean; more: boolean }

const nameOf = (source: number, page: number) => `${source}/${page}`;
/** Pages whose letters are kept. */
const KEPT = 60;

export class Paper {
  readonly key: string;
  readonly id: string;
  readonly may: May;
  view: PaperView;
  doc: Doc;
  zoom = 1;
  /** Seen from far, on the table. */
  far = false;
  place: Place | null = null;
  /** The sheet that is being read. */
  now = 0;
  chosen: readonly number[] = [];
  range: TextRange | null = null;
  /** A note of ours that is selected. */
  held: number | null = null;
  mode: Mode = "read";
  stage: Stage | null = null;
  find: Search | null = null;
  /** What the person already knows that saving loses. */
  readonly known = new Set<string>();
  private readonly listeners: Listeners;
  private readonly letters = new Map<string, Facts>();
  private readonly asked = new Map<string, Promise<Facts>>();
  private readonly outlines = new Map<number, Bookmark[]>();
  private headings: { sheets: Sheet[]; read: number; list: Head[] } | null = null;
  private places: { sheets: Sheet[]; map: Map<number, number> } | null = null;
  private last: Promise<unknown> = Promise.resolve();
  private gone = false;
  /** What the file on the disk weighs. */
  bytes: number;

  constructor(key: string, file: Opened, title: string, listeners: Listeners) {
    this.key = key;
    this.id = file.id;
    this.may = file.may;
    this.bytes = file.path === null ? 0 : file.view.sources[0].bytes;
    this.listeners = listeners;
    this.doc = file.view as Doc;
    this.view = { key, title, path: file.path, dirty: file.view.dirty, saving: false };
  }

  get sheets(): readonly Sheet[] { return this.doc.sheets; }
  get current(): Sheet { return this.sheets[Math.min(this.now, this.sheets.length - 1)]; }
  indexOf(sheet: number): number {
    if (this.places?.sheets !== this.doc.sheets) this.places = { sheets: this.doc.sheets, map: new Map(this.doc.sheets.map(({ id }, index) => [id, index])) };
    return this.places.map.get(sheet) ?? -1;
  }
  private sourceOf(sheet: number): number | undefined { return this.sheets[this.indexOf(sheet)]?.source; }
  /** Something that the window shows has changed. */
  pulse(): void { if (!this.gone) this.listeners.pulse(); }
  set(patch: Partial<PaperView>): void {
    if (this.gone || Object.entries(patch).every(([name, value]) => this.view[name as keyof PaperView] === value)) return;
    this.view = { ...this.view, ...patch };
    this.listeners.view();
  }

  // ------------------------------------------------------------ changes

  /** One after another, in the order in which they were asked for. */
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work);
    this.last = next.catch(() => undefined);
    return next;
  }
  /** When everything asked for until now is done. */
  settled(): Promise<unknown> { return this.last; }
  take(view: View): void {
    if (this.gone) return;
    const before = this.doc;
    const read = this.range && [this.range.from.sheet, this.range.to.sheet].map((id) => this.sourceOf(id));
    this.doc = { ...view, sheets: view.sheets ?? before.sheets };
    if (view.sheets) {
      this.chosen = this.chosen.filter((id) => this.indexOf(id) >= 0);
      // Letters are counted in a file, and with recognised text it is another one.
      if (this.range && [this.range.from.sheet, this.range.to.sheet].some((id, at) => this.sourceOf(id) === undefined || this.sourceOf(id) !== read![at])) this.range = null;
      this.now = Math.min(this.now, view.sheets.length - 1);
    }
    if (this.held !== null && !view.notes.some(({ id }) => id === this.held)) this.held = null;
    this.set({ dirty: view.dirty });
    if (view.revision !== before.revision) {
      // The button of a notice would undo this, and not what the notice tells.
      this.told((item) => ({ ...item, actions: item.actions!.filter(({ label }) => label !== t("app.undo")) }));
      this.listeners.edited();
    }
    this.pulse();
  }
  /** Whether it was done. If not, the person already knows why. */
  async edit(edit: Edit, merge = false): Promise<boolean> {
    try {
      this.take(await this.queue(() => backend.edit(this.id, edit, merge)));
      return true;
    } catch (error) {
      if (!this.gone) notify({ tone: "error", document: this.key, tag: "edit", text: t("files.editFailed", { reason: describeError(error) }) });
      return false;
    }
  }
  async travel(way: "undo" | "redo"): Promise<void> {
    const view = await this.queue(() => backend[way](this.id));
    this.told(() => null);
    this.take(view);
  }
  /** Changes or takes away the notices that still have a button to undo. */
  private told(change: (item: Notice) => Notice | null): void {
    const own = (item: Notice) => item.document === this.key && item.actions?.some(({ label }) => label === t("app.undo"));
    notices.set((list) => (list.some(own) ? list.map((item) => (own(item) ? change(item) : item)).filter((item) => item !== null) : list));
  }
  /** Brings a file in. Its pages are put by an edit. */
  add(ask: () => Promise<{ source: number; view: View }>): Promise<number> {
    return this.queue(async () => {
      const { source, view } = await ask();
      this.take(view);
      return source;
    });
  }
  /** Puts the text that was recognised. */
  async recognised(): Promise<void> {
    this.take(await this.queue(() => backend.putRecognised(this.id)));
  }
  saved({ path, revision, bytes }: Saved, title: string): void {
    this.bytes = bytes;
    this.set({ path, title, dirty: this.doc.revision !== revision });
    this.doc = { ...this.doc, dirty: this.doc.revision !== revision };
    this.pulse();
  }
  /** Its file is not on the disk any more, so what is here is all there is. */
  lost(): void { this.set({ dirty: true }); }
  destroy(): void { this.gone = true; }
  focus(): void { this.stage?.focus(); }

  // ------------------------------------------------------------ what each page has

  /** What is already known. Asks for the rest, and the window is drawn again when it comes. */
  facts({ source, page }: Pick<Sheet, "source" | "page">): Facts | undefined {
    const known = this.letters.get(nameOf(source, page));
    if (!known) void this.read({ source, page }).catch(() => undefined);
    return known;
  }
  async read({ source, page }: Pick<Sheet, "source" | "page">): Promise<Facts> {
    const name = nameOf(source, page);
    const known = this.letters.get(name);
    if (known) {
      // The oldest is the first one.
      this.letters.delete(name);
      this.letters.set(name, known);
      return known;
    }
    let asking = this.asked.get(name);
    if (!asking) {
      asking = backend.facts(this.id, source, page).then((facts) => {
        this.letters.set(name, facts);
        if (this.letters.size > KEPT) this.letters.delete(this.letters.keys().next().value!);
        this.pulse();
        return facts;
      }).finally(() => this.asked.delete(name));
      this.asked.set(name, asking);
    }
    return asking;
  }
  /** The headings of every file, where their pages are now. Pages of a file that was joined come under its name. */
  heads(): Head[] {
    const { sheets, sources } = this.doc;
    const used = new Set(sheets.map(({ source }) => source));
    for (const source of used) {
      if (this.outlines.has(source)) continue;
      this.outlines.set(source, []);
      void backend.outline(this.id, source).then((list) => {
        if (!list.length) return;
        this.outlines.set(source, list);
        this.headings = null;
        this.pulse();
      }, () => undefined);
    }
    if (this.headings?.sheets === sheets) return this.headings.list;
    const marks = new Map<string, Bookmark[]>();
    for (const source of used) for (const mark of this.outlines.get(source)!) {
      if (mark.page === null) continue;
      const name = nameOf(source, mark.page);
      marks.set(name, [...(marks.get(name) ?? []), mark]);
    }
    const list: Head[] = [];
    sheets.forEach((sheet, index) => {
      const joined = sheet.source !== this.doc.base;
      if (joined && sheets[index - 1]?.source !== sheet.source) list.push({ level: 0, title: plainName(sources[sheet.source].name), at: index, joined: true });
      for (const mark of marks.get(nameOf(sheet.source, sheet.page)) ?? []) {
        const part = mark.y === null || sheet.turn ? 0 : Math.min(0.99, Math.max(0, 1 - mark.y / sheet.h));
        list.push({ level: mark.level + (joined ? 1 : 0), title: mark.title.trim(), at: index + part, joined: false });
      }
    });
    this.headings = { sheets, read: list.length, list };
    return list;
  }
}
/** Without its extension. */
export const plainName = (name: string): string => name.replace(/\.pdf$/i, "");
