/**
 * Tab stops. A tab is as wide as the distance to its stop, which is only known once the
 * text is laid out, so widths are set after rendering and only for the paragraphs that
 * changed. The document never holds them.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import type { TabStop } from "@/model/document";
import { getParts } from "../parts";
import { getResolver } from "../styles/resolve";
import { twipsToPt } from "../units";

const PT_TO_PX = 96 / 72;

export class TabView implements NodeView {
  readonly dom: HTMLElement;
  constructor(view: EditorView) {
    this.dom = view.dom.ownerDocument.createElement("span");
    this.dom.className = "dl-tab";
    this.dom.textContent = "\t";
  }
  /** A click can leave the caret of the browser in here, and the document has to know. */
  ignoreMutation({ type }: ViewMutationRecord) {
    return type !== "selection";
  }
}

const cache = new WeakMap<PmNode, boolean>();
function hasTabs(node: PmNode): boolean {
  let found = cache.get(node);
  if (found === undefined) {
    found = false;
    node.descendants((child) => {
      found ||= child.type.name === "tab";
      return !found;
    });
    cache.set(node, found);
  }
  return found;
}

interface Pending { dom: HTMLElement; stops: TabStop[]; indent: number }

function layout(paragraph: Pending, defaultStop: number, scale: number) {
  const { dom, stops, indent } = paragraph;
  const tabs = Array.from(dom.querySelectorAll<HTMLElement>(".dl-tab"));
  // Stops are measured from the text margin, not from the paragraph's indent.
  const style = getComputedStyle(dom);
  const origin = dom.getBoundingClientRect().left / scale + parseFloat(style.paddingLeft) - indent;
  const right = dom.getBoundingClientRect().right / scale - parseFloat(style.paddingRight) - origin;
  for (const [index, tab] of tabs.entries()) {
    tab.style.width = "0px";
    const start = tab.getBoundingClientRect().left / scale - origin;
    const stop = stops.find((candidate) => candidate.align !== "bar" && twipsToPt(candidate.pos) * PT_TO_PX > start + 0.5);
    let position = stop ? twipsToPt(stop.pos) * PT_TO_PX : (Math.floor((start + 0.5) / defaultStop) + 1) * defaultStop;
    if (indent > start + 0.5 && indent < position) position = indent;
    let width = position - start;
    if (stop && stop.align !== "left") {
      const range = dom.ownerDocument.createRange();
      range.setStartAfter(tab);
      if (tabs[index + 1]) range.setEndBefore(tabs[index + 1]);
      else range.setEnd(dom, dom.childNodes.length);
      const text = stop.align === "decimal" ? decimalWidth(range, scale) : range.getBoundingClientRect().width / scale;
      width -= stop.align === "center" ? text / 2 : text;
    }
    width = Math.max(0, Math.min(width, Math.max(0, right - start)));
    tab.style.width = `${Math.round(width * 100) / 100}px`;
    if (stop?.leader) tab.dataset.leader = stop.leader;
    else delete tab.dataset.leader;
  }
}

function decimalWidth(range: Range, scale: number): number {
  const at = range.toString().search(/[.,]\d*\D*$/);
  const full = range.getBoundingClientRect().width / scale;
  if (at < 0) return full;
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const { length } = node.textContent ?? "";
    if (seen + length > at) {
      const part = range.cloneRange();
      part.setEnd(node, at - seen);
      return part.getBoundingClientRect().width / scale;
    }
    seen += length;
  }
  return full;
}

/** Paragraphs laid out per frame when a document opens. */
const BATCH = 200;
const refreshKey = new PluginKey("doclight-tabs");

export function tabsPlugin(): Plugin {
  return new Plugin({
    key: refreshKey,
    view(view) {
      let frame = 0;
      const queue = new Set<PmNode>();
      const positions = new Map<PmNode, number>();
      const page = view.dom.ownerDocument.defaultView;

      const run = () => {
        frame = 0;
        if (view.isDestroyed) return;
        const parts = getParts(view.state);
        const resolver = getResolver(parts);
        const defaultStop = twipsToPt(parts.settings.defaultTabStop || 720) * PT_TO_PX;
        const scale = view.dom.getBoundingClientRect().width / view.dom.offsetWidth || 1;
        let count = 0;
        for (const node of queue) {
          if ((count += 1) > BATCH) break;
          queue.delete(node);
          const pos = positions.get(node)!;
          positions.delete(node);
          if (view.state.doc.nodeAt(pos) !== node) continue;
          const dom = view.nodeDOM(pos);
          if (!(dom instanceof HTMLElement) || !dom.isConnected) continue;
          const props = resolver.resolveParagraph(node.attrs);
          layout({ dom, stops: props.tabs ?? [], indent: twipsToPt(props.indentLeft ?? 0) * PT_TO_PX }, defaultStop, scale);
        }
        if (queue.size) schedule();
      };
      const schedule = () => {
        if (!frame && page) frame = page.requestAnimationFrame(run);
      };
      const collect = (doc: PmNode, old: PmNode | null) => {
        const walk = (node: PmNode, before: PmNode | null, start: number) => {
          let first = 0;
          let last = 0;
          if (before) {
            const shortest = Math.min(node.childCount, before.childCount);
            while (first < shortest && node.child(first) === before.child(first)) first += 1;
            while (last < shortest - first && node.child(node.childCount - 1 - last) === before.child(before.childCount - 1 - last)) last += 1;
          }
          let pos = start;
          for (let index = 0; index < node.childCount - last; index += 1) {
            const child = node.child(index);
            if (index >= first) {
              if (child.isTextblock) {
                if (hasTabs(child)) {
                  queue.add(child);
                  positions.set(child, pos);
                }
              } else if (!child.isLeaf) {
                const same = before && node.childCount === before.childCount ? before.child(index) : null;
                walk(child, same?.type === child.type ? same : null, pos + 1);
              }
            }
            pos += child.nodeSize;
          }
        };
        walk(doc, old, 0);
        if (queue.size) schedule();
      };
      collect(view.state.doc, null);
      return {
        update(_view, previous) {
          const { state } = view;
          const old = getParts(previous);
          const parts = getParts(state);
          if (old.styles !== parts.styles || old.numbering !== parts.numbering) collect(state.doc, null);
          else if (previous.doc !== state.doc) {
            // Paragraphs still waiting moved with the edit.
            if (queue.size) collect(state.doc, null);
            else collect(state.doc, previous.doc);
          }
        },
        destroy() {
          if (frame && page) page.cancelAnimationFrame(frame);
        },
      };
    },
  });
}
