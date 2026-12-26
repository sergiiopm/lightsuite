import { closeHistory } from "@tiptap/pm/history";
import { DOMSerializer, type Node as PmNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection, type Plugin, type Transaction } from "@tiptap/pm/state";
import { DecorationSet, EditorView, type NodeView, type NodeViewConstructor } from "@tiptap/pm/view";
import type { NodeJson } from "@/model/document";
import { lockTest } from "../commands/locks";
import { CORRECTION } from "../plugins/autocorrect";
import { PartStep, getParts, replaceParts } from "../parts";
import type { ShapeAttrs } from "../schema/shapes";
import { inkCss, paperCss } from "../styles/colors";
import { shouldTrack, trackTransaction } from "../track/rewrite";
import { EMU_PER_PT, EMU_PER_PX, emuCss } from "../units";
import { paintShape, whenDrawn, type Drawing, type DrawingResolver, type DrawingSource } from "./drawing";
import { ResizeHandles, placeObject } from "./object";

/** Outlines in a 100 by 100 box. */
const PATHS: Record<string, string> = {
  ellipse: "M50 0A50 50 0 1 1 50 100A50 50 0 1 1 50 0Z",
  triangle: "M50 0L100 100H0Z", rtTriangle: "M0 0L100 100H0Z", diamond: "M50 0L100 50L50 100L0 50Z",
  parallelogram: "M25 0H100L75 100H0Z", trapezoid: "M25 0H75L100 100H0Z", pentagon: "M50 0L100 38L81 100H19L0 38Z",
  hexagon: "M25 0H75L100 50L75 100H25L0 50Z", octagon: "M29 0H71L100 29V71L71 100H29L0 71V29Z",
  rightArrow: "M0 25H50V0L100 50L50 100V75H0Z", leftArrow: "M100 25H50V0L0 50L50 100V75H100Z",
  upArrow: "M25 100V50H0L50 0L100 50H75V100Z", downArrow: "M25 0V50H0L50 100L100 50H75V0Z",
  leftRightArrow: "M0 50L25 0V25H75V0L100 50L75 100V75H25V100Z",
  chevron: "M0 0H50L100 50L50 100H0L50 50Z", homePlate: "M0 0H50L100 50L50 100H0Z",
  star5: "M50 0L61.8 38.2H100L69.1 61.8L80.9 100L50 76.4L19.1 100L30.9 61.8L0 38.2H38.2Z",
  plus: "M33 0H67V33H100V67H67V100H33V67H0V33H33Z",
  wedgeRectCallout: "M0 0H100V80H42L20 100L25 80H0Z",
  line: "M0 0L100 100", straightConnector1: "M0 0L100 100",
};
const ROUND = new Set(["roundRect", "round2SameRect", "wedgeRoundRectCallout", "flowChartAlternateProcess", "flowChartTerminator"]);

const NOT_PLAIN = /<a:(?:gradFill|blipFill|pattFill|prstDash|custDash|headEnd|tailEnd|custGeom|alpha|scene3d|sp3d|effectLst>|effectDag>)|\srot="-?[1-9]|\sflip[HV]="(?:1|true)"|\scmpd="(?!sng)|Ref idx="[1-9]/;
/** A rectangle of one color is drawn here. For anything else, what `resolveDrawing` has to draw. */
export function shapeSource({ geometry, width, height, fill, stroke, raw, links }: ShapeAttrs): DrawingSource | null {
  const look = raw ? /<wps:spPr\b[\s\S]*?<\/wps:spPr>/.exec(raw)?.[0] + (/<wps:style\b[\s\S]*?<\/wps:style>/.exec(raw)?.[0] ?? "") : "";
  if (geometry === "rect" && !NOT_PLAIN.test(look)) return null;
  return { xml: "", label: "shape", links, shape: { geometry, width, height, fill, stroke, raw, links } };
}

/** Degrees that the text turns with its shape. */
function textTurn(raw: string | null): number {
  const tag = /<wps:spPr\b[^>]*>\s*<a:xfrm\b[^>]*>/.exec(raw ?? "")?.[0] ?? "";
  return (Number(/\srot="(-?\d+)"/.exec(tag)?.[1] ?? 0) / 60000 + (/\sflipV="(?:1|true)"/.test(tag) ? 180 : 0)) % 360;
}

export interface NestedEditorOptions {
  /** Plugins for the text inside shapes. Must not include history: undo belongs to the document. */
  plugins: () => Plugin[];
  /** Pictures and drawings, which the schema alone leaves empty. */
  objects: Record<string, NodeViewConstructor>;
  author: () => string;
  resolveDrawing?: DrawingResolver;
}

/** What is in a text box, without an editor. */
export function textBoxContent(json: NodeJson, view: EditorView, objects: NestedEditorOptions["objects"]): DocumentFragment | HTMLElement {
  const { schema } = view.state;
  const base = DOMSerializer.fromSchema(schema);
  const nodes = { ...base.nodes };
  for (const [name, make] of Object.entries(objects)) {
    nodes[name] = (node) => make(node, view, () => undefined, [], DecorationSet.empty).dom as HTMLElement;
  }
  return new DOMSerializer(nodes, base.marks).serializeFragment(schema.nodeFromJSON(json).content);
}
export const paddingOf = ({ fit }: Pick<ShapeAttrs, "fit">): string => (fit ? [fit.t, fit.r, fit.b, fit.l].map(emuCss).join(" ") : "");

export class ShapeView implements NodeView {
  readonly dom: HTMLElement;
  private readonly drawing: HTMLElement;
  private readonly handles: ResizeHandles;
  private text: HTMLElement | null = null;
  private inner: EditorView | null = null;
  private painted: { host: HTMLElement; width: number; height: number } | null = null;
  /** The last one that was asked for. */
  private wanted: Drawing | null | Promise<Drawing | null> = null;

  constructor(
    private node: PmNode, private readonly view: EditorView, private readonly getPos: () => number | undefined,
    private readonly options: NestedEditorOptions,
  ) {
    const { ownerDocument: page } = view.dom;
    this.dom = page.createElement("span");
    this.dom.className = "dl-shape";
    this.dom.contentEditable = "false";
    this.drawing = this.dom.appendChild(page.createElement("span"));
    this.drawing.style.cssText = "position:absolute;inset:0;pointer-events:none";
    this.handles = new ResizeHandles(this.dom, view, getPos, (width, height) => this.stretch(width, height));
    this.dom.addEventListener("mousedown", (event) => {
      if (!this.handles.owns(event.target) && this.text?.contains(event.target as Node)) this.edit(event);
    });
    this.render();
  }

  private render() {
    const { textDoc, textColor, textAnchor, raw } = this.node.attrs as ShapeAttrs;
    placeObject(this.dom, this.node);
    this.paint();
    if (!textDoc) {
      this.close();
      this.text?.remove();
      this.text = null;
      return;
    }
    if (!this.text) {
      this.text = this.dom.appendChild(this.dom.ownerDocument.createElement("div"));
      this.text.className = "dl-textbox";
    }
    this.text.style.padding = paddingOf(this.node.attrs as ShapeAttrs);
    this.text.style.color = textColor ? inkCss(textColor, "") : "";
    const turn = textTurn(raw);
    this.text.style.transform = turn ? `rotate(${turn}deg)` : "";
    // `safe`: what does not fit goes out at the bottom, never at the top.
    this.text.style.alignContent = textAnchor ? `safe ${textAnchor === "middle" ? "center" : "end"}` : "";
    if (this.inner) this.syncInner(textDoc);
    else this.renderStatic(textDoc);
  }

  /** At once here, or by `resolveDrawing`, which can come later. The look before stays meanwhile. */
  private paint() {
    const attrs = this.node.attrs as ShapeAttrs;
    const source = shapeSource(attrs);
    const found = source && this.options.resolveDrawing?.(source, this.drawing);
    this.wanted = found ?? null;
    if (this.painted) this.stretch(attrs.width / EMU_PER_PX, attrs.height / EMU_PER_PX);
    if (!(found instanceof Promise)) return this.use(found ?? null, source);
    if (!this.painted) this.use(null, null);
    whenDrawn(found, (drawing) => {
      if (this.wanted !== found) return;
      this.use(drawing, source);
      this.dom.dispatchEvent(new Event("load"));
    });
  }

  private use(drawing: Drawing | null, source: DrawingSource | null) {
    this.painted = null;
    if (!drawing || !source) return this.sketch();
    this.painted = { host: paintShape(drawing, source, this.dom.ownerDocument), width: drawing.width, height: drawing.height };
    this.drawing.replaceChildren(this.painted.host);
  }

  private stretch(width: number, height: number) {
    if (!this.painted) return;
    // A line has no height.
    const part = (now: number, own: number) => (own < 1 || Math.abs(now / own - 1) < 0.002 ? 1 : now / own);
    this.painted.host.style.transform = `scale(${part(width, this.painted.width)},${part(height, this.painted.height)})`;
  }

  private sketch() {
    const { geometry, fill, stroke } = this.node.attrs as ShapeAttrs;
    const width = stroke ? stroke.width / EMU_PER_PT : 0;
    const path = ROUND.has(geometry)
      ? '<rect width="100%" height="100%" rx="8" ry="8"/>'
      : PATHS[geometry]
        ? `<svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%" overflow="visible"><path vector-effect="non-scaling-stroke" d="${PATHS[geometry]}"/></svg>`
        : '<rect width="100%" height="100%"/>';
    this.drawing.innerHTML =
      `<svg width="100%" height="100%" overflow="visible" fill="${paperCss(fill, "none")}" stroke="${inkCss(stroke?.color, stroke ? "currentColor" : "none")}" stroke-width="${width}pt">${path}</svg>`;
  }

  private parse(json: NodeJson): PmNode {
    return this.node.type.schema.nodeFromJSON(json);
  }

  private renderStatic(json: NodeJson) {
    this.text!.replaceChildren(textBoxContent(json, this.view, this.options.objects));
  }

  /** A real editor is only created for the shape being edited. */
  edit(event?: MouseEvent) {
    const { textDoc } = this.node.attrs as ShapeAttrs;
    const pos = this.getPos();
    if (!textDoc || this.inner || !this.view.editable || pos === undefined || lockTest(this.view.state.doc)(pos, pos + 1)) return;
    // The click would give the focus back to the document, and dragging would move the shape instead of selecting.
    event?.preventDefault();
    this.dom.draggable = false;
    this.text!.replaceChildren();
    this.inner = new EditorView(this.text!, {
      state: EditorState.create({ doc: this.parse(textDoc), plugins: this.options.plugins() }),
      nodeViews: this.options.objects,
      attributes: { class: "dl-textbox-editor" },
      dispatchTransaction: (tr) => this.dispatchInner(tr),
      handleDOMEvents: {
        blur: () => {
          setTimeout(() => {
            if (this.inner && !this.inner.hasFocus()) {
              this.close();
              const { textDoc: current } = this.node.attrs as ShapeAttrs;
              if (current && this.text) this.renderStatic(current);
            }
          });
          return false;
        },
      },
    });
    this.inner.focus();
    const at = event && this.inner.posAtCoords({ left: event.clientX, top: event.clientY });
    if (at) this.inner.dispatch(this.inner.state.tr.setSelection(selectionNear(this.inner.state.doc, at.pos)));
  }

  private dispatchInner(original: Transaction) {
    const { inner } = this;
    if (!inner) return;
    const tr = shouldTrack(inner.state, original) ? trackTransaction(inner.state, original, this.options.author()) : original;
    const { state, transactions } = inner.state.applyTransaction(tr);
    inner.updateState(state);
    if (tr.getMeta("fromOutside")) return;
    if (!transactions.some((item) => item.docChanged)) {
      if (tr.getMeta(CORRECTION)) this.view.dispatch(closeHistory(this.view.state.tr));
      return;
    }
    const pos = this.getPos();
    if (pos === undefined) return;
    const outer = this.view.state.tr;
    for (const item of transactions) for (const step of item.steps) if (step instanceof PartStep) outer.step(step);
    outer.setNodeMarkup(pos, undefined, { ...this.node.attrs, textDoc: state.doc.toJSON() }, this.node.marks);
    if (this.view.state.selection instanceof NodeSelection) outer.setSelection(NodeSelection.create(outer.doc, pos));
    if (tr.getMeta(CORRECTION)) closeHistory(outer);
    this.view.dispatch(outer.setMeta("skipTracking", true));
  }

  private syncInner(json: NodeJson) {
    const { state } = this.inner!;
    const next = this.parse(json);
    const tr = state.tr;
    if (getParts(state) !== getParts(this.view.state)) replaceParts(tr, getParts(this.view.state));
    const start = next.content.findDiffStart(state.doc.content);
    if (start !== null) {
      let { a: endA, b: endB } = next.content.findDiffEnd(state.doc.content)!;
      const overlap = start - Math.min(endA, endB);
      if (overlap > 0) {
        endA += overlap;
        endB += overlap;
      }
      tr.replace(start, endB, next.slice(start, endA));
    }
    if (tr.docChanged || getParts(state) !== getParts(this.view.state)) this.inner!.dispatch(tr.setMeta("fromOutside", true));
  }

  private close() {
    if (this.inner) this.dom.draggable = true;
    this.inner?.destroy();
    this.inner = null;
    // What does not fit was in sight while it was written.
    if (this.text) this.text.scrollTop = 0;
  }

  update(node: PmNode) {
    if (node.type !== this.node.type) return false;
    const changed = !node.sameMarkup(this.node);
    this.node = node;
    if (changed) this.render();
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
    if (this.handles.owns(event.target)) return true;
    return Boolean(this.text?.contains(event.target as Node)) && !/^drag/.test(event.type);
  }
  ignoreMutation() {
    return true;
  }
  destroy() {
    // Undoing past the shape removes it, and the next Ctrl+Z still has to reach the document.
    const { view } = this;
    if (this.inner?.hasFocus()) setTimeout(() => !view.isDestroyed && view.focus());
    this.close();
  }
}

function selectionNear(doc: PmNode, pos: number) {
  return TextSelection.near(doc.resolve(pos));
}
