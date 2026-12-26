/**
 * Where a click leaves the cursor when it is not on text: the dots of a tab, a border, the margin, the blank end of a
 * page. The browser leaves its caret where the document cannot follow it, in a place far away, or nowhere, and what is
 * typed next would go wherever the cursor was. Here the nearest line gets it, as in Word.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
interface Point { x: number; y: number }

const outside = (at: number, from: number, to: number) => (at < from ? from - at : at > to ? at - to : 0);
/** The line counts first, and then what is beside. */
const distance = (box: Box, { x, y }: Point) => outside(y, box.top, box.bottom) * 1e5 + outside(x, box.left, box.right);

function nearest<T>(items: Iterable<T>, boxOf: (item: T) => Box | null, point: Point): T | null {
  let found: T | null = null;
  let least = Infinity;
  for (const item of items) {
    const box = boxOf(item);
    const far = box ? distance(box, point) : Infinity;
    if (far < least) [found, least] = [item, far];
  }
  return found;
}

const boxAt = (view: EditorView, pos: number): Box | null => {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return null;
  const box = dom.getBoundingClientRect();
  return box.width || box.height ? box : null;
};

/** Where the lines of a paragraph are, without the objects that are out of them. */
function linesOf(dom: HTMLElement): Box[] {
  const range = dom.ownerDocument.createRange();
  range.selectNodeContents(dom);
  const boxes = Array.from(range.getClientRects()).filter((box) => box.height > 0);
  const key = ({ left, top, right, bottom }: Box) => [left, top, right, bottom].map(Math.round).join();
  const out = new Set(Array.from(dom.querySelectorAll(".dl-anchored, .dl-anchored *"), (element) => key(element.getBoundingClientRect())));
  return out.size ? boxes.filter((box) => !out.has(key(box))) : boxes;
}

/** The paragraph nearest to the point inside `parent`, on the page that was clicked if it has any. */
function nearestBlock(view: EditorView, parent: PmNode, start: number, point: Point, page: Box | null): number {
  const children: { node: PmNode; pos: number }[] = [];
  parent.forEach((node, offset) => {
    if (node.isTextblock || !node.isLeaf) children.push({ node, pos: start + offset });
  });
  const onThePage = (box: Box) => !page || (box.top < page.bottom && box.bottom > page.top);
  const boxOf = ({ pos }: { pos: number }) => {
    const dom = view.nodeDOM(pos);
    // One that goes on in another column has a box where its lines are not.
    if (dom instanceof HTMLElement && dom.querySelector(":scope .dl-shift:not(.dl-anchored)")) return nearest(linesOf(dom).filter(onThePage), (box) => box, point);
    return boxAt(view, pos);
  };
  const onPage = page && children.filter((child) => {
    const box = boxOf(child);
    return box && onThePage(box);
  });
  const child = nearest(onPage?.length ? onPage : children, boxOf, point);
  if (!child) return -1;
  return child.node.isTextblock ? child.pos : nearestBlock(view, child.node, child.pos + 1, point, page);
}

/** The position nearest to the point in the paragraph at `pos`. */
function nearestInLine(view: EditorView, pos: number, point: Point, page: Box | null): number {
  const dom = view.nodeDOM(pos) as HTMLElement;
  const end = pos + view.state.doc.nodeAt(pos)!.nodeSize - 1;
  const boxes = linesOf(dom);
  const onPage = page ? boxes.filter((box) => box.top < page.bottom && box.bottom > page.top) : [];
  const all = onPage.length ? onPage : boxes;
  const beside = nearest(all, (box) => box, point);
  if (!beside) return pos + 1;
  // Next to a tall picture, what counts is the end of its line.
  const line = nearest(all.filter((box) => box.top < beside.bottom - 1 && box.bottom > beside.top + 1), ({ left, right }) => ({ left, right, top: point.y, bottom: point.y }), point)!;
  const within = (at: number, from: number, to: number) => Math.max(from, Math.min(at, to));
  const found = view.posAtCoords({ left: within(point.x, line.left + 0.5, line.right - 0.5), top: within(point.y, line.top + 1, line.bottom - 1) });
  if (found && found.pos > pos && found.pos <= end) {
    const caret = view.coordsAtPos(found.pos);
    if (!outside((caret.top + caret.bottom) / 2, line.top, line.bottom)) return found.pos;
  }
  return nearestLetter(view, dom, line, point) ?? (point.x > line.right || point.y > line.bottom ? end : pos + 1);
}

/** The browser finds nothing where something covers the line, as a floating picture does. */
function nearestLetter(view: EditorView, dom: HTMLElement, line: Box, { x }: Point): number | null {
  let found: (() => number) | null = null;
  let least = Infinity;
  const consider = (box: Box, before: () => number, after: (() => number) | null) => {
    if (outside((box.top + box.bottom) / 2, line.top, line.bottom) || outside((box.left + box.right) / 2, line.left, line.right)) return;
    if (Math.abs(x - box.left) < least) [least, found] = [Math.abs(x - box.left), before];
    if (after && Math.abs(x - box.right) < least) [least, found] = [Math.abs(x - box.right), after];
  };
  const range = dom.ownerDocument.createRange();
  const texts = dom.ownerDocument.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    range.selectNodeContents(node);
    if (node.parentElement?.closest("[contenteditable=false]") || !Array.from(range.getClientRects()).some((box) => box.top < line.bottom && box.bottom > line.top)) continue;
    for (let offset = 0; offset < node.length; offset += 1) {
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      const box = range.getBoundingClientRect();
      // After the space that ends a line, the cursor would be in the next one.
      if (box.width) consider(box, () => view.posAtDOM(node, offset), /\s/.test(node.data[offset]) ? null : () => view.posAtDOM(node, offset + 1));
    }
  }
  const pos = view.posAtDOM(dom, 0);
  view.state.doc.nodeAt(pos - 1)!.descendants((node, offset) => {
    const box = node.isLeaf && !node.isText ? boxAt(view, pos + offset) : null;
    if (box) consider(box, () => pos + offset, () => pos + offset + node.nodeSize);
  });
  return (found as (() => number) | null)?.() ?? null;
}

/** Start of the paragraph around a position, also from inside a field. */
function blockAt(doc: PmNode, pos: number): number {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) if ($pos.node(depth).isTextblock) return $pos.before(depth);
  return -1;
}

/** The node drawn by the innermost element with one: a paragraph, a cell, a table or, outside them all, null. */
function clicked(view: EditorView, target: Element): { node: PmNode; pos: number } | null {
  for (let element: Element | null = target; element && element !== view.dom; element = element.parentElement) {
    const desc = (element as Element & { pmViewDesc?: { node?: PmNode; posBefore: number } }).pmViewDesc;
    if (desc?.node) return { node: desc.node, pos: desc.posBefore };
  }
  return null;
}

function settle(view: EditorView, event: MouseEvent, target: Element): void {
  const point = { x: event.clientX, y: event.clientY };
  (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
  const { doc, selection } = view.state;
  const inside = view.dom.contains(target);
  const on = inside ? clicked(view, target) : null;
  // An object, or a box that is not drawn, is selected by its click. Shapes have a text of their own.
  if (selection instanceof NodeSelection && on && on.pos >= selection.from && on.pos < selection.to) return;
  if (on?.node.type.name === "shape") return;
  const isCursor = selection instanceof TextSelection && selection.empty;
  if (!isCursor && !(selection instanceof NodeSelection) && inside && on?.node.isTextblock) return;

  const sheets = Array.from(view.dom.parentElement?.querySelectorAll(".dl-sheet") ?? [], (sheet) => sheet.getBoundingClientRect());
  const page = sheets.find((box) => point.y >= box.top && point.y <= box.bottom) ?? null;
  let block = on ? blockAt(doc, on.node.isTextblock ? on.pos + 1 : on.pos) : -1;
  if (block < 0) block = on && !on.node.isLeaf ? nearestBlock(view, on.node, on.pos + 1, point, page) : nearestBlock(view, doc, 0, point, page);
  if (block < 0) return;
  if (isCursor && blockAt(doc, selection.head) === block && on?.node.type.name !== "tab") {
    // The browser is right about its own lines, except when it takes one that is not beside the click.
    const caret = view.coordsAtPos(selection.head);
    if (outside(point.y, caret.top, caret.bottom) <= caret.bottom - caret.top) return focus(view);
  }
  const next = TextSelection.create(doc, nearestInLine(view, block, point, page));
  if (!next.eq(selection)) view.dispatch(view.state.tr.setSelection(next));
  focus(view);
}
const focus = (view: EditorView) => {
  if (!view.hasFocus()) view.focus();
};

export function clicksPlugin(inStory = false): Plugin {
  return new Plugin({
    view(view) {
      const page = view.dom.ownerDocument;
      let down: MouseEvent | null = null;
      const press = (event: MouseEvent) => { down = event; };
      const click = (event: MouseEvent) => {
        const { target } = event;
        const start = down;
        down = null;
        if (!start || event.button || event.detail > 1 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!(target instanceof Element) || !view.editable || view.composing) return;
        // Dragging selects, moves or resizes.
        if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 3) return;
        if (!view.dom.contains(target)) {
          // The page and what is around it. Notes answer on their own, and so do scroll bars. A header only opens with a
          // double click, and one leaves the cursor in the nearest line of its page.
          if (inStory || !(target.contains(view.dom) || target.closest(".dl-layer")) || target.closest(".dl-note-slice")) return;
          const box = target.getBoundingClientRect();
          if (event.clientX - box.left > target.clientLeft + target.clientWidth || event.clientY - box.top > target.clientTop + target.clientHeight) return;
          if (target === page.documentElement || target === page.body) return;
        } else if (target.closest(".ProseMirror") !== view.dom) return;
        settle(view, event, target);
      };
      page.addEventListener("mousedown", press, true);
      page.addEventListener("click", click);
      return {
        destroy() {
          page.removeEventListener("mousedown", press, true);
          page.removeEventListener("click", click);
        },
      };
    },
  });
}
