/**
 * Charts, diagrams, groups and embedded files that something outside the editor knows how to draw. The document only
 * has their XML. The drawing is never part of it, so it is not saved, copied nor undone.
 */
import { DOMSerializer, type Node as PmNode } from "@tiptap/pm/model";
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { attribute, rawInlineDom } from "../schema/raw";
import { inkCss, paperCss } from "../styles/colors";
import { EMU_PER_PX } from "../units";

export interface Drawing {
  /** Placed in a box of `width` by `height` pixels, already turned and cropped. */
  html: string;
  width: number;
  height: number;
  /** Rules that only this HTML follows. */
  css?: string;
  /** Kinds of what is left as an empty box, one for each. Those boxes have `data-lacks`. */
  lacks: string[];
  /** Kinds of what is drawn, but simpler than Word does. Only for who asks. */
  simpler?: string[];
}

/** What an object needs to be drawn: its XML, and where its relationships lead. */
export interface DrawingSource {
  xml: string;
  label: string;
  links: unknown;
  /** Of a `shape`: what says how it looks, with its XML in `raw`. Its text is not drawn. */
  shape?: Record<string, unknown>;
}
/** Null when nothing can be drawn, and the grey box stays. `host` is its element, not on the page yet. */
export type DrawingResolver = (source: DrawingSource, host: HTMLElement) => Drawing | null | Promise<Drawing | null>;

/** On the element of an object, once its drawing is there. */
export const DRAWN = "dl-drawn";
/** On what paints a shape, under its text. */
const PAINTED = "dl-painted";
/** On one that has no paper of its own: the page is seen through it. */
const BARE = "dl-bare";
/** On a box while its drawing is on its way. */
const WAITING = "dl-waiting";

const waiting = new Set<Promise<unknown>>();
/** Shows a drawing when it comes, with null when there is none. Printing waits for it. */
export function whenDrawn(found: Promise<Drawing | null>, use: (drawing: Drawing | null) => void): void {
  const work = found.catch(() => null).then(use).finally(() => waiting.delete(work));
  waiting.add(work);
}
/** Resolves when no drawing is on its way, or after `limit` milliseconds. */
export async function drawingsReady(limit: number): Promise<void> {
  const end = new Promise<true>((resolve) => setTimeout(resolve, limit, true));
  while (waiting.size) if (await Promise.race([Promise.allSettled(waiting).then(() => false), end])) return;
}

/** Pictures of an element, also those inside its drawings. */
export function picturesIn(root: ParentNode): HTMLImageElement[] {
  const found = [...root.querySelectorAll<HTMLImageElement>("img:not(.ProseMirror-separator)")];
  for (const { shadowRoot } of root.querySelectorAll(`.${DRAWN},.${PAINTED}`)) if (shadowRoot) found.push(...shadowRoot.querySelectorAll("img"));
  return found;
}

/** The colors of a drawing over the page, for dark paper too. The letters of a WordArt are ink. */
function adapted(html: string, isInk: boolean): string {
  return html.replace(/\b(fill|stroke|stop-color|color|background)(="|:)#([0-9a-f]{6})\b/gi, (_all, name: string, sign: string, hex: string) =>
    `${name}${sign}${(isInk || /^(?:stroke|color)$/i.test(name) ? inkCss : paperCss)(hex, "")}`);
}

/** What goes over or under the text, unlike charts and the previews of embedded files, which bring a page of their own. */
const isBare = ({ label, xml }: DrawingSource): boolean => /^(?:textBox|image|drawing|shape)$/.test(label) || /\sbehindDoc="(?:1|true)"/.test(xml);

/**
 * A tree of its own keeps the rules and the ids of the drawing away from the document, whose styles would otherwise reach
 * it, and lets the same object be on several pages. Copies of the page take it along.
 */
function fill(dom: HTMLElement, { html, css, width, height }: Drawing, source: DrawingSource): HTMLElement {
  const bare = isBare(source);
  const root = dom.shadowRoot ?? dom.attachShadow({ mode: "open", clonable: true });
  const style = dom.ownerDocument.createElement("style");
  style.textContent = `:host{color:${bare ? "light-dark(#000,#eee)" : "#000"}}.dl-in{all:initial;visibility:inherit;${bare ? "color-scheme:inherit;" : ""}position:absolute;left:0;top:0;display:block;transform-origin:0 0;pointer-events:none;user-select:none}${css ?? ""}`;
  const box = dom.ownerDocument.createElement("div");
  box.className = "dl-in";
  box.innerHTML = bare ? adapted(html, /<v:textpath\b/.test(source.xml)) : html;
  box.style.cssText = `width:${width}px;height:${height}px`;
  root.replaceChildren(style, box);
  return box;
}

/** A shape, in a box of its own that can be stretched. */
export function paintShape(drawing: Drawing, source: DrawingSource, page: Document): HTMLElement {
  const host = page.createElement("span");
  host.className = PAINTED;
  host.style.cssText = `position:absolute;left:0;top:0;width:${drawing.width}px;height:${drawing.height}px;transform-origin:0 0`;
  fill(host, drawing, source);
  return host;
}

function show(dom: HTMLElement, drawing: Drawing, label: string, source: DrawingSource): void {
  const { width, height } = drawing;
  const box = fill(dom, drawing, source);
  // The size in the document is the one that counts.
  const [wide, high] = [Number(dom.dataset.width) || width, Number(dom.dataset.height) || height];
  const [x, y] = [wide / width, high / height];
  const isSame = Math.abs(x - 1) < 0.002 && Math.abs(y - 1) < 0.002;
  if (!isSame) box.style.transform = `scale(${x},${y})`;
  for (const left of box.querySelectorAll("[data-lacks]")) if (!left.textContent) left.textContent = label;
  dom.classList.remove("dl-raw-object");
  dom.classList.add(DRAWN);
  dom.classList.toggle(BARE, isBare(source));
  dom.dispatchEvent(new Event("load"));
}

/** The alternative text of an object, or its title. */
const describedIn = (xml: string): string =>
  (attribute(xml, "docPr", "descr") || attribute(xml, "docPr", "title") || "").replace(/&#\w+;|\s+/g, " ").trim();

export class RawView implements NodeView {
  readonly dom: HTMLElement;

  constructor(private readonly node: PmNode, { resolveDrawing: resolve, objectName = (label) => label }: {
    resolveDrawing?: DrawingResolver; objectName?: (label: string) => string;
  }) {
    const { xml, label, text, links } = node.attrs as DrawingSource & { text: string };
    const name = objectName(label);
    this.dom = DOMSerializer.renderSpec(document, rawInlineDom({ xml, label: name, text })).dom as HTMLElement;
    this.dom.contentEditable = "false";
    if (!this.dom.classList.contains("dl-raw-object")) return;
    this.dom.role = "img";
    this.dom.ariaLabel = describedIn(xml) || [name, text.trim()].filter(Boolean).join(", ");
    if (!resolve) return;
    const extent = /<wp:extent\b[^>]*>/.exec(xml)?.[0] ?? "";
    const side = (name: string) => Number(new RegExp(`\\s${name}="(\\d+)"`).exec(extent)?.[1] ?? 0) / EMU_PER_PX;
    if (extent) Object.assign(this.dom.dataset, { width: String(side("cx")), height: String(side("cy")) });
    const source = { xml, label, links };
    const found = resolve(source, this.dom);
    const use = (drawing: Drawing | null) => {
      if (drawing && drawing.width > 0 && drawing.height > 0) show(this.dom, drawing, name, source);
      else this.dom.dispatchEvent(new Event("load"));
    };
    if (!(found instanceof Promise)) {
      use(found);
      return;
    }
    this.dom.classList.add(WAITING);
    whenDrawn(found, (drawing) => {
      this.dom.classList.remove(WAITING);
      use(drawing);
    });
  }

  update(node: PmNode) {
    return node.sameMarkup(this.node);
  }
  /** A click can leave the caret of the browser in here, and the document has to know. */
  ignoreMutation({ type }: ViewMutationRecord) {
    return type !== "selection";
  }
}
