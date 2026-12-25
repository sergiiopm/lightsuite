/**
 * Breaks a paragraph into lines when the room changes from one line to the next: text on
 * both sides of an object, and paragraphs that go on in a column of another width. CSS
 * floats cannot do either, so the lines are worked out here from the widths of the words,
 * and the browser is led to the same ones with empty boxes at the end of each stretch.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Decoration } from "@tiptap/pm/view";
import type { LayoutSpec, SpecKind, Wanted } from "./decorations";

/** Room for text in a line, from the left of the paragraph's content. */
export interface Slot { left: number; right: number }

/** What cannot be separated. Offsets are in the paragraph's content. */
export interface Unit {
  from: number;
  to: number;
  /** Where the next one starts, after the spaces. */
  next: number;
  left: number;
  right: number;
  /** A manual line break follows. */
  hard: boolean;
}

export interface Stretch { first: number; last: number; slot: Slot }
export interface FlowLine {
  /** Offset where it starts. */
  start: number;
  parts: Stretch[];
}

const EPS = 0.02;

export class TextFlow {
  constructor(
    readonly units: readonly Unit[],
    /** Where the first line starts. */
    readonly indent: number,
    /** Margins and padding at both sides. */
    readonly insets: number,
  ) {}

  /** `keep` are lines already placed. Null when a word is wider than its line. */
  lines(slotsOf: (line: number) => readonly Slot[], keep: readonly FlowLine[] = []): FlowLine[] | null {
    const { units } = this;
    const lines = [...keep];
    const lastKept = keep.at(-1)?.parts.at(-1);
    let at = lastKept ? lastKept.last + 1 : 0;
    while (at < units.length) {
      const line = lines.length;
      const parts: Stretch[] = [];
      const start = units[at].from;
      let ended = false;
      for (const slot of slotsOf(line)) {
        if (at >= units.length || ended) break;
        const from = slot.left + (line === 0 && slot.left === 0 ? this.indent : 0);
        const first = at;
        while (at < units.length && !ended && from + units[at].right - units[first].left <= slot.right + EPS) {
          ended = units[at].hard;
          at += 1;
        }
        if (at > first) parts.push({ first, last: at - 1, slot: { left: from, right: slot.right } });
      }
      if (!parts.length) return null;
      lines.push({ start, parts });
    }
    return lines;
  }
}

/** What an outline takes across between two heights. */
export function outlineSpan(points: readonly (readonly [x: number, y: number])[], top: number, bottom: number): { left: number; right: number } | null {
  let left = Infinity;
  let right = -Infinity;
  const see = (x: number) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
  };
  points.forEach(([x, y], index) => {
    const [toX, toY] = points[(index + 1) % points.length];
    if (y >= top && y <= bottom) see(x);
    for (const edge of [top, bottom]) if ((y - edge) * (toY - edge) < 0) see(x + ((toX - x) * (edge - y)) / (toY - y));
  });
  return left < right ? { left, right } : null;
}

/** Slots of a line of `width` with some parts taken. Strips under `least` are left empty, as in Word. */
export function slotsAround(width: number, taken: readonly { left: number; right: number }[], least: number): Slot[] {
  let slots: Slot[] = [{ left: 0, right: width }];
  for (const { left, right } of taken) {
    slots = slots.flatMap((slot) => {
      if (right <= slot.left || left >= slot.right) return [slot];
      return [{ left: slot.left, right: Math.min(slot.right, left) }, { left: Math.max(slot.left, right), right: slot.right }];
    });
  }
  return taken.length ? slots.filter((slot) => slot.right - slot.left >= least) : slots;
}

export interface FlowStyle {
  /** Computed `text-align`. */
  align: string;
  /** Computed `word-spacing`, pixels. */
  space: number;
}

/** What makes the browser break the lines of a paragraph of this width where `lines` says, and leave the gaps. */
export function flowDecorations(
  flow: TextFlow, lines: readonly FlowLine[], options: FlowStyle & { base: number; width: number; kind: SpecKind }, into: Wanted[],
): void {
  const { units } = flow;
  const { base, width, align, space, kind } = options;
  const justify = align === "justify";
  const shift = align === "center" ? 0.5 : align === "right" || align === "end" ? 1 : 0;
  const add = (from: number, to: number, name: string, style: string) => {
    const key = `${name}|${style}`;
    const attrs = { nodeName: "span", class: name, style };
    into.push({
      from: base + from, to: base + to, key,
      make: () => Decoration.inline(base + from, base + to, attrs, { dl: kind, key } satisfies LayoutSpec),
    });
  };
  const fill = (from: number, to: number, size: number) => {
    if (size >= 0.5) add(from, to, "dl-fill", `--dl-fill:${Math.floor(size * 64) / 64}px`);
  };
  lines.forEach(({ parts }, index) => {
    const start = index === 0 ? flow.indent : 0;
    const whole = parts.length === 1 && Math.abs(parts[0].slot.left - start) < 0.5 && width - parts[0].slot.right < 0.5;
    if (whole) return;
    const final = index === lines.length - 1;
    /** Where the text of the line has got to. */
    let end = start;
    parts.forEach(({ first, last, slot }, part) => {
      const natural = units[last].right - units[first].left;
      const from = slot.left + shift * (slot.right - slot.left - natural);
      const ahead = part ? units[first].left - units[first - 1].right : 0;
      const gap = from - end - ahead;
      // Inside a line, after the spaces, which stay with the word before them. At its start, a margin that goes with the word.
      if (part) fill(units[first - 1].next - 1, units[first - 1].next, gap);
      else if (gap >= 0.5) add(units[first].from, units[first].from + 1, "dl-lead", `--dl-lead:${Math.floor(gap * 64) / 64}px`);
      end = from + natural;
      const closes = part === parts.length - 1;
      const ends = units[last].hard || (final && closes);
      if (justify && parts.length > 1 && !ends) {
        let gaps = 0;
        for (let unit = first; unit < last; unit += 1) gaps += units[unit].next - units[unit].to;
        if (gaps) {
          // A tenth of a pixel less: a word too many on the line would be worse.
          const extra = Math.max(0, slot.right - 0.1 - end) / gaps;
          end += extra * gaps;
          add(units[first].from, units[last].to, "dl-spread", `--dl-ws:${Math.floor((space + extra) * 1000) / 1000}px`);
        }
      }
      if (!closes || (ends && !shift)) return;
      // The browser justifies a line of a single stretch, up to the filling.
      const rest = justify && parts.length === 1 ? width - slot.right : width - end;
      fill(units[last].to - 1, units[last].to, rest - 0.05);
    });
  });
}

type BreakIterator = { adoptText(text: string): void; first(): number; next(): number };

/** Where a line can break, as offsets in `text`. */
export function breakPlaces(text: string): number[] {
  const Iterator = (Intl as unknown as { v8BreakIterator?: new (locales: string[], options: { type: string }) => BreakIterator }).v8BreakIterator;
  const places: number[] = [];
  if (Iterator) {
    const iterator = new Iterator([], { type: "line" });
    iterator.adoptText(text);
    iterator.first();
    for (let at = iterator.next(); at !== -1; at = iterator.next()) places.push(at);
  } else {
    for (const match of text.matchAll(/[^\s-]*(?:-+|\s+|$)/g)) if (match[0]) places.push(match.index + match[0].length);
  }
  if (places.at(-1) !== text.length) places.push(text.length);
  return places;
}

/**
 * Reads the words of a paragraph from a copy in one line. `leaf` finds the element of an
 * inline node. Null for content whose width depends on where it is, like tabs.
 */
export function readFlow(paragraph: PmNode, copy: HTMLElement, room: number, leaf: (rel: number) => HTMLElement | null): TextFlow | null {
  const FULL = "\ufffc";
  let text = "";
  const offsets: number[] = [];
  const leaves = new Map<number, HTMLElement>();
  let fits = true;
  paragraph.descendants((node, rel) => {
    if (node.isText) {
      for (let index = 0; index < node.text!.length; index += 1) offsets.push(rel + index);
      text += node.text;
    } else if (node.type.name === "hardBreak") {
      offsets.push(rel);
      text += "\n";
    } else if (node.isLeaf && !node.type.name.startsWith("bookmark") && !node.attrs.anchor) {
      const element = leaf(rel);
      if (!element || node.type.name === "tab" || /Break$/.test(node.type.name)) fits = false;
      else {
        leaves.set(offsets.length, element);
        offsets.push(rel);
        text += FULL;
      }
    }
    return fits;
  });
  if (!fits || !text) return null;
  // The same characters in the copy, without what is drawn inside the leaves.
  const inside = new Set(leaves.values());
  const nodes: { node: Text; at: number }[] = [];
  let read = 0;
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) =>
    inside.has(node as HTMLElement) || (node instanceof Element && node.classList.contains("dl-anchored")) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
  const plain = [...text].some((char) => char === FULL || char === "\n") ? text.replace(/[\ufffc\n]/g, "") : text;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.length) continue;
    if (plain.slice(read, read + node.length) !== node.data) return null;
    nodes.push({ node, at: read });
    read += node.length;
  }
  if (read !== plain.length) return null;

  const style = getComputedStyle(copy);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const box = copy.getBoundingClientRect();
  const origin = box.left + px(style.borderLeftWidth) + px(style.paddingLeft);
  const insets = room - (box.right - px(style.borderRightWidth) - px(style.paddingRight) - origin);
  const range = document.createRange();
  /** Offsets in `plain` of every character of `text`. */
  const places: number[] = [];
  let count = 0;
  for (const char of text.split("")) {
    places.push(count);
    if (char !== FULL && char !== "\n") count += 1;
  }
  let current = 0;
  const point = (at: number, end: boolean): [Text, number] => {
    const wanted = places[at];
    while (current > 0 && nodes[current].at > wanted) current -= 1;
    while (current + 1 < nodes.length && nodes[current + 1].at <= wanted) current += 1;
    return [nodes[current].node, wanted - nodes[current].at + (end ? 1 : 0)];
  };
  const edge = (at: number, side: "left" | "right"): number => {
    const element = leaves.get(at);
    if (element) return element.getBoundingClientRect()[side] - origin;
    range.setStart(...point(at, false));
    range.setEnd(...point(at, true));
    return range.getBoundingClientRect()[side] - origin;
  };
  const units: Unit[] = [];
  let from = 0;
  for (const place of breakPlaces(text)) {
    let to = place;
    const hard = text[place - 1] === "\n";
    while (to > from && /[ \n]/.test(text[to - 1])) to -= 1;
    if (to === from) {
      // Spaces alone go with what is before them.
      const last = units.at(-1);
      if (!last || last.hard) return null;
      last.next = offsets[place - 1] + 1;
      last.hard ||= hard;
    } else {
      units.push({ from: offsets[from], to: offsets[to - 1] + 1, next: offsets[place - 1] + 1, left: edge(from, "left"), right: edge(to - 1, "right"), hard });
    }
    from = place;
  }
  return units.length ? new TextFlow(units, units[0].left, insets) : null;
}
