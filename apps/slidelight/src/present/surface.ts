/** The slide that the audience sees, on whatever window shows it. */
import { Picture } from "~/stage/drawing";
import type { Blank } from "./run";

/** All that is needed to draw a moment of the presentation. */
export interface Frame {
  /** Number of the slide, from 1. */
  number: number;
  html: string;
  blank: Blank;
  /** What the last screen says. */
  end: [string, string] | null;
}

const decoded = new Map<string, Promise<unknown>>();
/** Pictures of a slide that comes later, so that it does not appear by pieces. */
export function preload(html: string): Promise<unknown> {
  const urls = [...html.matchAll(/(?:href="|url\((?:&quot;|"|')?)(http:\/\/slidelight-media[^"')&]+)/g)].map(([, url]) => url);
  return Promise.all(urls.map((url) => {
    let waiting = decoded.get(url);
    if (!waiting) {
      const image = new Image();
      image.src = url;
      waiting = image.decode().then(() => image, () => null);
      decoded.set(url, waiting);
      if (decoded.size > 60) decoded.delete(decoded.keys().next().value!);
    }
    return waiting;
  }));
}

export class Surface {
  readonly element = document.createElement("div");
  private picture: Picture | null = null;
  private readonly end = document.createElement("div");
  private turn = 0;

  constructor(readonly size: readonly [number, number]) {
    this.element.className = "surface";
    this.element.style.setProperty("--ratio", String(size[0] / size[1]));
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
    this.put(next);
  }
  private put(next: Picture | null): void {
    if (next) this.element.append(next.host);
    this.picture?.destroy();
    this.picture = next;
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
