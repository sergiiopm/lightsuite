/**
 * Reads boxes from the DOM. Never writes, except for one class on the root (`natural`)
 * that switches every spacer off when a table that already has them must be read again.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import type { ParagraphProps } from "@/model/document";
import { floatingOf } from "./floating";
import { flowBottom, flowTop, frameOf } from "./frames";
import { MIN_STRIP } from "./anchors";
import { readFlow, type Beside, type Tabs, type TextFlow } from "./flow";
import { moveBox, type AtomBox, type Box, type Cell, type ForcedBreak, type Line, type Row, type TableBox, type TextBox } from "./boxes";

export interface LineGap {
  /** Position after the last character of the line above. */
  pos: number;
  gap: number;
  /** The gap is inside a manual break, not under a line. */
  manual: boolean;
}

export interface MeasureHost {
  view: EditorView;
  scale(): number;
  props(node: PmNode): ParagraphProps;
  /** Distance between the default tab stops, pixels. */
  tabStop(): number;
  /** Spacers inside a paragraph, as they are in the DOM now. */
  lineGaps(from: number, to: number): LineGap[];
  /** The block carries a spacer above it. */
  hasTopGap(pos: number): boolean;
  hasGaps(from: number, to: number): boolean;
  /** Whether part of a paragraph is drawn in another column. */
  hasShift(from: number, to: number): boolean;
  /** Where to draw a copy of a block, in a column of any width. */
  copyHost(): HTMLElement;
  /** Down to what the browser can represent. */
  floor(value: number): number;
}

interface BlockCss {
  before: number;
  after: number;
  line: number;
  /** Padding and borders above and below the text. */
  top: number;
  bottom: number;
  painted: boolean;
}

const num = (value: string) => Number.parseFloat(value) || 0;
export const NATURAL = "dl-natural";
const LAYOUT_CLASS = /\bdl-(?:brk|inset|narrow|anchored-host)\b/g;
/** Wider than any column. */
const BESIDE = ".dl-lead,.dl-fill,.dl-spread,.dl-rise";
const COPY_WIDTH = 4000;
/** Letters from which a paragraph is long, and cuts from which it is worth keeping them after an edit. */
const LONG_TEXT = 4000;
const MANY_CUTS = 3;
const isBookmark = (node: PmNode) => node.type.name === "bookmarkStart" || node.type.name === "bookmarkEnd";

/** Pictures, equations and the like among the text. */
function holdsObjects(node: PmNode): boolean {
  let found = false;
  node.descendants((child) => { found ||= child.isLeaf && /^(?:image|shape|math|raw)/.test(child.type.name) && !floatingOf(child); });
  return found;
}

/** Their elements. */
const OBJECTS = ".dl-image-box,.dl-shape,.dl-raw-object,.dl-drawn,.dl-math";

/** Without anything that takes room in a line. */
function isBare(node: PmNode): boolean {
  let bare = true;
  node.forEach((child) => { bare &&= isBookmark(child) || floatingOf(child) !== null; });
  return bare;
}

/** Groups the rectangles of a paragraph, in text order, into lines. */
export function groupLines(rects: readonly { top: number; bottom: number }[]): { top: number; bottom: number; first: number }[] {
  const lines: { top: number; bottom: number; first: number }[] = [];
  let current: { top: number; bottom: number; first: number } | undefined;
  for (const rect of rects) {
    if (rect.bottom - rect.top < 0.5) continue;
    const middle = (rect.top + rect.bottom) / 2;
    if (!current || middle > current.bottom) {
      current = { top: rect.top, bottom: rect.bottom, first: rect.top };
      lines.push(current);
    } else {
      current.top = Math.min(current.top, rect.top);
      current.bottom = Math.max(current.bottom, rect.bottom);
    }
  }
  return lines;
}

/** Line boxes from the text rectangles; `ideal` is the line height the styles ask for. */
export function lineBoxes(
  text: { top: number; bottom: number; first: number }[], height: number, padTop: number, padBottom: number, ideal: number,
): Line[] {
  const count = text.length;
  const inner = height - padTop - padBottom;
  if (count === 0) return [{ top: 0, bottom: height, fitTop: 0, fitBottom: height, notes: [] }];
  const uniform = ideal > 0 && Math.abs(inner - count * ideal) < 0.05 * count + 0.05;
  const lines: Line[] = [];
  for (let index = 0; index < count; index += 1) {
    const last = index === count - 1;
    const bottom = last ? height : uniform
      ? padTop + (inner * (index + 1)) / count
      : (text[index].bottom + text[index + 1].top) / 2;
    const fitBottom = uniform ? padTop + ideal * (index + 1) + (last ? padBottom : 0) : quarter(bottom);
    const previous = lines.at(-1);
    lines.push({ top: previous?.bottom ?? 0, bottom, fitTop: previous?.fitBottom ?? 0, fitBottom, notes: [] });
  }
  return lines;
}

const quarter = (value: number) => Math.round(value * 4) / 4;

/** Ends a section and has nothing else in it. */
export const isSectionMark = (node: PmNode): boolean => Boolean(node.attrs.sectionId) && node.content.size === 0;

export class Measurer {
  private readonly css = new Map<string, BlockCss>();
  private natural = false;

  constructor(private readonly host: MeasureHost) {}

  clearCache(): void {
    this.css.clear();
    this.heights.clear();
    this.rowHeights.clear();
    this.round += 1;
    this.leads.clear();
  }

  /** Spacers are off from here until `leaveNatural`. */
  enterNatural(): void {
    if (this.natural) return;
    this.natural = true;
    this.host.view.dom.classList.add(NATURAL);
  }
  leaveNatural(): void {
    if (!this.natural) return;
    this.natural = false;
    this.host.view.dom.classList.remove(NATURAL);
  }

  private blockCss(el: HTMLElement, cacheable: boolean, hasGap: boolean): BlockCss {
    const key = `${el.className.replace(LAYOUT_CLASS, "").trim()}|${(el.getAttribute("style") ?? "").replace(/--dl-(?:gap|sr|sn|dx)[^;]*;?/g, "").trim()}`;
    const known = cacheable ? this.css.get(key) : undefined;
    if (known) return known;
    if (hasGap) this.enterNatural();
    const style = getComputedStyle(el);
    const css: BlockCss = {
      before: num(style.marginTop),
      after: num(style.marginBottom),
      line: num(style.lineHeight),
      top: num(style.paddingTop) + num(style.borderTopWidth),
      bottom: num(style.paddingBottom) + num(style.borderBottomWidth),
      painted: !/^(?:transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor) ||
        ["borderTopWidth", "borderLeftWidth", "borderRightWidth", "borderBottomWidth"]
          .some((side) => num(style[side as "borderTopWidth"]) > 0),
    };
    if (cacheable) this.css.set(key, css);
    return css;
  }

  /**
   * Space on screen for a margin of `own`. The browser cuts it to its own units, so it is
   * learned from the first pair of blocks: far down a long document client coordinates
   * lose their last decimals, and next to a page break there is nothing to measure.
   */
  leadFor(own: number, measured?: number): number {
    const known = this.leads.get(own);
    if (known !== undefined) return known;
    if (measured === undefined) return this.host.floor(own);
    this.leads.set(own, measured);
    return measured;
  }

  /**
   * The same for the height of rows: far down, a row measures a few hundredths more or less
   * than its twin near the top, and over hundreds of tables that adds up.
   */
  private settled(height: number): number {
    if (!Number.isInteger(devicePixelRatio)) return height;
    const step = Math.round(height * 16);
    for (const key of [step, step - 1, step + 1]) {
      const known = this.rowHeights.get(key);
      if (known !== undefined && Math.abs(known - height) < 0.04) return known;
    }
    this.rowHeights.set(step, height);
    return height;
  }

  /** `previous` is the box above in the same flow; `origin`, the top of the cell when there is none. */
  box(node: PmNode, pos: number, el: HTMLElement, previous: { box: Box; el: HTMLElement } | null, origin: number | null, nested = false): Box {
    const { host } = this;
    const scale = host.scale();
    const isText = node.isTextblock;
    const topGap = !nested && host.hasTopGap(pos);
    if (node.type.name === "table" && host.hasGaps(pos, pos + node.nodeSize)) this.enterNatural();
    const css = this.blockCss(el, isText && !nested && !node.attrs.sectionId, topGap);
    const rect = el.getBoundingClientRect();
    const gaps = isText && !this.natural ? host.lineGaps(pos, pos + node.nodeSize) : [];
    const h = rect.height / scale - gaps.reduce((sum, gap) => sum + gap.gap, 0);
    const own = Math.max(css.before, previous?.box.after ?? 0);
    let lead = this.leadFor(own);
    if (previous && (!topGap || this.natural)) lead = (flowTop(el, scale) - flowBottom(previous.el, scale)) / scale;
    else if (!previous) lead = origin === null ? css.before : (rect.top - origin) / scale;
    if (previous && Math.abs(lead - own) < 0.1) lead = this.leadFor(own, lead);
    // Margins that no longer look like the styles say belong to an object beside the text.
    const fitLead = Math.abs(lead - own) < 0.1 ? own : quarter(lead);
    const base = {
      node, index: 0, pos, h, fit: quarter(h), lead, fitLead, before: css.before, after: css.after,
      keepNext: false, breakBefore: false, sectionEnd: null, notes: [] as string[], endnotes: [] as string[], anchors: [] as number[],
      across: () => {
        if (isText) return { left: 0, right: isBare(node) ? MIN_STRIP : Infinity };
        const left = num(getComputedStyle(el).marginLeft);
        return { left, right: left + el.getBoundingClientRect().width / host.scale() };
      },
    };
    node.descendants((child, rel) => {
      if (child.type.name === "footnoteRef") base.notes.push(String(child.attrs.noteId));
      else if (child.type.name === "endnoteRef") base.endnotes.push(String(child.attrs.noteId));
      else if (child.isInline && floatingOf(child)) base.anchors.push(rel + 1);
    });
    if (isText) {
      const box = this.textBox(base, node, el, css);
      // Measured with the spaces that take the text around an object that may be gone.
      if (!nested && el.querySelector(BESIDE)) box.plan = { flow: null, lines: [], widths: [] };
      if (isSectionMark(node) && previous?.box.kind === "text" && !previous.box.sectionEnd) {
        box.mark = true;
        box.fit = 0;
      }
      const frame = nested ? null : frameOf(node);
      if (frame) {
        const line: Line = { top: 0, bottom: 0, fitTop: 0, fitBottom: 0, notes: box.notes };
        Object.assign(box, { frame, h: 0, fit: 0, keepNext: true, keepLines: true, lines: () => [line] } satisfies Partial<TextBox>);
      } else if (previous?.box.frame) box.head = previous.box.frame.dropLines;
      return box;
    }
    if (node.type.name === "table" && el instanceof HTMLTableElement) return this.tableBox(base, node, el);
    const atom: AtomBox = { ...base, kind: "atom" };
    return atom;
  }

  private textBox(base: Omit<AtomBox, "kind">, node: PmNode, el: HTMLElement, css: BlockCss): TextBox {
    const props = this.host.props(node);
    const forced: ForcedBreak[] = [];
    node.descendants((child, rel) => {
      if (child.type.name !== "pageBreak" && child.type.name !== "columnBreak") return;
      forced.push({ kind: child.type.name === "pageBreak" ? "page" : "column", rel, atEnd: false });
    });
    const last = forced.at(-1);
    if (last) {
      last.atEnd = true;
      node.nodesBetween(last.rel + 1, node.content.size, (child, rel) => {
        if (child.isInline && rel > last.rel && !isBookmark(child)) last.atEnd = false;
      });
    }
    const inner = base.h - css.top - css.bottom;
    const count = css.line > 0 ? Math.round(inner / css.line) : 0;
    const uniform = count > 0 && Math.abs(inner - count * css.line) < 0.05 * count + 0.05;
    if (uniform && Number.isInteger(devicePixelRatio)) {
      // Same lines, same height. The first one measured is the one nearest the top, where
      // client coordinates keep all their decimals. With a fractional pixel ratio lines snap to
      // pixels depending on where they are, so there the measure stands.
      const key = `${count}|${css.line}|${css.top}|${css.bottom}`;
      const known = this.heights.get(key);
      if (known !== undefined && Math.abs(known - base.h) < 0.05) base.h = known;
      else this.heights.set(key, base.h);
    }
    /** Of a line on screen. */
    const unit = count > 0 ? (base.h - css.top - css.bottom) / count : css.line;
    const box: TextBox = {
      ...base, kind: "text", uniform, line: css.line, padTop: css.top,
      fit: uniform ? count * css.line + css.top + css.bottom : base.fit,
      keepNext: Boolean(props.keepNext), keepLines: Boolean(props.keepLines), widow: props.widowControl !== false, head: 0,
      breakBefore: Boolean(props.pageBreakBefore), sectionEnd: (node.attrs.sectionId as string | null) ?? null,
      forced, painted: css.painted,
      lines: () => this.detail(box, el, css).lines,
      forcedLine: (index) => this.detail(box, el, css).forcedLines[index],
      lineStart: (index) => this.lineStart(box, el, css, index),
      reflow: (width, from, around) => this.reflow(box, el, css, unit, width, from, around),
      lineOf: (offset) => (box.plan?.flow ? box.plan.flow.lineAt(box.plan.lines, offset) : 0),
    };
    return box;
  }

  /** Lines of a paragraph for a column of its section, without asking the browser to lay it out. */
  private reflow(
    box: TextBox, el: HTMLElement, css: BlockCss, unit: number, width: number, from: number, around?: { beside: Beside; top: number },
  ): void {
    // The lines are not all the same with something in them that is not text, whatever the height of the paragraph.
    const even = box.uniform && !holdsObjects(box.node);
    let flow = box.frame || box.mark ? null : this.flowOf(box.node, box.pos, el, even);
    const kept = box.plan?.lines.slice(0, from) ?? [];
    const widths = box.plan?.widths.slice(0, from) ?? [];
    let lines = null;
    for (let tries = 0; flow && !lines && tries < 2; tries += 1) {
      // A word wider than the column is cut.
      if (tries) flow = this.flowOf(box.node, box.pos, el, even, width - flow.insets);
      if (!flow) break;
      // Lines kept from a paragraph that had no plan until now are those of its own width.
      if (kept.length < from) {
        kept.push(...(flow.around(width - flow.insets, unit, 0, () => [], 0) ?? []).slice(kept.length, from));
        while (widths.length < kept.length) widths.push(width);
      }
      const inset = around ? this.contentLeft(el) : 0;
      const beside: Beside = around
        ? (top, bottom) => around.beside(top, bottom).map((span) => ({ ...span, left: span.left - inset, right: span.right - inset }))
        : () => [];
      lines = flow.around(width - flow.insets, unit, (around?.top ?? 0) + (from ? 0 : css.top), beside, around ? MIN_STRIP : 0, kept);
    }
    if (!flow || !lines) {
      box.plan = { flow: null, lines: [], widths: [width] };
      if (box.frame || box.forced.length || box.mark) return;
      const height = this.heightAt(el, width);
      Object.assign(box, { h: height, fit: box.uniform ? box.fit * (height / box.h) : quarter(height) });
      const line: Line = { top: 0, bottom: height, fitTop: 0, fitBottom: box.fit, notes: box.notes };
      box.lines = () => [line];
      return;
    }
    while (widths.length < lines.length) widths.push(width);
    box.plan = { flow, lines, widths };
    const count = lines.length;
    let [y, fitY] = [css.top, css.top];
    const made = lines.map(({ rise = 0, height }, index): Line => {
      const [top, fitTop] = index ? [y, fitY] : [0, 0];
      y += rise + (height ?? unit);
      fitY += rise + (height === undefined ? css.line : quarter(height));
      const below = index === count - 1 ? css.bottom : 0;
      return { top, bottom: y + below, fitTop, fitBottom: fitY + below, notes: [] };
    });
    box.h = y + css.bottom;
    box.fit = fitY + css.bottom;
    if (box.notes.length) {
      box.node.descendants((child, rel) => {
        if (child.type.name !== "footnoteRef") return;
        let at = count - 1;
        while (at > 0 && lines[at].start > rel) at -= 1;
        made[at].notes.push(String(child.attrs.noteId));
      });
    }
    box.lines = () => made;
    box.lineStart = (index) => (index < count ? lines[index].start : box.node.content.size);
    box.forcedLine = (index) => {
      const line = lines.findIndex(({ start }) => start > box.forced[index].rel);
      return line < 0 ? count : line;
    };
  }

  /** From the left of the column to the text of a paragraph. */
  contentLeft(el: HTMLElement): number {
    const style = getComputedStyle(el);
    return num(style.marginLeft) + num(style.borderLeftWidth) + num(style.paddingLeft);
  }

  private readonly flows = new WeakMap<PmNode, { flow: TextFlow | null; round: number; most: number }>();
  private round = 0;

  /** Words of a paragraph, or null when its lines cannot be worked out. */
  flowOf(node: PmNode, pos: number, el: HTMLElement, uniform = true, most = Infinity): TextFlow | null {
    const known = this.flows.get(node);
    if (known && known.round === this.round && known.most === most) return known.flow;
    const copy = this.copy(el, COPY_WIDTH);
    // The style rules for spaces go by the alignment.
    copy.style.setProperty("--dl-ws", getComputedStyle(el).getPropertyValue("--dl-ws"));
    Object.assign(copy.style, { whiteSpace: "pre", textAlign: "left" });
    const flow = readFlow(node, copy, COPY_WIDTH, (rel) => {
      const dom = this.host.view.nodeDOM(pos + 1 + rel);
      return dom instanceof HTMLElement && el.contains(dom) ? twin(dom, el, copy) : null;
    }, { heights: !uniform, tabs: this.tabsOf(node), most });
    copy.parentElement!.remove();
    this.flows.set(node, { flow, round: this.round, most });
    return flow;
  }

  private tabsOf(node: PmNode): Tabs {
    const { tabs = [], indentLeft = 0 } = this.host.props(node);
    const px = (twips: number) => twips / 15;
    return {
      stops: tabs.filter(({ align }) => align !== "bar").map(({ pos, align }) => ({ at: px(pos), align })), indent: px(indentLeft), every: this.host.tabStop(),
    };
  }

  private heightAt(el: HTMLElement, width: number): number {
    const copy = this.copy(el, width);
    const { height } = copy.getBoundingClientRect();
    copy.parentElement!.remove();
    return height;
  }

  private copy(el: HTMLElement, width: number): HTMLElement {
    const room = document.createElement("div");
    Object.assign(room.style, { width: `${width}px`, whiteSpace: "pre-wrap" });
    const copy = el.cloneNode(true) as HTMLElement;
    copy.classList.remove("dl-brk", "dl-narrow", "dl-inset", "dl-col");
    for (const mark of copy.querySelectorAll<HTMLElement>(".dl-spread,.dl-fill,.dl-lead,.dl-shift,.dl-line-gap,.dl-rise")) {
      if (mark.classList.contains("dl-spread")) mark.style.removeProperty("--dl-ws");
      mark.classList.remove("dl-spread", "dl-fill", "dl-lead", "dl-shift", "dl-line-gap", "dl-rise");
    }
    room.append(copy);
    this.host.copyHost().append(room);
    return copy;
  }

  private readonly leads = new Map<number, number>();
  private readonly heights = new Map<string, number>();
  private readonly rowHeights = new Map<number, number>();
  private readonly details = new WeakMap<TextBox, { lines: Line[]; forcedLines: number[]; starts: Map<number, number> }>();

  /** The spacers of a paragraph are found once for each state of the document: there may be hundreds. */
  private spacers: { box: TextBox; state: unknown; scale: number; gaps: { after: number; gap: number }[] } | null = null;

  private spacersOf(box: TextBox, top: number): { after: number; gap: number }[] {
    const { view } = this.host;
    const scale = this.host.scale();
    const known = this.spacers;
    if (known && known.box === box && known.state === view.state && known.scale === scale) return known.gaps;
    const gaps = this.host.lineGaps(box.pos, box.pos + box.node.nodeSize).map(({ pos, gap, manual }) => {
      const rect = view.coordsAtPos(pos, -1);
      // A manual break is as tall as its own gap; any other gap comes under the line of `pos`.
      const middle = manual ? rect.top : (rect.top + rect.bottom) / 2;
      return { after: middle - top + (gap * scale) / 2, gap };
    });
    this.spacers = { box, state: view.state, scale, gaps };
    return gaps;
  }

  /** Client coordinates to a height inside the box, without the spacers above that point. */
  private reader(box: TextBox, el: HTMLElement): (y: number) => number {
    // Lines moved to another column are out of order on screen.
    if (this.host.hasShift(box.pos, box.pos + box.node.nodeSize)) this.enterNatural();
    const scale = this.host.scale();
    const { top } = el.getBoundingClientRect();
    if (this.natural) return (y) => (y - top) / scale;
    const gaps = this.spacersOf(box, top);
    return (y) => {
      let value = (y - top) / scale;
      for (const gap of gaps) if (y - top > gap.after) value -= gap.gap;
      return value;
    };
  }

  private detail(box: TextBox, el: HTMLElement, css: BlockCss) {
    let detail = this.details.get(box);
    if (detail) return detail;
    const read = this.reader(box, el);
    const range = document.createRange();
    const rects: { top: number; bottom: number }[] = [];
    const collect = () => {
      for (const rect of range.getClientRects()) {
        if (rect.height > 0) rects.push({ top: read(rect.top), bottom: read(rect.bottom) });
      }
    };
    if (box.anchors.length || holdsObjects(box.node)) {
      // One by one: what is around several objects is only as tall as its letters. Those out of the flow do not make lines.
      const visit = (node: Node) => {
        if (node instanceof Element && node.classList.contains("dl-anchored")) return;
        if (node.firstChild && !(node instanceof Element && node.matches(OBJECTS))) return node.childNodes.forEach(visit);
        range.selectNode(node);
        collect();
      };
      el.childNodes.forEach(visit);
    } else {
      range.selectNodeContents(el);
      collect();
    }
    const lines = lineBoxes(groupLines(rects), box.h, css.top, css.bottom, css.line);
    const lineAt = (y: number) => {
      const index = lines.findIndex((line) => y < line.bottom);
      return index < 0 ? lines.length - 1 : index;
    };
    const nodeEl = (rel: number) => this.host.view.nodeDOM(box.pos + 1 + rel) as HTMLElement | null;
    const forcedLines = box.forced.map(({ rel }) => {
      const breakEl = nodeEl(rel);
      if (!breakEl) return lines.length;
      const y = read(breakEl.getBoundingClientRect().top);
      const index = lines.findIndex((line) => (line.top + line.bottom) / 2 > y);
      return index < 0 ? lines.length : index;
    });
    if (box.notes.length) {
      box.node.descendants((child, rel) => {
        if (child.type.name !== "footnoteRef") return;
        const rect = nodeEl(rel)?.getBoundingClientRect();
        if (rect) lines[lineAt(read((rect.top + rect.bottom) / 2))].notes.push(String(child.attrs.noteId));
      });
    }
    detail = { lines, forcedLines, starts: new Map() };
    this.details.set(box, detail);
    return detail;
  }

  /** Where the lines of a paragraph started before an edit, for the paragraph it became. */
  private readonly before = new WeakMap<TextBox, { starts: Map<number, number>; lines: number; same: number; grown: number; size: number }>();

  /** `box` is `old` after an edit of its text. The lines above the edit have not moved and the rest are near where they were. */
  inherit(box: Box, old: Box): void {
    if (box.kind !== "text" || old.kind !== "text" || box.node.attrs !== old.node.attrs) return;
    const known = this.details.get(old);
    if (!known || known.starts.size < MANY_CUTS) return;
    const same = box.node.content.findDiffStart(old.node.content);
    if (same === null) return;
    const { size } = old.node.content;
    this.before.set(box, { starts: known.starts, lines: known.lines.length, same, grown: box.node.content.size - size, size });
  }

  /** Whether the place is certain, and if not, how far it can be expected. */
  private expect(box: TextBox, index: number, lines: number): { at: number; exact: boolean; step: number } | null {
    const old = this.before.get(box);
    const start = old?.starts.get(index);
    if (!old || start === undefined) return null;
    // With a later line above the edit, nothing before that line has changed.
    if (start < old.same) for (const [line, at] of old.starts) if (line > index && at <= old.same) return { at: start, exact: true, step: 1 };
    const shift = old.grown - Math.round(((lines - old.lines) * old.size) / old.lines);
    return { at: start < old.same ? start : start + shift, exact: false, step: lines === old.lines ? 1 : 16 };
  }

  /**
   * Offset in the paragraph where a line starts, by bisection on the vertical place of each
   * position. Every look costs more the longer the paragraph is, so in long ones it begins
   * around where the line should be.
   */
  private lineStart(box: TextBox, el: HTMLElement, css: BlockCss, index: number): number {
    const detail = this.detail(box, el, css);
    const known = detail.starts.get(index);
    if (known !== undefined) return known;
    const { view } = this.host;
    const size = box.node.content.size;
    let low = 0;
    let high = size;
    if (size > LONG_TEXT) {
      const expected = this.expect(box, index, detail.lines.length);
      if (expected?.exact) {
        detail.starts.set(index, expected.at);
        return expected.at;
      }
    }
    const read = this.reader(box, el);
    const limit = detail.lines[index]?.top ?? Infinity;
    const reaches = (offset: number) => {
      const rect = view.coordsAtPos(box.pos + 1 + offset, 1);
      return read((rect.top + rect.bottom) / 2) > limit;
    };
    if (size > LONG_TEXT) {
      let line = 0;
      let ending = detail.lines.length;
      for (const [at, start] of detail.starts) {
        if (at < index && at > line) [line, low] = [at, start];
        if (at > index && at < ending) [ending, high] = [at, start];
      }
      const expected = this.expect(box, index, detail.lines.length);
      const guess = expected?.at ?? Math.round(low + ((high - low) * (index - line)) / (ending - line));
      let step = expected?.step ?? 16;
      const at = Math.min(Math.max(guess, low), high - 1);
      if (reaches(at)) {
        high = at;
        while (high - step > low && reaches(high - step)) {
          high -= step;
          step *= 4;
        }
        low = Math.max(low, high - step + 1);
      } else {
        low = at + 1;
        while (low + step < high && !reaches(low + step)) {
          low += step + 1;
          step *= 4;
        }
        high = Math.min(high, low + step);
      }
    }
    while (low < high) {
      const middle = (low + high) >> 1;
      if (reaches(middle)) high = middle;
      else low = middle + 1;
    }
    detail.starts.set(index, low);
    return low;
  }

  private tableBox(base: Omit<AtomBox, "kind">, node: PmNode, el: HTMLTableElement): TableBox {
    const scale = this.host.scale();
    const { top } = el.getBoundingClientRect();
    const rows: Row[] = [];
    const starts: number[] = [];
    let leadingHeaders = true;
    let headerRows = 0;
    let fitBottom = 0;
    /** Cells that reach below the row they start in. */
    const tall: { row: number; index: number; until: number }[] = [];
    const cellCache = new Map<number, Cell[]>();
    const cellsOf = (index: number): Cell[] => {
      let cells = cellCache.get(index);
      if (!cells) {
        // Another part of the table may have spacers by now.
        if (this.host.hasGaps(box.pos, box.pos + box.node.nodeSize)) this.enterNatural();
        cells = this.cells(box.node.child(index), box.pos + 1 + starts[index], el.rows[index], index);
        cellCache.set(index, cells);
      }
      return cells;
    };
    node.forEach((row, offset, index) => {
      const rect = el.rows[index]?.getBoundingClientRect();
      const above = rows.at(-1);
      const start = rect ? (rect.top - top) / scale : 0;
      const rowTop = above && Math.abs(start - above.bottom) < 0.1 ? above.bottom : start;
      const rowBottom = rowTop + (rect ? this.settled((rect.bottom - rect.top) / scale) : 0);
      const fitTop = fitBottom;
      fitBottom += quarter(rowBottom - rowTop);
      starts.push(offset);
      if (row.attrs.header && leadingHeaders) headerRows += 1;
      else leadingHeaders = false;
      const notes: string[] = [];
      if (base.notes.length) {
        row.descendants((child) => {
          if (child.type.name === "footnoteRef") notes.push(String(child.attrs.noteId));
        });
      }
      let keepNext = row.childCount > 0;
      row.forEach((cell, _offset, cellIndex) => {
        const first = cell.firstChild;
        keepNext &&= Boolean(first?.isTextblock && this.host.props(first).keepNext);
        const span = Number(cell.attrs.rowspan) || 1;
        if (span > 1) tall.push({ row: index, index: cellIndex, until: index + span });
      });
      const reaching = tall.filter((cell) => cell.row < index && cell.until > index);
      const height = row.attrs.height as { value: number; rule: string } | null;
      rows.push({
        top: rowTop, bottom: rowBottom, fitTop, fitBottom, keepNext, notes,
        cantSplit: Boolean(row.attrs.cantSplit) || height?.rule === "exact",
        sized: Boolean(height && height.value > 0),
        cells: () => cellsOf(index),
        spanning: () => reaching.map((cell) => cellsOf(cell.row)[cell.index]),
      });
    });
    if (headerRows === rows.length) headerRows = 0;
    const end = rows.at(-1)?.bottom ?? 0;
    if (Math.abs(end - base.h) < 0.1) base.h = end;
    const box: TableBox = {
      ...base, kind: "table", rows, headerRows, keepNext: rows.at(-1)?.keepNext ?? false,
      move(by) {
        for (const cells of cellCache.values()) moveCells(cells, by);
      },
      adopt(next) {
        const old = box.node;
        box.node = next;
        next.forEach((row, offset, index) => {
          const cells = cellCache.get(index);
          if (row !== old.child(index)) cellCache.delete(index);
          else if (cells) moveCells(cells, offset - starts[index]);
          starts[index] = offset;
        });
      },
    };
    return box;
  }

  private cells(row: PmNode, pos: number, tr: HTMLTableRowElement | undefined, index: number): Cell[] {
    const scale = this.host.scale();
    const cells: Cell[] = [];
    /** What the fullest cell leaves below its text: the bottom border. */
    let slack = Infinity;
    row.forEach((node, offset, cellIndex) => {
      const td = tr?.cells[cellIndex];
      const cellPos = pos + 1 + offset;
      const cell: Cell = {
        node, pos: cellPos, row: index, rowspan: Number(node.attrs.rowspan) || 1,
        padding: 0, padTop: 0, padBottom: 0, boxes: [],
      };
      cells.push(cell);
      if (!td) return;
      const style = getComputedStyle(td);
      const rect = td.getBoundingClientRect();
      cell.padding = num(style.paddingTop);
      // Collapsed borders give each cell a share the computed style does not tell.
      let border = td.clientTop;
      const inside = td.firstElementChild;
      if (inside && style.verticalAlign === "top") {
        const start = (inside.getBoundingClientRect().top - rect.top) / scale - num(getComputedStyle(inside).marginTop);
        if (Math.abs(start - cell.padding - border) <= 1.5) border = start - cell.padding;
      }
      cell.padTop = cell.padding + border;
      cell.padBottom = num(style.paddingBottom);
      const lastChild = td.lastElementChild;
      if (lastChild && cell.rowspan === 1) {
        const end = lastChild.getBoundingClientRect().bottom / scale + num(getComputedStyle(lastChild).marginBottom);
        slack = Math.min(slack, rect.bottom / scale - end - cell.padBottom);
      }
      const origin = rect.top + cell.padTop * scale;
      let previous: { box: Box; el: HTMLElement } | null = null;
      for (const { node: child, pos: childPos } of flatten(node, cellPos + 1)) {
        const el = this.host.view.nodeDOM(childPos);
        if (!(el instanceof HTMLElement)) continue;
        const block = blockElement(el);
        const box = this.box(child, childPos, block, previous, origin, true);
        box.index = cell.boxes.length;
        cell.boxes.push(box);
        previous = { box, el: block };
      }
      if (style.verticalAlign !== "top" && cell.boxes[0]) {
        // Alignment moves the content; when a cell is cut it goes back to the top.
        cell.boxes[0].lead = cell.boxes[0].before;
        cell.boxes[0].fitLead = cell.boxes[0].before;
      }
    });
    if (slack > 0 && slack < 4) for (const cell of cells) cell.padBottom += slack;
    return cells;
  }
}

function moveCells(cells: readonly Cell[], by: number): void {
  if (!by) return;
  for (const cell of cells) {
    cell.pos += by;
    for (const inner of cell.boxes) moveBox(inner, inner.pos + by);
  }
}

/** Whether two versions of a block differ in text alone, with nothing in it that the layout looks at. */
export function onlyTextDiffers(a: PmNode, b: PmNode): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.attrs !== b.attrs) return false;
  if (a.isTextblock) return plain(a) && plain(b);
  if (a.childCount !== b.childCount) return false;
  for (let index = 0; index < a.childCount; index += 1) if (!onlyTextDiffers(a.child(index), b.child(index))) return false;
  return true;
}
function plain(block: PmNode): boolean {
  let found = true;
  block.descendants((node) => {
    if (!node.isText && (node.attrs.anchor || /^(?:footnoteRef|endnoteRef|pageBreak|columnBreak)$/.test(node.type.name))) found = false;
    return found;
  });
  return found;
}

/** The same element in a copy of `root`. */
function twin(element: HTMLElement, root: HTMLElement, copy: HTMLElement): HTMLElement | null {
  const path: number[] = [];
  for (let at: Element = element; at !== root; at = at.parentElement!) path.unshift([...at.parentElement!.children].indexOf(at));
  let found: Element | undefined = copy;
  for (const index of path) found = found?.children[index];
  return found instanceof HTMLElement ? found : null;
}

/** Table views may wrap the table to add handles. */
export function blockElement(el: HTMLElement): HTMLElement {
  if (el instanceof HTMLTableElement || !el.querySelector) return el;
  if (el.tagName !== "DIV" || el.classList.contains("dl-raw-block")) return el;
  return (el.querySelector(":scope > table") as HTMLElement | null) ?? el;
}

export interface FlatBlock { node: PmNode; pos: number }

/** Blocks in reading order, with content controls opened. `base` is the position of the first child. */
export function flatten(parent: PmNode, base: number, into: FlatBlock[] = []): FlatBlock[] {
  let pos = base;
  for (let index = 0; index < parent.childCount; index += 1) {
    const node = parent.child(index);
    if (node.type.name === "sdtBlock") flatten(node, pos + 1, into);
    else into.push({ node, pos });
    pos += node.nodeSize;
  }
  return into;
}
