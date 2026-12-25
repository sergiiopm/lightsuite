/**
 * A slide on the page. The engine writes it at its real size; here it goes in a shadow root,
 * so no style of the app reaches it, and a transform gives it the size of its place.
 */
import { backend } from "~/app/backend";
import type { Fitted, Picked } from "~/app/model";
import { fitBox, fitTable } from "./fit";

const sheet = new CSSStyleSheet();
let ready: Promise<void> | null = null;
let written = "";
let declared = "";
/** Faces that the engine declares, by family in lower case. The rest of the fonts are of Windows. */
const families = new Map<string, FontFace[]>();
export const faces = (): string => declared;
/** How the engine draws a slide. Empty until `prepare`. */
export const styles = (): string => written;
/** The styles, before the first slide. */
/** `given`: what the engine says of them, in a page that cannot ask. */
export const prepare = (given?: readonly [string, string]): Promise<void> => (ready ??= (given ? Promise.resolve(given) : backend.styles()).then(async ([style, faces]) => {
  written = style;
  declared = faces;
  sheet.replaceSync(`:host { display: block; position: relative; overflow: hidden; contain: strict; }
    section { position: absolute !important; left: 0; top: 0; transform-origin: 0 0; }
    :host-context([data-pointer]) [data-link] { cursor: pointer; }
    ::highlight(kept) { background-color: rgb(127 127 127 / .35); } ::highlight(found) { background-color: rgb(127 127 127 / .4); } ::highlight(found-now) { background-color: #17181a; color: #fff; } ::highlight(found-light) { background-color: #fff; color: #17181a; } ${style}`);
  const element = document.createElement("style");
  element.textContent = faces;
  document.head.append(element);
  for (const face of document.fonts) {
    const name = face.family.replace(/^["']|["']$/g, "").toLowerCase();
    families.set(name, [...(families.get(name) ?? []), face]);
  }
}));
/** Brings the fonts of a slide, and only those: a text measured or shown with another one would be wrong. */
export async function bringFonts(html: string): Promise<void> {
  const names = new Set([...html.matchAll(/font(?:-family)?:([^;"]*)/g)].flatMap(([, list]) => [...list.matchAll(/'([^']+)'/g)].map(([, name]) => name.toLowerCase())));
  const waiting = [...names].flatMap((name) => families.get(name) ?? []).filter(({ status }) => status === "unloaded" || status === "loading");
  if (waiting.length) await Promise.all(waiting.map((face) => face.load().catch(() => undefined)));
}

function holder(): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [sheet];
  return { host, root };
}

export class Picture {
  readonly host: HTMLElement;
  readonly root: ShadowRoot;
  private html = "";
  private readonly watch: ResizeObserver;
  /** Pixels of the window for each one of the slide. */
  scale = 1;
  onScale?: () => void;

  constructor(readonly size: readonly [number, number], label?: string) {
    ({ host: this.host, root: this.root } = holder());
    this.host.className = "slide";
    this.host.style.aspectRatio = `${size[0]} / ${size[1]}`;
    if (label) {
      this.host.setAttribute("role", "img");
      this.host.setAttribute("aria-label", label);
    }
    this.watch = new ResizeObserver(() => this.fit());
    this.watch.observe(this.host);
  }
  get section(): HTMLElement | null {
    return this.root.querySelector("section");
  }
  set(html: string): void {
    if (html === this.html) return;
    this.html = html;
    this.root.innerHTML = html;
    this.fit();
  }
  /** What is drawn, to go back to it. */
  get drawn(): string {
    return this.html;
  }
  /** Draws again what was changed by hand on the page. */
  restore(): void {
    this.root.innerHTML = this.html;
    this.fit();
  }
  /** What is on the page was changed by hand and stays until there is another drawing. */
  forget(): void {
    this.html = "";
  }
  /** After its content was put by hand. */
  refit(): void {
    this.fit();
  }
  private fit(): void {
    const { clientWidth } = this.host;
    if (clientWidth) this.scale = clientWidth / this.size[0];
    if (this.section) this.section.style.transform = `scale(${this.scale})`;
    this.onScale?.();
  }
  destroy(): void {
    this.watch.disconnect();
    this.host.remove();
  }
}

/** Whether a drawn text went below half its size. Nobody reads it in a room, so the script says it is too much. */
export const isTooMuch = (html: string): boolean => /--k:\s*0?\.[0-4]/.test(html);

let bench: ShadowRoot | null = null;
export interface Measured { html: string; texts: Fitted[] }
/** Fits the texts of a slide out of sight and gives it back drawn like that. `only`: the others keep the size they came with. */
export async function measure(html: string, only?: readonly Picked[] | null): Promise<Measured> {
  await bringFonts(html);
  if (!bench) {
    const { host, root } = holder();
    host.style.cssText = "position:fixed;left:0;top:0;width:10px;height:10px;visibility:hidden;pointer-events:none";
    host.setAttribute("aria-hidden", "true");
    document.body.append(host);
    bench = root;
  }
  bench.innerHTML = html;
  const texts: Fitted[] = [];
  for (const box of bench.querySelectorAll<HTMLElement>('.s[data-id] > .t[data-fit="text"]')) {
    const { id, nth } = (box.parentElement as HTMLElement).dataset;
    if (only && !only.some((shape) => shape.id === Number(id) && shape.nth === Number(nth))) continue;
    const { scale, less } = fitBox(box);
    texts.push({ id: Number(id), nth: Number(nth), scale, less });
  }
  for (const table of bench.querySelectorAll<HTMLElement>(".s[data-id] table[data-room]")) {
    const { id, nth } = table.closest<HTMLElement>(".s")!.dataset;
    texts.push({ id: Number(id), nth: Number(nth), scale: fitTable(table), less: 0 });
  }
  const done = bench.innerHTML;
  bench.replaceChildren();
  return { html: done, texts };
}
