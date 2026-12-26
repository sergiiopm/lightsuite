/**
 * Shapes as tall as their text, as Word makes those with `a:spAutoFit`. One that nobody edits keeps the height of the
 * file. When its text or its size changes, its height goes in the same step of the history. Measured in Word 365: the
 * room around the text and the width of the line count, and so does what the outline takes from the corners.
 */
import { Plugin, type EditorState } from "@tiptap/pm/state";
import type { NodeViewConstructor, EditorView } from "@tiptap/pm/view";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { ShapeAttrs } from "../schema/shapes";
import { EMU_PER_PX } from "../units";
import { paddingOf, textBoxContent } from "../views/shape";

/** The part of the height of an ellipse, and of the radius of a round corner, that is left without text at each side. */
const CORNER = 1 - Math.SQRT1_2;
const ROUND = new Set(["roundRect", "wedgeRoundRectCallout"]);
const WHOLE = new Set(["rect", "wedgeRectCallout"]);

interface Placed { node: PmNode; pos: number }

function shapesIn(doc: PmNode, from: number, to: number): Placed[] {
  const found: Placed[] = [];
  doc.nodesBetween(from, Math.min(to, doc.content.size), (node, pos) => {
    if (node.type.name === "shape") found.push({ node, pos });
  });
  return found;
}

/** Those that are in both with another text or another size. */
function edited(before: PmNode, after: PmNode): { old: PmNode; now: Placed }[] {
  const start = after.content.findDiffStart(before.content);
  if (start === null) return [];
  const { a, b } = after.content.findDiffEnd(before.content)!;
  const now = shapesIn(after, start, Math.max(a, start + 1));
  if (!now.some(({ node }) => node.attrs.fit)) return [];
  const old = shapesIn(before, start, Math.max(b, start + 1));
  if (old.length !== now.length) return [];
  return now.flatMap((item, index) => {
    const [was, is] = [old[index].node.attrs, item.node.attrs];
    const isSame = was.textDoc === is.textDoc && was.width === is.width && was.height === is.height;
    return is.fit && is.textDoc && was.raw === is.raw && !isSame ? [{ old: old[index].node, now: item }] : [];
  });
}

/** Height that the text of a shape needs, in EMU. */
function heightOf(attrs: ShapeAttrs, view: EditorView, objects: Record<string, NodeViewConstructor>): number {
  const page = view.dom.ownerDocument;
  const host = page.createElement("div");
  host.className = view.dom.className;
  host.style.cssText = "position:absolute;left:0;top:0;height:0;min-height:0;overflow:hidden;visibility:hidden";
  const box = host.appendChild(page.createElement("div"));
  box.className = "dl-textbox";
  box.style.cssText = `position:static;height:auto;width:${attrs.width / EMU_PER_PX}px;padding:${paddingOf(attrs)}`;
  box.append(textBoxContent(attrs.textDoc!, view, objects));
  // Out of the pages, which can be zoomed.
  page.body.append(host);
  const { height } = box.getBoundingClientRect();
  host.remove();
  return height * EMU_PER_PX + (attrs.stroke?.width ?? 0);
}

export function shapeFitPlugin(objects: Record<string, NodeViewConstructor>): Plugin {
  let view: EditorView | null = null;
  const fitted = (old: ShapeAttrs, now: ShapeAttrs): number => {
    const own = heightOf(now, view!, objects);
    if (WHOLE.has(now.geometry)) return own;
    if (now.geometry === "ellipse") return own / (1 - CORNER);
    if (ROUND.has(now.geometry)) {
      const part = (Math.min(50_000, Number(/<a:gd name="adj3?" fmla="val (\d+)"/.exec(now.raw ?? "")?.[1] ?? 16_667)) / 50_000) * CORNER;
      return Math.min(own / (1 - part), own + now.width * part);
    }
    // Any other outline leaves around the text what it left before.
    return Math.max(own, old.height + own - heightOf(old, view!, objects));
  };
  return new Plugin({
    view: (own) => {
      view = own;
      return { destroy: () => { view = null; } };
    },
    appendTransaction(transactions, before: EditorState, after: EditorState) {
      // Undoing brings the height back too.
      if (!view || !transactions.some((tr) => tr.docChanged) || transactions.some((tr) => tr.getMeta("history$"))) return null;
      const tr = after.tr;
      for (const { old, now: { node, pos } } of edited(before.doc, after.doc)) {
        const height = Math.max(1, Math.round(fitted(old.attrs as ShapeAttrs, node.attrs as ShapeAttrs)));
        if (height !== node.attrs.height) tr.setNodeAttribute(pos, "height", height);
      }
      return tr.docChanged ? tr.setMeta("skipTracking", true) : null;
    },
  });
}
