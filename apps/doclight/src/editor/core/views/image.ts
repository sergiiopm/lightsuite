import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import type { ImageAttrs } from "../schema/shapes";
import { ResizeHandles, placeObject } from "./object";

export type MediaResolver = (mediaId: string) => string | null | Promise<string | null>;

/** Their lines are black on nothing, which cannot be seen on dark paper. */
const METAFILE = /\.[ew]mf$/i;

export class ImageView implements NodeView {
  readonly dom: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly image: HTMLImageElement;
  private readonly handles: ResizeHandles;
  private mediaId: string | null = null;

  constructor(private node: PmNode, view: EditorView, getPos: () => number | undefined, private readonly resolve: MediaResolver) {
    const { ownerDocument: page } = view.dom;
    this.dom = page.createElement("span");
    this.dom.className = "dl-image-box";
    this.dom.contentEditable = "false";
    this.frame = page.createElement("span");
    this.frame.style.cssText = "display:block;position:relative;width:100%;height:100%;overflow:hidden";
    this.image = page.createElement("img");
    this.image.draggable = false;
    this.image.decoding = "async";
    this.image.loading = "lazy";
    this.frame.append(this.image);
    this.dom.append(this.frame);
    this.handles = new ResizeHandles(this.dom, view, getPos);
    this.render();
  }

  private render() {
    const { mediaId, alt, crop, rotation } = this.node.attrs as ImageAttrs;
    placeObject(this.dom, this.node);
    this.image.alt = alt ?? "";
    const { l = 0, t = 0, r = 0, b = 0 } = crop ?? {};
    const width = 100 / Math.max(0.01, 1 - (l + r) / 100000);
    const height = 100 / Math.max(0.01, 1 - (t + b) / 100000);
    this.image.style.cssText =
      `position:absolute;max-width:none;width:${width}%;height:${height}%;left:${(-l / 100000) * width}%;top:${(-t / 100000) * height}%`;
    this.frame.style.transform = rotation ? `rotate(${rotation}deg)` : "";
    this.frame.style.background = METAFILE.test(mediaId ?? "") ? "light-dark(transparent,#fff)" : "";
    if (mediaId !== this.mediaId) {
      this.mediaId = mediaId;
      this.image.removeAttribute("src");
      void Promise.resolve(mediaId ? this.resolve(mediaId) : null).then(
        (url) => {
          if (url && this.mediaId === mediaId) this.image.src = url;
        },
        () => this.dom.classList.add("dl-missing"),
      );
    }
  }

  update(node: PmNode) {
    if (node.type !== this.node.type) return false;
    if (!node.sameMarkup(this.node)) {
      this.node = node;
      this.render();
    }
    return true;
  }
  selectNode() {
    this.dom.classList.add("ProseMirror-selectednode");
    this.handles.show();
  }
  deselectNode() {
    this.dom.classList.remove("ProseMirror-selectednode");
    this.handles.hide();
  }
  stopEvent(event: Event) {
    return this.handles.owns(event.target);
  }
  /** A click can leave the caret of the browser in here, and the document has to know. */
  ignoreMutation({ type }: ViewMutationRecord) {
    return type !== "selection";
  }
}
