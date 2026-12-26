/** A presentation that is going on: where it is, on which screens, and what each one draws. */
import "./locales";
import { t } from "@/app/i18n";
import { createStore } from "@/app/store";
import { notify } from "@/app/messages";
import { backend, describeError, type Screens } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { Picked } from "~/app/model";
import { jumpOf, openAddress } from "~/links/links";
import { getDeck } from "~/app/session";
import { faces, prepare, styles } from "~/stage/drawing";
import { channel, type FromAudience, type ToAudience } from "./channel";
import { begin, ended, following, goTo, press, step, type Press, type Run } from "./run";
import { reelsOf } from "./reels";
import type { Scene } from "./player";
import type { Frame } from "./surface";

export interface ShowView {
  run: Run;
  frame: Frame | null;
  /** The slide that comes after, drawn. Null at the last one. */
  next: string | null;
  /** What this window has: the slide alone, or the script for who presents. Null while the screens are not known. */
  view: "slide" | "script" | null;
  screens: Screens | null;
}

/** The windows go back to their places before the next presentation takes them: both at once, the last to end would win. */
let ending: Promise<unknown> = Promise.resolve();
const endWindows = (): void => void (ending = backend.showEnd().catch(() => undefined));

export class Show {
  readonly state;
  readonly started = createStore(Date.now());
  private readonly line = channel();
  private readonly stops: (() => void)[];
  private readonly reels;
  private urls: ReadonlyMap<string, string> | null = null;
  private turn = 0;
  private over = false;
  private opening = false;
  /** Asked again while the windows were still on their way. */
  private swapAgain = false;

  constructor(readonly deck: Deck, from: number | null, private readonly script: boolean) {
    const hidden = new Set(deck.order.filter((id) => deck.slides.get(id)?.hidden || deck.slides.get(id)?.damaged));
    // Hidden ones can be all there is.
    // From one that is damaged, the next one that can be seen.
    if (from !== null && deck.slides.get(from)?.damaged) from = deck.order.slice(deck.order.indexOf(from)).find((id) => !hidden.has(id)) ?? null;
    const run = begin(deck.order, hidden.size === deck.order.length ? new Set() : hidden, from, new Map([...deck.slides.values()].flatMap(({ id, play }) => (play?.clicks.length ? [[id, play.clicks.length] as const] : []))));
    this.state = createStore<ShowView>({ run, frame: null, next: null, view: null, screens: null });
    this.reels = reelsOf(deck).then(({ urls }) => urls);
    this.line.onmessage = ({ data }: MessageEvent<FromAudience>) => {
      if (data.type === "hello") void this.greet();
      else if (data.type === "key") this.press(data.press);
      else if (data.type === "link") this.follow(data.to);
      else this.step(data.by);
    };
    this.stops = [backend.onScreens((screens) => void this.arrange(screens)), backend.onShowLeave(() => leave())];
  }
  async start(): Promise<void> {
    // What is playable is asked for now, so that the first slide does not wait for it.
    void this.reels.then((known) => { this.urls = known; if (!this.over) void this.draw(); }, () => undefined);
    void this.draw();
    let screens: Screens | null = null;
    try {
      await ending;
      if (this.over) return;
      screens = await backend.showStart();
    } catch {
      // In its window it can also be presented.
    }
    if (this.over) return endWindows();
    if (screens) await this.arrange(screens);
    else this.set({ view: this.script ? "script" : "slide" });
  }
  get slide(): number {
    const { run } = this.state.get();
    return run.order[Math.min(run.at, run.order.length - 1)];
  }
  private set(patch: Partial<ShowView>): void {
    this.state.set((value) => ({ ...value, ...patch }));
  }
  private tell(message: ToAudience): void {
    this.line.postMessage(message);
  }

  // ---------------------------------------------------------------- screens

  /** With another screen the slide goes there, whenever it comes. When it goes, the script stays here. */
  private async arrange(screens: Screens): Promise<void> {
    if (this.over) return;
    const { view, screens: before } = this.state.get();
    const free = screens.list.find(({ name }) => name !== screens.own);
    if (screens.audience === null && free && !this.opening) {
      this.set({ screens, view: "script" });
      return this.open(free.name);
    }
    const lost = Boolean(before?.audience) && !screens.audience;
    this.set({ screens, view: screens.audience || lost ? "script" : view ?? (this.script ? "script" : "slide") });
  }
  private async open(name: string): Promise<void> {
    this.opening = true;
    try {
      const screens = await backend.showOpen(name);
      if (!this.over) this.set({ screens, view: "script" });
    } catch (error) {
      this.set({ view: "slide" });
      notify({ tone: "error", document: this.deck.key, tag: "show", text: t("show.noScreen", { reason: describeError(error) }) });
    } finally {
      this.opening = false;
      const again = this.swapAgain && !this.over;
      this.swapAgain = false;
      if (again) this.swap();
    }
  }
  /** The slide to the screen of the script, and the script to the one of the slide, or to the next one that there is. */
  swap(): void {
    const { screens } = this.state.get();
    if (this.opening) this.swapAgain = !this.swapAgain;
    if (!screens?.audience || this.opening) return;
    const { list, own, audience } = screens;
    const others = list.filter(({ name }) => name !== audience);
    // With three or more, each one in turn, and this one the last.
    const after = others.findIndex(({ name }) => name === own);
    void this.open((list.length > 2 ? others[(after + 1) % others.length] : others[0]).name);
  }
  toggleView(): void {
    const { view, screens } = this.state.get();
    if (!screens?.audience) this.set({ view: view === "slide" ? "script" : "slide" });
  }
  private async greet(): Promise<void> {
    await prepare();
    this.tell({ type: "begin", styles: [styles(), faces()], size: this.deck.size, frame: this.state.get().frame });
  }

  // ---------------------------------------------------------------- going through

  press(event: Press): boolean {
    const done = press(this.state.get().run, event);
    if (done === "leave") leave();
    else if (done === "view") this.toggleView();
    else if (done) this.move(done);
    return done !== null;
  }
  step(by: 1 | -1): void {
    const run = step(this.state.get().run, by);
    if (run) this.move(run);
    else leave();
  }
  go(id: number): void {
    this.move(goTo(this.state.get().run, id));
  }
  /** A link of the slide: another one of the deck, or an address. */
  follow(to: string): void {
    const slide = jumpOf(to);
    if (slide === null) openAddress(to, this.deck.key);
    else if (this.deck.slides.has(slide)) this.go(slide);
  }
  move(run: Run): void {
    const before = this.state.get().run;
    if (run === before) return;
    this.set({ run });
    // Only going on, as in PowerPoint: whoever goes back or looks for a slide wants to see it now.
    const on = run.at !== before.at && !before.blank && run.order[run.at] === following(before);
    if (run.at !== before.at || run.blank !== before.blank || run.done !== before.done) void this.draw(on);
  }
  private scene(id: number, { done, fresh }: Run): Scene | undefined {
    const play = this.deck.slides.get(id)?.play;
    if (!play || !(play.start.length || play.clicks.length || play.reels.length)) return undefined;
    // Without a place to read it from, its picture stays.
    const reels = play.reels.map((reel) => ({ ...reel, url: this.urls?.get(`${id}:${reel.id}:${reel.nth}`) ?? null }));
    return { ...play, reels, done, fresh };
  }
  /** From the script, for a video of the window of the audience. */
  playReel(reel: Picked): void {
    this.tell({ type: "reel", reel });
  }
  private async draw(on = false): Promise<void> {
    const turn = ++this.turn;
    const { run } = this.state.get();
    const last = ended(run);
    const html = last ? "" : await this.deck.draw(run.order[run.at]).catch(() => "");
    if (turn !== this.turn || this.over) return;
    const frame: Frame = { number: run.at + 1, html, blank: run.blank, end: last ? [t("stage.end"), t("stage.ended")] : null, scene: last ? undefined : this.scene(run.order[run.at], run) };
    const pass = on && !last ? this.deck.slides.get(run.order[run.at])?.transition : undefined;
    this.set({ frame: { ...frame, pass } });
    this.tell({ type: "frame", frame: { ...frame, pass } });
    const id = following(run);
    const next = id === null ? null : await this.deck.draw(id).catch(() => "");
    if (turn !== this.turn || this.over) return;
    this.set({ next });
    if (next) this.tell({ type: "next", html: next });
  }
  end(): void {
    this.over = true;
    this.stops.forEach((stop) => stop());
    this.line.close();
    endWindows();
  }
}

export const presenting = createStore<Show | null>(null);

/** `script`: with it in this window even when there is no other screen. */
export function present(deck: Deck, from: number | null, script = false): void {
  if (presenting.get() || !deck.order.length) return;
  deck.commit();
  const show = new Show(deck, from, script);
  presenting.set(show);
  void show.start();
}
export function leave(): void {
  const show = presenting.get();
  if (!show) return;
  presenting.set(null);
  show.end();
  if (getDeck(show.deck.key)) show.deck.go(show.slide);
}
