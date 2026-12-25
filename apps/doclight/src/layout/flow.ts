/**
 * Breaks a paragraph into lines when the room changes from one line to the next: text on
 * both sides of an object, text beside any object in columns, and paragraphs that go on in a
 * column of another width. CSS floats cannot do it, so the lines are worked out here from
 * the widths of the words, and the browser is led to the same ones with empty boxes.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Decoration } from "@tiptap/pm/view";
import type { LayoutSpec, SpecKind, Wanted } from "./decorations";
import { floatingOf } from "./floating";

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
  /** What it takes over and under the baseline. Only in paragraphs whose lines are not all the same. */
  up?: number;
  down?: number;
  /** Its width depends on where it starts. */
  tab?: boolean;
  /** First letter of a word wider than the column: where the word ends. It starts in a line of its own and is cut anywhere. */
  whole?: number;
}

/** Tab stops of a paragraph, pixels from the text margin, and the distance from it to the paragraph's content. */
export interface Tabs { stops: { at: number; align: string }[]; indent: number; every: number }

/** What an object takes of a line, from the left of the paragraph's content, and where it ends down the page. */
export interface Span { left: number; right: number; bottom: number }
/** The objects at some height of the page. */
export type Beside = (top: number, bottom: number) => Span[];

export interface Stretch {
  first: number;
  last: number;
  slot: Slot;
  /** What its tabs take over what the words say. */
  wider?: number;
}
export interface FlowLine {
  /** Offset where it starts. */
  start: number;
  parts: Stretch[];
  /** Space left above, down to where the text fits. */
  rise?: number;
  /** Without the rise, when not all lines are the same. */
  height?: number;
}

const EPS = 0.02;

export class TextFlow {
  constructor(
    readonly units: readonly Unit[],
    /** Where the first line starts. */
    readonly indent: number,
    /** Margins and padding at both sides. */
    readonly insets: number,
    /** The least a line takes over and under the baseline, when not all are the same. */
    readonly strut?: { up: number; down: number },
    readonly tabs?: Tabs,
  ) {}

  /** `keep` are lines already placed. Null when a word is wider than its line. */
  lines(slotsOf: (line: number) => readonly Slot[], keep: readonly FlowLine[] = []): FlowLine[] | null {
    const { units } = this;
    const lines = [...keep];
    const lastKept = keep.at(-1)?.parts.at(-1);
    let at = lastKept ? lastKept.last + 1 : 0;
    while (at < units.length) {
      const line = lines.length;
      const parts = this.parts(at, slotsOf(line), line === 0);
      if (!parts.length) return null;
      lines.push({ start: units[at].from, parts });
      at = parts.at(-1)!.last + 1;
    }
    return lines;
  }

  /** The words from `at` on that go in the slots of one line. */
  private parts(at: number, slots: readonly Slot[], first: boolean): Stretch[] {
    const { units } = this;
    const parts: Stretch[] = [];
    let ended = false;
    for (const slot of slots) {
      if (at >= units.length || ended) break;
      const from = slot.left + (first && slot.left === 0 ? this.indent : 0);
      const start = at;
      let wider = 0;
      while (at < units.length && !ended) {
        const { left, right, tab, hard, whole } = units[at];
        const x = from + wider + left - units[start].left;
        const more = tab ? this.tabWidth(at, x, slot.right) - (right - left) : 0;
        if (x + right - left + more > slot.right + EPS || (whole !== undefined && at > start)) break;
        wider += more;
        ended = hard;
        at += 1;
      }
      if (at > start) parts.push({ first: start, last: at - 1, slot: { left: from, right: slot.right }, ...(wider && { wider }) });
    }
    return parts;
  }

  /** The same as `tabs.ts` of the editor does with what is on screen. */
  private tabWidth(at: number, x: number, end: number): number {
    const { units } = this;
    const { stops, indent, every } = this.tabs!;
    const start = x + indent;
    const stop = stops.find((item) => item.at > start + 0.5);
    let place = stop?.at ?? (Math.floor((start + 0.5) / every) + 1) * every;
    if (indent > start + 0.5 && indent < place) place = indent;
    let width = place - start;
    if (stop && stop.align !== "left") {
      let last = at;
      while (last + 1 < units.length && !units[last + 1].tab && !units[last].hard) last += 1;
      const text = last > at ? units[last].right - units[at].right : 0;
      width -= stop.align === "center" ? text / 2 : text;
    }
    return Math.max(0, Math.min(width, end - x));
  }

  /**
   * Lines of `width` from `top` down the page, around what is there. `height` is that of a line when all are the same.
   * As in Word, a line in which no word fits goes under the first object that ends. Null when a word is wider than the column.
   */
  around(width: number, height: number, top: number, beside: Beside, least: number, keep: readonly FlowLine[] = []): FlowLine[] | null {
    const { units } = this;
    const lines = [...keep];
    let at = (keep.at(-1)?.parts.at(-1)?.last ?? -1) + 1;
    let y = top;
    while (at < units.length) {
      const first = lines.length === 0;
      let rise = 0;
      let parts: Stretch[];
      let tall = this.strut ? this.strut.up + this.strut.down : height;
      for (let tries = 0; ; tries += 1) {
        const taken = beside(y + rise, y + rise + tall);
        parts = this.parts(at, slotsAround(width, taken, least), first);
        const real = this.strut && parts.length ? this.tall(parts) : tall;
        if (real > tall + EPS && tries < 50) {
          // A taller line may reach an object further down.
          tall = real;
          continue;
        }
        if (parts.length) break;
        const next = Math.min(...taken.map(({ bottom }) => bottom)) - y;
        if (!(next > rise) || tries >= 50) return null;
        rise = next;
      }
      const line: FlowLine = { start: units[at].from, parts };
      if (rise > 0) line.rise = rise;
      if (this.strut) line.height = this.tall(parts);
      lines.push(line);
      at = parts.at(-1)!.last + 1;
      y += rise + (line.height ?? height);
    }
    return lines;
  }

  private tall(parts: readonly Stretch[]): number {
    let { up, down } = this.strut!;
    for (const { first, last } of parts) {
      for (let at = first; at <= last; at += 1) {
        up = Math.max(up, this.units[at].up ?? 0);
        down = Math.max(down, this.units[at].down ?? 0);
      }
    }
    return up + down;
  }

  /** The line with what is at `offset`; an object goes with the word after it. */
  lineAt(lines: readonly FlowLine[], offset: number): number {
    let unit = this.units.findIndex(({ to }) => to > offset);
    if (unit < 0) unit = this.units.length - 1;
    const line = lines.findIndex(({ parts }) => parts.at(-1)!.last >= unit);
    return line < 0 ? lines.length - 1 : line;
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
  flow: TextFlow, lines: readonly FlowLine[], options: FlowStyle & { base: number; width: number; kind: SpecKind; height?: number }, into: Wanted[],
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
  lines.forEach(({ parts, rise, height = options.height }, index) => {
    if (rise && height) {
      const { to } = units[parts[0].first];
      const style = `--dl-rise:${Math.round((rise + height) * 64) / 64}px`;
      const key = `rise|${style}`;
      into.push({
        from: base + to - 1, to: base + to, key,
        make: () => Decoration.inline(base + to - 1, base + to, { nodeName: "span", class: "dl-rise", style }, { dl: kind, key, lineGap: rise } satisfies LayoutSpec),
      });
    }
    const start = index === 0 ? flow.indent : 0;
    const whole = parts.length === 1 && Math.abs(parts[0].slot.left - start) < 0.5 && width - parts[0].slot.right < 0.5;
    if (whole) return;
    const final = index === lines.length - 1;
    /** Where the text of the line has got to. */
    let end = start;
    parts.forEach(({ first, last, slot, wider = 0 }, part) => {
      const natural = units[last].right - units[first].left + wider;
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
export function readFlow(
  paragraph: PmNode, copy: HTMLElement, room: number, leaf: (rel: number) => HTMLElement | null, options: { tabs?: Tabs; heights?: boolean; most?: number } = {},
): TextFlow | null {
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
    } else if (/^(?:page|column)Break$/.test(node.type.name)) {
      // One at the start, or two together, leave lines without words.
      if (!text) return;
      if (text.endsWith("\n")) fits = false;
      offsets.push(rel);
      text += "\n";
    } else if (node.isLeaf && !node.type.name.startsWith("bookmark") && !floatingOf(node)) {
      const element = leaf(rel);
      if (!element || (node.type.name === "tab" && !options.tabs)) fits = false;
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
  const extent = options.heights ? extents(copy) : null;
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
      const unit: Unit = { from: offsets[from], to: offsets[to - 1] + 1, next: offsets[place - 1] + 1, left: edge(from, "left"), right: edge(to - 1, "right"), hard };
      if (extent) {
        unit.up = unit.down = 0;
        let seen: Element | undefined;
        for (let at = from; at < to; at += 1) {
          const element = leaves.get(at) ?? (point(at, false), nodes[current].node.parentElement!);
          if (element === seen) continue;
          seen = element;
          const { up, down } = extent.of(leaves.has(at) ? element : nodes[current].node);
          unit.up = Math.max(unit.up, up);
          unit.down = Math.max(unit.down, down);
        }
      }
      if (text.slice(from, to).includes(FULL) && [...leaves.keys()].some((at) => at >= from && at < to && leaves.get(at)!.classList.contains("dl-tab"))) {
        if (to - from > 1) return null;
        unit.tab = true;
      }
      const { most = Infinity } = options;
      if (unit.right - unit.left > most && !text.slice(from, to).includes(FULL)) {
        for (let at = from; at < to; at += 1) {
          units.push({
            ...unit, from: offsets[at], to: offsets[at] + 1, next: at === to - 1 ? unit.next : offsets[at] + 1, left: edge(at, "left"), right: edge(at, "right"),
            hard: hard && at === to - 1, ...(at === from && { whole: unit.right }),
          });
        }
        from = place;
        continue;
      }
      units.push(unit);
    }
    from = place;
  }
  return units.length ? new TextFlow(units, units[0].left, insets, extent?.strut, options.tabs) : null;
}

/** What things take over and under the baseline of their line. Puts marks in the copy, so it is the browser that says it. */
function extents(copy: HTMLElement): { strut: { up: number; down: number }; of(thing: Element | Text): { up: number; down: number } } {
  const mark = (letter: string) => {
    const element = document.createElement("span");
    element.style.cssText = "display:inline-block;width:0;margin:0;padding:0;border:0;vertical-align:baseline";
    element.textContent = letter;
    return element;
  };
  const places = [...copy.querySelectorAll("br,.dl-break-mid")].map((element) => {
    const baseline = mark("");
    element.after(baseline);
    return baseline;
  });
  // One with a letter is as tall as a line of the text around it, and has its baseline in the same place.
  const [first, strut] = [mark(""), mark("\u200b")];
  copy.prepend(first, strut);
  const extent = (rect: DOMRect, above = 0, below = 0) => {
    const middle = (rect.top + rect.bottom) / 2;
    const y = [first, ...places].map((element) => element.getBoundingClientRect().bottom)
      .reduce((near, value) => (Math.abs(value - middle) < Math.abs(near - middle) ? value : near));
    return { up: y - rect.top + above, down: rect.bottom - y + below };
  };
  const known = new Map<Element, { up: number; down: number }>();
  return {
    strut: extent(strut.getBoundingClientRect()),
    of(thing) {
      const element = thing instanceof Element ? thing : thing.parentElement!;
      const style = getComputedStyle(element);
      if (thing instanceof Element && style.display !== "inline") {
        return extent(thing.getBoundingClientRect(), Number.parseFloat(style.marginTop) || 0, Number.parseFloat(style.marginBottom) || 0);
      }
      let found = known.get(element);
      if (!found) {
        const line = mark("");
        let inside: Node = document.createTextNode("\u200b");
        for (let at = element; at !== copy; at = at.parentElement!) {
          const outer = at.cloneNode(false);
          outer.appendChild(inside);
          inside = outer;
        }
        line.append(inside);
        copy.prepend(line);
        known.set(element, (found = extent(line.getBoundingClientRect())));
        line.remove();
      }
      return found;
    },
  };
}
