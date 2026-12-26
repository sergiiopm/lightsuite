/** Placement and resize handles shared by images and shapes. */
import { lockTest } from "../commands/locks";
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Anchor } from "../schema/shapes";
import { EMU_PER_PX, emuCss } from "../units";

const FLOAT_CLASSES = ["dl-float-left", "dl-float-right", "dl-float-block", "dl-float-free", "dl-float-behind"];

/**
 * An approximation in the text flow. Pagination knows the page and can place anchored
 * objects exactly from the same attributes.
 */
export function placeObject(dom: HTMLElement, node: PmNode) {
  const { width, height, anchor } = node.attrs as { width: number; height: number; anchor: Anchor | null };
  dom.classList.remove(...FLOAT_CLASSES);
  dom.style.width = emuCss(width);
  dom.style.height = emuCss(height);
  dom.style.margin = dom.style.left = dom.style.top = "";
  if (!anchor) return;
  const { wrap, hAlign, hOffset = 0, vOffset = 0, dist, behind } = anchor;
  if (wrap === "none") {
    dom.classList.add(behind ? "dl-float-behind" : "dl-float-free");
    dom.style.left = hAlign === "right" ? `calc(100% - ${emuCss(width)})` : hAlign === "center" ? `calc(50% - ${emuCss(width / 2)})` : emuCss(hOffset);
    dom.style.top = emuCss(vOffset);
    return;
  }
  if (dist) dom.style.margin = [dist.t, dist.r, dist.b, dist.l].map(emuCss).join(" ");
  if (wrap === "topAndBottom") {
    dom.classList.add("dl-float-block");
    if (hAlign === "center") dom.style.marginInline = "auto";
    else if (hAlign === "right") dom.style.marginInlineStart = "auto";
  } else {
    dom.classList.add(hAlign === "right" ? "dl-float-right" : "dl-float-left");
  }
}

const HANDLES: [x: -1 | 0 | 1, y: -1 | 0 | 1, cursor: string][] = [
  [-1, -1, "nwse"], [0, -1, "ns"], [1, -1, "nesw"], [1, 0, "ew"], [1, 1, "nwse"], [0, 1, "ns"], [-1, 1, "nesw"], [-1, 0, "ew"],
];

export class ResizeHandles {
  private readonly handles: HTMLElement[] = [];

  constructor(
    private readonly dom: HTMLElement,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly resized?: (width: number, height: number) => void,
  ) {}

  show() {
    if (this.handles.length || !this.view.editable) return;
    for (const [x, y, cursor] of HANDLES) {
      const handle = this.dom.ownerDocument.createElement("span");
      handle.className = "dl-resize";
      handle.style.cssText = `left:${(x + 1) * 50}%;top:${(y + 1) * 50}%;cursor:${cursor}-resize`;
      handle.addEventListener("pointerdown", (event) => this.start(event, x, y, handle));
      this.dom.append(handle);
      this.handles.push(handle);
    }
  }

  hide() {
    for (const handle of this.handles.splice(0)) handle.remove();
  }

  owns = (target: EventTarget | null) => this.handles.includes(target as HTMLElement);

  private start(event: PointerEvent, x: number, y: number, handle: HTMLElement) {
    event.preventDefault();
    event.stopPropagation();
    const at = this.getPos();
    if (at === undefined || lockTest(this.view.state.doc)(at, at + 1)) return;
    handle.setPointerCapture(event.pointerId);
    const { offsetWidth: width, offsetHeight: height } = this.dom;
    // The page may be zoomed.
    const scale = this.dom.getBoundingClientRect().width / width || 1;
    let next = { width, height };
    const move = (moved: PointerEvent) => {
      const dx = ((moved.clientX - event.clientX) / scale) * x;
      const dy = ((moved.clientY - event.clientY) / scale) * y;
      next = { width: Math.max(8, width + dx), height: Math.max(8, height + dy) };
      if (x && y) {
        const ratio = Math.max(next.width / width, next.height / height);
        next = { width: width * ratio, height: height * ratio };
      }
      this.dom.style.width = `${next.width}px`;
      this.dom.style.height = `${next.height}px`;
      this.resized?.(next.width, next.height);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      const pos = this.getPos();
      const node = pos === undefined ? null : this.view.state.doc.nodeAt(pos);
      if (pos === undefined || !node || (next.width === width && next.height === height)) return;
      const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        width: x ? Math.round(next.width * EMU_PER_PX) : node.attrs.width,
        height: y ? Math.round(next.height * EMU_PER_PX) : node.attrs.height,
      }, node.marks);
      this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  }
}
