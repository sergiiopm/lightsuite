/**
 * Charts, diagrams, groups and embedded files that something outside the editor knows how to draw. The document only
 * has their XML. The drawing is never part of it, so it is not saved, copied nor undone.
 */
import { DOMSerializer, type Node as PmNode } from "@tiptap/pm/model";
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { attribute, rawInlineDom } from "../schema/raw";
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
}

/** What an object needs to be drawn: its XML, and where its relationships lead. */
export interface DrawingSource { xml: string; label: string; links: unknown }
/** Null when nothing can be drawn, and the grey box stays. `host` is its element, not on the page yet. */
export type DrawingResolver = (source: DrawingSource, host: HTMLElement) => Drawing | null | Promise<Drawing | null>;

/** On the element of an object, once its drawing is there. */
export const DRAWN = "dl-drawn";

const waiting = new Set<Promise<unknown>>();
/** Resolves when no drawing is on its way, or after `limit` milliseconds. */
export async function drawingsReady(limit: number): Promise<void> {
  const end = new Promise<true>((resolve) => setTimeout(resolve, limit, true));
  while (waiting.size) if (await Promise.race([Promise.allSettled(waiting).then(() => false), end])) return;
}

/** Pictures of an element, also those inside its drawings. */
export function picturesIn(root: ParentNode): HTMLImageElement[] {
  const found = [...root.querySelectorAll<HTMLImageElement>("img:not(.ProseMirror-separator)")];
  for (const { shadowRoot } of root.querySelectorAll(`.${DRAWN}`)) if (shadowRoot) found.push(...shadowRoot.querySelectorAll("img"));
  return found;
}

/**
 * A tree of its own keeps the rules and the ids of the drawing away from the document, whose styles would otherwise reach
 * it, and lets the same object be on several pages. Copies of the page take it along.
 */
function show(dom: HTMLElement, { html, css, width, height }: Drawing, label: string): void {
  const root = dom.shadowRoot ?? dom.attachShadow({ mode: "open", clonable: true });
  const style = dom.ownerDocument.createElement("style");
  style.textContent = `:host{color:#000}.dl-in{all:initial;position:absolute;left:0;top:0;display:block;transform-origin:0 0;pointer-events:none;user-select:none}${css ?? ""}`;
  const box = dom.ownerDocument.createElement("div");
  box.className = "dl-in";
  box.innerHTML = html;
  // The size in the document is the one that counts.
  const [wide, high] = [Number(dom.dataset.width) || width, Number(dom.dataset.height) || height];
  const [x, y] = [wide / width, high / height];
  const isSame = Math.abs(x - 1) < 0.002 && Math.abs(y - 1) < 0.002;
  box.style.cssText = `width:${width}px;height:${height}px;${isSame ? "" : `transform:scale(${x},${y})`}`;
  for (const left of box.querySelectorAll("[data-lacks]")) if (!left.textContent) left.textContent = label;
  root.replaceChildren(style, box);
  dom.classList.remove("dl-raw-object");
  dom.classList.add(DRAWN);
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
    const found = resolve({ xml, label, links }, this.dom);
    const use = (drawing: Drawing | null) => {
      if (drawing && drawing.width > 0 && drawing.height > 0) show(this.dom, drawing, name);
    };
    if (!(found instanceof Promise)) {
      use(found);
      return;
    }
    const work = found.then(use).catch(() => {}).finally(() => waiting.delete(work));
    waiting.add(work);
  }

  update(node: PmNode) {
    return node.sameMarkup(this.node);
  }
  /** A click can leave the caret of the browser in here, and the document has to know. */
  ignoreMutation({ type }: ViewMutationRecord) {
    return type !== "selection";
  }
}
