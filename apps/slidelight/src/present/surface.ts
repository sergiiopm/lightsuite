/** The slide that the audience sees, on whatever window shows it. */
import type { Transition } from "~/app/model";
import { bringFonts, Picture } from "~/stage/drawing";
import type { Blank } from "./run";

/** All that is needed to draw a moment of the presentation. */
export interface Frame {
  /** Number of the slide, from 1. */
  number: number;
  html: string;
  blank: Blank;
  /** What the last screen says. */
  end: [string, string] | null;
  /** How it comes in, when it comes after the one before. */
  pass?: Transition;
}

/** Where the link that was pressed goes. The slide is in a shadow root. */
export const linkIn = (event: Event): string | null =>
  event.composedPath().find((node): node is HTMLElement => node instanceof HTMLElement && node.dataset.link !== undefined)?.dataset.link ?? null;

const decoded = new Map<string, Promise<unknown>>();
/** Pictures and fonts of a slide that comes later, so that it does not appear by pieces. */
export function preload(html: string): Promise<unknown> {
  const urls = [...html.matchAll(/(?:href="|url\((?:&quot;|"|')?)(http:\/\/slidelight-media[^"')&]+)/g)].map(([, url]) => url);
  return Promise.all([bringFonts(html), ...urls.map((url) => {
    let waiting = decoded.get(url);
    if (!waiting) {
      const image = new Image();
      image.src = url;
      waiting = image.decode().then(() => image, () => null);
      decoded.set(url, waiting);
      if (decoded.size > 60) decoded.delete(decoded.keys().next().value!);
    }
    return waiting;
  })]);
}

/** Without movement for whoever asked Windows for less of it: a push is then a fade. */
function play(old: HTMLElement, next: HTMLElement, { kind, dir, ms }: Transition): Animation[] {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (kind === "fade" || (kind === "push" && still)) return [next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: "ease", fill: "both" })];
  if (kind !== "push") return [];
  // One pixel over the other: between pixels, two edges that only touch let the black behind through.
  const by = (part: -1 | 0 | 1) => `translate${dir === "l" || dir === "r" ? "X" : "Y"}(calc(${dir === "l" || dir === "u" ? -part : part} * (100% - 1px)))`;
  const timing: KeyframeAnimationOptions = { duration: ms, easing: "cubic-bezier(0.77, 0, 0.175, 1)", fill: "both" };
  return [old.animate([{ transform: by(0) }, { transform: by(1) }], timing), next.animate([{ transform: by(-1) }, { transform: by(0) }], timing)];
}

export class Surface {
  readonly element = document.createElement("div");
  /** The slide and, while one comes in, the one that goes. Its edges cut what moves. */
  private readonly scene = document.createElement("div");
  private picture: Picture | null = null;
  private settle: (() => void) | null = null;
  private readonly end = document.createElement("div");
  private turn = 0;

  constructor(readonly size: readonly [number, number]) {
    this.element.className = "surface";
    this.element.style.setProperty("--ratio", String(size[0] / size[1]));
    this.scene.className = "scene";
    this.element.append(this.scene);
  }
  async show(frame: Frame): Promise<void> {
    const turn = ++this.turn;
    this.element.dataset.blank = frame.blank ?? "";
    // What is not here yet gets a moment, and then the slide comes without it.
    await Promise.race([preload(frame.html), new Promise((resolve) => setTimeout(resolve, 400))]);
    if (turn !== this.turn) return;
    if (frame.end) {
      this.end.className = "present-end";
      this.end.replaceChildren(...frame.end.map((text) => Object.assign(document.createElement("p"), { textContent: text })));
      this.put(null);
      this.element.append(this.end);
      return;
    }
    this.end.remove();
    if (this.picture?.drawn === frame.html) return;
    const next = new Picture(this.size);
    next.set(frame.html);
    this.put(next, frame.blank ? undefined : frame.pass);
  }
  private put(next: Picture | null, pass?: Transition): void {
    // Whoever goes on does not wait for the one that was coming in.
    this.settle?.();
    const old = this.picture;
    this.picture = next;
    if (next) this.scene.append(next.host);
    const moves = old && next && pass ? play(old.host, next.host, pass) : [];
    if (!moves.length) return void old?.destroy();
    const settle = () => {
      if (this.settle !== settle) return;
      this.settle = null;
      moves.forEach((move) => move.cancel());
      old!.destroy();
    };
    this.settle = settle;
    void Promise.all(moves.map(({ finished }) => finished)).then(settle, () => undefined);
  }
  destroy(): void {
    this.turn += 1;
    this.put(null);
    this.element.remove();
  }
}
/** Shows the pointer only while it moves. */
export function shyPointer(element: HTMLElement): () => void {
  let hide = 0;
  const seen = () => {
    element.dataset.pointer = "";
    clearTimeout(hide);
    hide = window.setTimeout(() => delete element.dataset.pointer, 2000);
  };
  element.addEventListener("pointermove", seen);
  return () => clearTimeout(hide);
}
