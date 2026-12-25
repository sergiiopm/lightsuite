/**
 * Tab stops in headers, footers and notes, with the rules the editor has for the body.
 * Copies are drawn per page and the page number changes how far a tab goes, so each
 * paragraph carries its stops and the widths are set on every copy.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { ParagraphProps, TabStop } from "@/model/document";
import { PX_PER_TWIP } from "./geometry";

interface Tabs { stops: TabStop[]; indent: number; every: number }

const hasTab = (node: PmNode): boolean => {
  let found = false;
  node.descendants((child) => {
    found ||= child.type.name === "tab";
    return !found;
  });
  return found;
};

/** Every paragraph of `doc` with its element. `root` is `doc` rendered; empty when they do not match. */
export function pairParagraphs(root: HTMLElement, doc: PmNode): [PmNode, HTMLElement][] {
  const nodes: PmNode[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) nodes.push(node);
    return !node.isTextblock;
  });
  // Text boxes have paragraphs of their own.
  const elements = [...root.querySelectorAll<HTMLElement>("p")].filter((el) => !el.closest(".dl-textbox"));
  return elements.length === nodes.length ? nodes.map((node, index) => [node, elements[index]]) : [];
}

/** Notes the stops of the paragraphs that have tabs. */
export function markTabs(paragraphs: [PmNode, HTMLElement][], props: (node: PmNode) => ParagraphProps, defaultStop: number): void {
  for (const [node, element] of paragraphs) {
    if (!hasTab(node)) continue;
    const { tabs, indentLeft } = props(node);
    const value: Tabs = {
      stops: (tabs ?? []).filter((stop) => stop.align !== "bar"), indent: (indentLeft ?? 0) * PX_PER_TWIP, every: (defaultStop || 720) * PX_PER_TWIP,
    };
    element.dataset.tabs = JSON.stringify(value);
  }
}

/** Sets the widths. `root` must be in the page, without zoom. */
export function layoutTabs(root: HTMLElement): void {
  for (const paragraph of root.querySelectorAll<HTMLElement>("p[data-tabs]")) {
    layoutParagraph(paragraph, JSON.parse(paragraph.dataset.tabs!) as Tabs);
  }
}

function layoutParagraph(paragraph: HTMLElement, { stops, indent, every }: Tabs): void {
  const style = getComputedStyle(paragraph);
  const rect = paragraph.getBoundingClientRect();
  // Stops count from the margin, not from the indent.
  const origin = rect.left + Number.parseFloat(style.paddingLeft) - indent;
  const right = rect.right - Number.parseFloat(style.paddingRight) - origin;
  const tabs = [...paragraph.querySelectorAll<HTMLElement>(".dl-tab")].filter((tab) => tab.closest("p") === paragraph);
  tabs.forEach((tab, index) => {
    tab.style.width = "0px";
    const start = tab.getBoundingClientRect().left - origin;
    const stop = stops.find(({ pos }) => pos * PX_PER_TWIP > start + 0.5);
    let end = stop ? stop.pos * PX_PER_TWIP : (Math.floor((start + 0.5) / every) + 1) * every;
    const hanging = indent > start + 0.5 && indent < end;
    if (hanging) end = indent;
    let width = end - start;
    if (stop && !hanging && stop.align !== "left") {
      const range = document.createRange();
      range.setStartAfter(tab);
      if (tabs[index + 1]) range.setEndBefore(tabs[index + 1]);
      else range.setEnd(paragraph, paragraph.childNodes.length);
      if (stop.align === "decimal") range.setEnd(...decimalPoint(range));
      const text = textWidth(range);
      width -= stop.align === "center" ? text / 2 : text;
    }
    // Rounded down: a hair too wide would send the text to the next line.
    tab.style.width = `${Math.floor(Math.max(0, Math.min(width, right - start)) * 64) / 64}px`;
    if (stop?.leader && !hanging) tab.dataset.leader = stop.leader;
    else delete tab.dataset.leader;
  });
}

/** Width of the text of one line. Empty elements around it have no width of their own. */
function textWidth(range: Range): number {
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
  if (!rects.length) return 0;
  return Math.max(...rects.map((rect) => rect.right)) - Math.min(...rects.map((rect) => rect.left));
}

/** Up to the separator of the last number, or to the end when there is none. */
function decimalPoint(range: Range): [Node, number] {
  let at = range.toString().search(/[.,]\d*\D*$/);
  const end: [Node, number] = [range.endContainer, range.endOffset];
  if (at < 0) return end;
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = root instanceof Text ? root : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const length = (node.textContent?.length ?? 0) - from;
    if (length >= at) return [node, from + at];
    at -= length;
  }
  return end;
}
