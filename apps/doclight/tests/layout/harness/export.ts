/** The layout on screen in the format of tools/word-qa/README.md, to compare with Word's. */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import type { LayoutEngine } from "@/layout";
import { floatingOf } from "@/layout/floating";

export interface ExportedParagraph { i: number; page: number; y: number; lines: number[]; text: string }
export interface ExportedLayout { pages: number; breaks: { page: number; paragraph: number; offset: number }[]; paragraphs: ExportedParagraph[] }

/** Paragraphs numbered as in the file, where the cells hidden by a vertical merge have one each. */
function paragraphs(doc: PmNode): { node: PmNode; pos: number; i: number }[] {
  const found: { node: PmNode; pos: number; i: number }[] = [];
  let next = 0;
  const visit = (node: PmNode, pos: number) => {
    if (node.isTextblock) found.push({ node, pos, i: next++ });
    else if (node.type.name === "table") {
      // Columns still covered by a cell of an earlier row, with the rows left.
      let covered: { column: number; width: number; rows: number }[] = [];
      node.forEach((row, rowOffset) => {
        let column = 0;
        const above = covered;
        covered = above.filter((cell) => cell.rows > 1).map((cell) => ({ ...cell, rows: cell.rows - 1 }));
        const skip = () => {
          for (let cell; (cell = above.find((item) => item.column === column));) {
            next += 1;
            column += cell.width;
          }
        };
        row.forEach((cell, cellOffset) => {
          skip();
          const width = Number(cell.attrs.colspan ?? 1);
          const rows = Number(cell.attrs.rowspan ?? 1);
          if (rows > 1) covered.push({ column, width, rows: rows - 1 });
          column += width;
          cell.forEach((child, offset) => visit(child, pos + 1 + rowOffset + 1 + cellOffset + 1 + offset));
        });
        skip();
      });
    } else node.forEach((child, offset) => visit(child, pos + 1 + offset));
  };
  doc.forEach((node, offset) => visit(node, offset));
  return found;
}

/** UTF-16 units Word counts for something that is not text. */
function units(node: PmNode): number {
  if (/^bookmark/.test(node.type.name) || floatingOf(node)) return 0;
  if (node.type.name === "rawInline") return node.attrs.title === "noteNumber" ? 1 : String(node.attrs.text ?? "").length;
  if (node.type.name === "math") return [...String(node.attrs.omml).matchAll(/<m:t[^>]*>([^<]*)/g)].reduce((sum, [, text]) => sum + text.length, 0);
  return node.content.size ? 0 : 1;
}

export function exportLayout(view: EditorView, layout: LayoutEngine): ExportedLayout {
  layout.flush();
  const pages = Array.from({ length: layout.info.pageCount }, (_, index) => layout.pageInfo(index + 1)!);
  const origin = view.dom.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(view.dom).marginTop || "0");
  const pageOf = (y: number) => {
    let low = 0;
    let high = pages.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (pages[middle].top <= y) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const result: ExportedLayout = { pages: pages.length, breaks: [], paragraphs: [] };
  const range = document.createRange();
  const started = new Set([1]);
  // Word says that a blank page added for an even or odd section starts at the beginning.
  for (const { page, blank } of pages) {
    if (!blank) continue;
    started.add(page);
    result.breaks.push({ page, paragraph: 0, offset: 0 });
  }
  for (const { node, pos, i } of paragraphs(view.state.doc)) {
    const lines: { offset: number; top: number; bottom: number; right?: number }[] = [];
    const dom = view.nodeDOM(pos);
    // Word counts the text at each side of an object as a line of its own.
    const sides = dom instanceof Element && dom.querySelector(".dl-fill,.dl-lead") !== null;
    let offset = 0;
    let broken = false;
    const add = (rect: DOMRect | undefined, count: number, space = false) => {
      if (rect && rect.height > 0) {
        const middle = (rect.top + rect.bottom) / 2;
        const line = lines.at(-1);
        if (!line || broken || middle > line.bottom || middle < line.top || (sides && !space && line.right !== undefined && rect.left - line.right > 40)) {
          lines.push({ offset, top: rect.top, bottom: rect.bottom, right: rect.right });
        } else if (rect.width > 0 && !(sides && space)) {
          line.bottom = Math.max(line.bottom, rect.bottom);
          line.right = rect.right;
        }
        broken = false;
      }
      offset += count;
    };
    let text = "";
    node.descendants((child, rel) => {
      if (child.isText) {
        const at = view.domAtPos(pos + 1 + rel, 1);
        const walker = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT);
        // The text can be cut into several DOM nodes by decorations.
        const inside = at.node.childNodes[at.offset] ?? at.node;
        walker.currentNode = inside;
        let current = (inside instanceof Text ? inside : walker.nextNode()) as Text;
        let start = at.node instanceof Text ? at.offset : 0;
        for (let read = 0; read < child.text!.length; read += 1) {
          while (start >= current.length) {
            current = walker.nextNode() as Text;
            start = 0;
          }
          range.setStart(current, start);
          range.setEnd(current, start + 1);
          const rects = range.getClientRects();
          add(rects[rects.length - 1], 1, child.text![read] === " ");
          start += 1;
        }
        text += child.text;
        return;
      }
      const count = units(child);
      const el = view.nodeDOM(pos + 1 + rel);
      const isBreak = /Break$/.test(child.type.name);
      if (count) {
        if (isBreak) {
          const { top, bottom } = view.coordsAtPos(pos + 1 + rel, 1);
          add(new DOMRect(0, top, 0, bottom - top), count);
        } else add(el instanceof Element ? el.getClientRects()[0] : undefined, count);
        text += " ";
      }
      if (isBreak) broken = true;
    });
    // An object out of the flow says nothing about where the first line is.
    let first = 0;
    while (first < node.childCount - 1 && floatingOf(node.child(first))) first += 1;
    let lead = 0;
    for (let index = 0; index < first; index += 1) lead += node.child(index).nodeSize;
    const own = view.coordsAtPos(pos + 1 + lead, 1);
    const last = node.lastChild?.type.name;
    if (!lines.length) lines.push({ offset: 0, top: own.top, bottom: own.bottom });
    else if (last === "hardBreak") {
      const { top, bottom } = view.coordsAtPos(pos + 1 + node.content.size, 1);
      lines.push({ offset, top, bottom });
    }
    const placed = lines.map((line) => ({ ...line, page: pageOf((line.top + line.bottom) / 2 - origin) }));
    for (const line of placed) {
      if (started.has(line.page)) continue;
      started.add(line.page);
      result.breaks.push({ page: line.page, paragraph: i, offset: line.offset });
    }
    const [{ page }] = placed;
    const y = Math.round((Math.max(own.top, placed[0].top - 2) - origin - pages[page - 1].top) * 75) / 100;
    result.paragraphs.push({ i, page, y, lines: lines.map((line) => line.offset), text: text.slice(0, 40).trim() });
  }
  result.breaks.sort((a, b) => a.page - b.page);
  return result;
}
