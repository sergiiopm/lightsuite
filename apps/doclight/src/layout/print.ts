/**
 * Printing. Each page becomes a fixed box with a copy of the blocks that show on it, at
 * the coordinates they have on screen, so the browser never decides a break itself.
 */
import type { Box } from "./boxes";
import type { PageLayout } from "./paginate";
import { tableSlice } from "./chrome";
import { flowTop } from "./frames";

export interface PrintSource {
  pages: readonly PageLayout[];
  pageTop(index: number): number;
  root: HTMLElement;
  scale: number;
  element(box: Box): HTMLElement | null;
  overlay(page: PageLayout, index: number): HTMLElement;
  /** What goes under the text, from the overlay. */
  behind(overlay: HTMLElement): HTMLElement[];
}

export function buildPrint(source: PrintSource): HTMLElement {
  const { pages, root, scale } = source;
  const origin = root.getBoundingClientRect();
  const result = document.createElement("div");
  result.className = "dl-print-root";
  const papers = new Map<string, string>();
  const rootClass = root.className.replace(/\bdl-(?:pending|natural|far)\b|\bProseMirror-focused\b/g, "");
  const padding = getComputedStyle(root);
  const textLeft = Number.parseFloat(padding.paddingLeft);
  const textWidth = root.clientWidth - textLeft - Number.parseFloat(padding.paddingRight);

  pages.forEach((page, index) => {
    const { width, height } = page.geometry;
    const size = `${round(width * 0.75)}pt ${round(height * 0.75)}pt`;
    let name = papers.get(size);
    if (!name) papers.set(size, (name = `dl-paper-${papers.size}`));
    const sheet = document.createElement("div");
    sheet.className = "dl-print-page";
    // A hair less than the paper: rounding up would add an empty page.
    sheet.style.cssText = `width:${width}px;height:${height - 1}px;page:${name}`;
    const top = source.pageTop(index);
    if (page.placed.length) {
      const boxes = [...new Set(page.placed.map((placed) => placed.box))].sort((a, b) => a.index - b.index);
      const first = source.element(boxes[0]);
      const last = source.element(boxes.at(-1)!);
      if (first && last) {
        const text = document.createElement("div");
        text.className = `${rootClass} dl-print-text`;
        const firstTop = flowTop(first, scale);
        let y = (firstTop - origin.top) / scale - top;
        let node: HTMLElement | null = first;
        const nodes: HTMLElement[] = [];
        // A float that belongs to the first block goes before it.
        let exclusion = first.previousElementSibling as HTMLElement | null;
        const floats: HTMLElement[] = [];
        while (exclusion?.classList.contains("dl-exclusion")) {
          floats.unshift(exclusion);
          exclusion = exclusion.previousElementSibling as HTMLElement | null;
        }
        while (node) {
          nodes.push(node);
          if (node === last || node.contains(last)) break;
          node = next(node, root);
        }
        nodes.forEach((el, order) => {
          let copy: HTMLElement;
          if (el instanceof HTMLTableElement) {
            const slice = visibleRows(el, origin.top + top * scale, origin.top + (top + height) * scale);
            if (order === 0) y += slice.skipped / scale;
            copy = tableSlice(el, slice.from, slice.to, scale);
            const style = getComputedStyle(el);
            // Cell borders must stop where the text of this page does.
            const box = boxes.find((item) => source.element(item) === el);
            const placed = page.placed.find((item) => item.box === box);
            const start = page.breaks.find((brk) => brk.box === box)?.y ?? placed?.y ?? 0;
            const sliceTop = (el.rows[slice.from].getBoundingClientRect().top - origin.top) / scale - top;
            const from = start - sliceTop - 1;
            const to = (placed?.bottom ?? height) - sliceTop + 1;
            copy.style.clipPath = el.classList.contains("dl-clip")
              ? `polygon(-9999px ${from}px,9999px ${from}px,9999px ${to}px,-9999px ${to}px)`
              : "none";
            copy.style.marginLeft = style.marginLeft;
          } else copy = el.cloneNode(true) as HTMLElement;
          if (order === 0) copy.style.setProperty("margin-top", "0", "important");
          text.append(copy);
        });
        if (floats.length) {
          const start = floats[0].getBoundingClientRect().top;
          const holder = document.createElement("div");
          holder.style.cssText = `height:0;margin-bottom:${(firstTop - start) / scale}px`;
          y = (start - origin.top) / scale - top;
          text.prepend(...floats.map((float) => float.cloneNode(true)));
          (text.children[floats.length] as HTMLElement).style.setProperty("margin-top", `${(firstTop - start) / scale}px`, "important");
        }
        text.style.cssText = `left:${textLeft - page.x}px;top:${y}px;width:${textWidth}px;padding:0;margin:0;min-height:0;transform:none`;
        sheet.append(text);
      }
    }
    const overlay = source.overlay(page, index);
    overlay.style.left = "0";
    overlay.style.top = "0";
    sheet.prepend(...source.behind(overlay));
    sheet.append(overlay);
    result.append(sheet);
  });

  const style = document.createElement("style");
  style.textContent = [...papers].map(([size, name]) => `@page ${name}{size:${size};margin:0}`).join("") +
    `@page{margin:0;size:${[...papers.keys()][0] ?? "auto"}}`;
  result.prepend(style);
  return result;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Next block in reading order; leaves a content control when it ends. */
function next(el: HTMLElement, root: HTMLElement): HTMLElement | null {
  let current: HTMLElement | null = el;
  while (current && !current.nextElementSibling) {
    current = current.parentElement;
    if (!current || current === root) return null;
  }
  return (current?.nextElementSibling as HTMLElement | null) ?? null;
}

function visibleRows(table: HTMLTableElement, top: number, bottom: number): { from: number; to: number; skipped: number } {
  const { rows } = table;
  let from = 0;
  while (from < rows.length - 1 && rows[from].getBoundingClientRect().bottom <= top) from += 1;
  // Merged cells that start above have to come along.
  for (let index = from; index >= 0; index -= 1) {
    for (const cell of rows[index].cells) {
      if (cell.rowSpan > 1 && index + cell.rowSpan > from && index < from) from = index;
    }
  }
  let to = from + 1;
  while (to < rows.length && rows[to].getBoundingClientRect().top < bottom) to += 1;
  return { from, to, skipped: from > 0 ? rows[from].getBoundingClientRect().top - rows[0].getBoundingClientRect().top : 0 };
}
