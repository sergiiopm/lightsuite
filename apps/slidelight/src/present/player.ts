/**
 * What a slide does while it is presented: what comes and goes with each click, and its videos and sounds. The
 * drawing has everything in its place, so this only hides, moves and plays over it.
 */
import type { Act, Picked, Play, Reel } from "~/app/model";

/** `url`: null when it cannot be played. */
export interface Scene extends Omit<Play, "reels"> {
  reels: (Reel & { url: string | null })[];
  /** Clicks already given. */
  done: number;
  /** One comes to it from the slide before, so what comes by itself is still to come. */
  fresh: boolean;
}
/** `room`: as it is seen. `desk`: for who presents, who sees through what is still to come. */
export type Place = "room" | "desk";

const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";
/** Room for what is drawn out of the box of its shape, such as a shadow. */
const AIR = "-60px";

/** The video or the sound under the pointer. */
export function reelIn(event: Event): Picked | null {
  const found = event.composedPath().find((node): node is HTMLElement => node instanceof HTMLElement && node.dataset.reel !== undefined);
  return found ? { id: Number(found.dataset.id), nth: Number(found.dataset.nth) } : null;
}

type Fate = "seen" | "waits" | "gone";

/** Whether each thing is seen after some clicks. Without any effect, it always is. */
export function fates<T>(steps: readonly (readonly Act[])[], done: number, targets: (act: Act) => readonly T[]): Map<T, Fate> {
  const all = new Map<T, Fate>();
  const order = (acts: readonly Act[]) => acts.filter(({ what }) => what === "in" || what === "out").sort((a, b) => a.delay - b.delay);
  for (const act of steps.flatMap(order)) for (const target of targets(act)) if (!all.has(target)) all.set(target, act.what === "in" ? "waits" : "seen");
  for (const act of steps.slice(0, done).flatMap(order)) for (const target of targets(act)) all.set(target, act.what === "in" ? "seen" : "gone");
  return all;
}

/** Between the two cuts of a film, which its own file does not have. */
class Film {
  readonly element: HTMLMediaElement;
  private frame = 0;
  /** It was playing when the screen went blank. */
  private held = false;

  constructor(private readonly shape: HTMLElement, readonly reel: Reel, url: string) {
    this.element = document.createElement(reel.video ? "video" : "audio");
    const { element } = this;
    // Over its poster, which is what is seen until it plays. As in PowerPoint, it fills the shape.
    element.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:fill;visibility:hidden";
    element.preload = "auto";
    element.volume = reel.volume;
    element.muted = reel.muted;
    element.disableRemotePlayback = true;
    // Its end and its cuts are looked at here, so that there is only one end.
    element.addEventListener("ended", () => this.finish());
    element.addEventListener("playing", () => { if (reel.video) element.style.visibility = "inherit"; this.watch(); });
    element.addEventListener("error", () => { element.style.visibility = "hidden"; });
    element.src = url;
    shape.append(element);
    shape.dataset.reel = "";
    this.show(false);
  }
  private get from(): number {
    return this.reel.cut[0] / 1000;
  }
  private get to(): number {
    return this.element.duration - this.reel.cut[1] / 1000;
  }
  private get over(): boolean {
    return this.element.ended || this.element.currentTime >= this.to;
  }
  /** One that is only seen while it plays. */
  private show(on: boolean): void {
    if (this.reel.hides) this.shape.style.opacity = on ? "" : "0";
  }
  private watch(): void {
    cancelAnimationFrame(this.frame);
    const look = () => {
      if (this.element.paused) return;
      if (this.over) this.finish();
      else this.frame = requestAnimationFrame(look);
    };
    look();
  }
  private finish(): void {
    if (this.reel.loops) return void this.play(true);
    this.element.pause();
    if (this.reel.rewinds) this.rewind();
    this.show(false);
  }
  private rewind(): void {
    this.element.currentTime = this.from;
    this.element.style.visibility = "hidden";
  }
  play(again: boolean): void {
    const { element } = this;
    if (again || this.over || element.currentTime < this.from) element.currentTime = this.from;
    this.show(true);
    // What cannot be played leaves its poster. It was said before.
    void element.play().catch(() => this.show(false));
  }
  pause(): void {
    this.element.pause();
  }
  stop(): void {
    this.element.pause();
    this.rewind();
    this.show(false);
  }
  toggle(): void {
    if (this.element.paused) this.play(false);
    else this.pause();
  }
  hold(on: boolean): void {
    if (on && !this.element.paused) {
      this.held = true;
      this.pause();
    } else if (!on && this.held) {
      this.held = false;
      this.play(false);
    }
  }
  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.element.pause();
    // Without an address it lets go of the file at once.
    this.element.removeAttribute("src");
    this.element.load();
    this.element.remove();
  }
}

export class Player {
  private readonly steps: readonly (readonly Act[])[];
  private readonly films = new Map<HTMLElement, Film>();
  private done: number;
  /** What comes by itself waits for the slide to be there. */
  private waiting: boolean;
  /** Something was already run. */
  private started = false;
  private moves: Animation[] = [];
  private timers: { timer: number; run(): void }[] = [];
  private touched = new Set<HTMLElement>();

  constructor(private readonly root: ShadowRoot, scene: Scene, private readonly place: Place) {
    this.steps = [scene.start, ...scene.clicks];
    this.done = scene.done;
    this.waiting = place === "room" && scene.fresh && scene.done === 0;
    this.learn(scene.reels);
    this.apply();
  }
  /** What can be played may be known after the slide is there. Those that should be playing by now begin. */
  learn(reels: Scene["reels"]): void {
    for (const reel of reels) {
      const [shape] = this.shapes([reel]);
      if (!shape || this.films.has(shape)) continue;
      if (this.place === "desk") shape.dataset.reel = "";
      if (this.place === "desk" || !reel.url) continue;
      const film = new Film(shape, reel, reel.url);
      this.films.set(shape, film);
      if (this.started && this.steps[this.done].some((act) => act.what === "play" && this.shapes(act.shapes).includes(shape))) film.play(true);
    }
  }
  private shapes(keys: readonly Picked[]): HTMLElement[] {
    return keys.map(({ id, nth }) => this.root.querySelector<HTMLElement>(`.s[data-id="${id}"][data-nth="${nth}"]`)).filter((shape) => shape !== null);
  }
  private readonly targets = (act: Act): HTMLElement[] => {
    const shapes = this.shapes(act.shapes);
    if (act.paras) {
      const [from, to] = act.paras;
      return shapes.flatMap((shape) => [...shape.querySelectorAll<HTMLElement>(":scope > .t .p")].slice(from, to + 1));
    }
    return act.back ? shapes.flatMap((shape) => [...shape.children].filter((child): child is HTMLElement => !child.matches(".t, video, audio"))) : shapes;
  };
  /** As the slide is after `done` clicks, with nothing moving. */
  private apply(): void {
    const now = fates(this.steps, this.waiting ? 0 : this.done + 1, this.targets);
    for (const target of this.touched) if (!now.has(target)) this.paint(target, "seen");
    for (const [target, fate] of now) this.paint(target, fate);
    this.touched = new Set(now.keys());
  }
  private paint(target: HTMLElement, fate: Fate): void {
    const dim = this.place === "desk" && fate === "waits";
    target.style.visibility = fate === "seen" || dim ? "" : "hidden";
    if (this.place === "desk") target.style.opacity = dim ? ".3" : "";
  }
  get at(): number {
    return this.done;
  }
  /** The slide is in its place. */
  start(): void {
    if (!this.waiting) return;
    this.waiting = false;
    this.run(this.steps[0]);
  }
  to(done: number): void {
    if (done === this.done && !this.waiting) return;
    this.finish();
    const before = this.done;
    this.done = done;
    // The next click plays. Any other way there is seen at once.
    if (done === before + 1) return this.run(this.steps[done] ?? []);
    if (done < before) for (const act of this.steps.slice(done + 1, before + 1).flat()) if (act.what === "play" || act.what === "toggle") this.filmsOf(act).forEach((film) => film.stop());
    this.apply();
  }
  private filmsOf(act: Act): Film[] {
    return this.shapes(act.shapes).map((shape) => this.films.get(shape)).filter((film) => film !== undefined);
  }
  private run(acts: readonly Act[]): void {
    if (this.place === "desk") return this.apply();
    this.started = true;
    for (const act of [...acts].sort((a, b) => a.delay - b.delay)) {
      if (!act.delay) {
        this.act(act);
        continue;
      }
      const run = () => this.act(act);
      const item = { run, timer: window.setTimeout(() => { this.timers = this.timers.filter((other) => other !== item); run(); }, act.delay) };
      this.timers.push(item);
    }
  }
  private act(act: Act): void {
    if (act.what === "in" || act.what === "out") {
      for (const target of this.targets(act)) this.move(target, act);
      return;
    }
    for (const film of this.filmsOf(act)) {
      if (act.what === "play") film.play(true);
      else film[act.what]();
    }
  }
  /** Without movement for whoever asked Windows for less of it. */
  private move(target: HTMLElement, { what, look, dir, ms }: Act): void {
    const come = what === "in";
    if (come) this.paint(target, "seen");
    if (look === "none" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (!come) this.paint(target, "gone");
      return;
    }
    const whole = `inset(${AIR})`;
    const sides = (at: string) => `inset(${["u", "r", "d", "l"].map((side) => (side === at ? "100%" : AIR)).join(" ")})`;
    // It starts where the file says, so what is left to come is cut from the other side, and what goes from that one.
    const far = { l: "r", r: "l", u: "d", d: "u" }[dir];
    const frames = look === "wipe" ? (come ? [{ clipPath: sides(far) }, { clipPath: whole }] : [{ clipPath: whole }, { clipPath: sides(dir) }]) : [{ opacity: come ? 0 : 1 }, { opacity: come ? 1 : 0 }];
    const move = target.animate(frames, { duration: ms, easing: EASE });
    this.moves.push(move);
    move.finished.then(() => {
      this.moves = this.moves.filter((other) => other !== move);
      if (!come) this.paint(target, "gone");
    }, () => undefined);
  }
  /** Whoever goes on does not wait for what was moving, nor loses what was about to start. */
  private finish(): void {
    if (this.waiting) this.start();
    const { timers } = this;
    this.timers = [];
    for (const { timer, run } of timers) {
      clearTimeout(timer);
      run();
    }
    this.moves.forEach((move) => move.cancel());
    this.moves = [];
    this.apply();
  }
  toggle(reel: Picked): boolean {
    const film = this.shapes([reel]).map((shape) => this.films.get(shape))[0];
    film?.toggle();
    return film !== undefined;
  }
  /** While the screen is blank nothing plays. */
  hold(on: boolean): void {
    this.films.forEach((film) => film.hold(on));
  }
  destroy(): void {
    this.timers.forEach(({ timer }) => clearTimeout(timer));
    this.timers = [];
    this.moves.forEach((move) => move.cancel());
    this.films.forEach((film) => film.destroy());
    this.films.clear();
  }
}
