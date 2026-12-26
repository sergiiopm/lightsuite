/**
 * Writing in a text of the slide, where it is. Its letters are the ones that the engine drew, and each stretch has a
 * mark with its look, so that splitting, joining and removing take it with them and the engine gets them as they are.
 */
import { looksSame, plain, type Run, type Styled, type Wear } from "~/app/model";
import { piecesOf, PLAIN, wearOf, type Taken } from "~/format/style";
import type { Way } from "./cells";
import { fitBox } from "./fit";

const EMPTY = "\u200b";
type Stamp = Omit<Run, "text">;
const clean = (text: string) => text.replaceAll(EMPTY, "").replace(/\n/g, "\v");
const linesOf = (box: Element) => [...box.querySelectorAll<HTMLElement>(".p")];

/** The letters of a paragraph as the page has them. A field that shows something else than what the file says is one piece. */
interface Leaf { node: Node; text: string }
function leavesOf(paragraph: Node): Leaf[] {
  const out: Leaf[] = [];
  const walk = (node: Node) => {
    if (node instanceof Text) out.push({ node, text: clean(node.data) });
    else if (node instanceof HTMLBRElement) out.push({ node, text: "\v" });
    else if (node instanceof HTMLElement && node.dataset.said !== undefined) out.push({ node, text: node.dataset.said });
    else if (!(node instanceof HTMLElement && node.classList.contains("b"))) node.childNodes.forEach(walk);
  };
  paragraph.childNodes.forEach(walk);
  return out;
}
const stampOf = (node: Node | null): Stamp => {
  const marked = (node instanceof HTMLElement ? node : node?.parentElement)?.closest<HTMLElement>("[data-run]");
  return marked ? (JSON.parse(marked.dataset.run!) as Stamp) : {};
};
type Marks = Partial<Record<keyof Stamp, unknown>>;
const stampFor = ({ bold, italic, look, link }: Marks): string =>
  JSON.stringify({ ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(look ? { look } : {}), ...(link ? { link } : {}) });

/** Marks what the engine drew with what it says of it. False when they do not say the same. */
function stamp(box: HTMLElement, paras: readonly Styled[]): boolean {
  const lines = linesOf(box);
  if (lines.length !== paras.length) return false;
  return lines.every((line, index) => {
    const { runs, end } = paras[index];
    line.dataset.para = String(index);
    line.dataset.run = stampFor(runs.length ? { ...runs[0], link: undefined } : end);
    const said = plain(runs);
    const runAt = (at: number): Marks => {
      for (const run of runs) if ((at -= run.text.length) < 0) return run;
      return end;
    };
    const leaves = leavesOf(line);
    let at = 0;
    return leaves.every(({ node, text }, place) => {
      const parent = node.parentElement!;
      const rest = said.slice(at);
      if (parent !== line) parent.dataset.run = stampFor(runAt(text ? at : said.length));
      if (rest.startsWith(text)) {
        at += text.length;
        return true;
      }
      // What it shows is not what the file has: the number of the slide, or a date.
      const next = leaves.slice(place + 1).find((leaf) => leaf.text)?.text;
      const long = next === undefined ? rest.length : rest.indexOf(next);
      if (long < 0 || parent === line) return false;
      parent.dataset.said = rest.slice(0, long);
      parent.contentEditable = "false";
      at += long;
      return true;
    }) && at === said.length;
  });
}

/** Its letters by paragraphs. A line break is "\v", as the engine wants it. */
function readRuns(line: Node): Run[] {
  const out: Run[] = [];
  for (const { node, text } of leavesOf(line)) {
    if (!text) continue;
    const own = stampOf(node);
    const last = out.at(-1);
    if (last && looksSame(last, own)) last.text += text;
    else out.push({ ...own, text });
  }
  return out;
}

/** A place among the letters of a box: which paragraph, and how many are before. */
export interface Spot { para: number; at: number }
export interface Reach { from: Spot; to: Spot }
export interface Writer {
  read(): Run[][];
  /** The page knows the look of every letter. */
  readonly sure: boolean;
  add(text: string): void;
  /** What is selected now, or was when the focus went away. */
  reach(): Reach;
  select(reach: Reach): void;
  /** What is selected, or where the caret is, with its looks. Or what is in another place. */
  taken(where?: Reach): Taken[];
  /** The next letters look like this. */
  pend(wear: Wear, css: string): void;
  /** Another drawing of the same text, with the same place selected. */
  refill(from: HTMLElement, paras: readonly Styled[]): void;
  /** Has the keys again. */
  focus(): void;
  stop(): void;
}
export interface Listeners {
  input(): void;
  leave(): void;
  done(): void;
  /** `inside`: the caret is among the letters of one paragraph. True when it was of use. */
  tab(back: boolean, inside: boolean): boolean;
  /** An arrow has nowhere to go in this text. `x`: where the caret is in the window. True when it goes to another one. */
  edge?(way: Way, x: number): boolean;
}
/** Where a text goes on being written while the focus is there. */
export const isTool = (node: EventTarget | null): boolean => node instanceof Element && node.closest(".bar, .ui-pop, dialog.palette") !== null;
/** What is selected, while the keys are for the bar. */
const keep = (range: Range | null): void => void (range ? CSS.highlights.set("kept", new Highlight(range)) : CSS.highlights.delete("kept"));

/** `first`: which paragraph of the shape is the first one of this box. */
export function writeIn(box: HTMLElement, root: ShadowRoot, given: readonly Styled[], first: number, on: Listeners): Writer {
  let paras = given;
  let sure = stamp(box, paras);
  /** The selection, while the focus is in the bar. */
  let away: Reach | null = null;
  const selection = () => (root as unknown as { getSelection?(): Selection | null }).getSelection?.() ?? document.getSelection();
  const paragraphOf = (node: Node | null) => (node instanceof HTMLElement ? node : node?.parentElement)?.closest<HTMLElement>(".p") ?? null;
  const caretAt = (node: Node, offset: number) => selection()?.collapse(node, offset);
  const changed = () => {
    if (box.dataset.fit === "text") fitBox(box);
    on.input();
  };

  // ---------------------------------------------------------------- places

  const spotAt = (node: Node, offset: number): Spot => {
    const lines = linesOf(box);
    const line = paragraphOf(node);
    if (!line || !box.contains(line)) {
      const child = node === box ? node.childNodes[offset] : null;
      const para = child ? lines.indexOf(child as HTMLElement) : lines.length - 1;
      return { para: Math.max(0, para), at: child ? 0 : plain(readRuns(lines[lines.length - 1])).length };
    }
    let at = 0;
    const next = node.childNodes[offset] as Node | undefined;
    for (const leaf of leavesOf(line)) {
      if (leaf.node === node && node instanceof Text) {
        at += clean(node.data.slice(0, offset)).length;
        break;
      }
      const before = next ? leaf.node.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING && !next.contains(leaf.node)
        : node.contains(leaf.node) || leaf.node.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (!before) break;
      at += leaf.text.length;
    }
    return { para: lines.indexOf(line), at };
  };
  const placeAt = ({ para, at }: Spot): [Node, number] => {
    const lines = linesOf(box);
    const line = lines[Math.min(para, lines.length - 1)];
    const leaves = leavesOf(line);
    let left = at;
    let last: [Node, number] = [line, line.childNodes.length];
    for (const [index, { node, text }] of leaves.entries()) {
      if (node instanceof Text) {
        let raw = 0;
        for (let seen = 0; raw < node.data.length && (seen < left || node.data[raw] === EMPTY); raw++) if (node.data[raw] !== EMPTY) seen++;
        last = [node, raw];
      } else last = [node.parentNode!, [...node.parentNode!.childNodes].indexOf(node as ChildNode) + (left ? 1 : 0)];
      // After a break the caret is in what follows it.
      if (left < text.length || (left === text.length && !(text.endsWith("\v") && index < leaves.length - 1))) return last;
      left -= text.length;
    }
    return last;
  };
  const reach = (): Reach => {
    if (away) return away;
    const now = selection();
    if (!now?.rangeCount) return { from: { para: 0, at: 0 }, to: { para: 0, at: 0 } };
    const { startContainer, startOffset, endContainer, endOffset, collapsed } = now.getRangeAt(0);
    const from = spotAt(startContainer, startOffset);
    return { from, to: collapsed ? from : spotAt(endContainer, endOffset) };
  };
  const rangeOf = ({ from, to }: Reach): Range => {
    const range = document.createRange();
    range.setStart(...placeAt(from));
    range.setEnd(...placeAt(to));
    return range;
  };
  const select = (where: Reach) => {
    if (away) {
      away = where;
      keep(rangeOf(where));
      return;
    }
    const range = rangeOf(where);
    selection()?.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
  };
  const taken = (where?: Reach): Taken[] => {
    const now = reach();
    const { from, to } = where ?? now;
    const isHere = now.from.para === from.para && now.from.at === from.at;
    const lines = linesOf(box);
    const caret = from.para === to.para && from.at === to.at;
    return lines.slice(from.para, to.para + 1).map((line, index) => {
      const para = from.para + index;
      const runs = readRuns(line);
      const long = plain(runs).length;
      const [start, end] = [para === from.para ? from.at : 0, para === to.para ? to.at : long];
      const own = paras[Number(line.dataset.para)] ?? { id: 0, nth: 0, para, cell: null, line: null, title: false, align: "l", list: "none", level: 0, spacing: 1, before: 0, after: 0, base: PLAIN, runs, end: wearOf({}) };
      const pieces = caret || !long ? [] : piecesOf(runs, start, end);
      if (!pieces.length) {
        // Where the caret is, a new letter goes on with the ones of its stretch.
        const node = caret && isHere ? (selection()?.anchorNode ?? null) : line;
        const inside = !away && isHere && node && line.contains(node) ? node : placeAt({ para, at: start })[0];
        pieces.push({ wear: wearOf(stampOf(inside)), from: start, to: start });
      }
      return { para: own, index: first + para, pieces, all: start === 0 && end === long };
    });
  };

  // ---------------------------------------------------------------- what the keys do

  /** A paragraph without letters needs one that is not seen, in a stretch with the look that they will have. */
  const hold = (line: HTMLElement) => {
    if (leavesOf(line).some(({ text }) => text)) return;
    const host = [...line.querySelectorAll<HTMLElement>("span[data-run]")].findLast((span) => !span.querySelector("span"));
    if (host && !stampOf(host).link && host.dataset.said === undefined) host.textContent = EMPTY;
    else line.append(EMPTY);
  };
  /** Numbers of a list that got longer or shorter, until the engine draws them. */
  const renumber = () => {
    const counts = new Map<string, number>();
    for (const line of linesOf(box)) {
      const mark = line.querySelector<HTMLElement>(".b");
      const number = /^(\d+)([.)])$/.exec(mark?.textContent ?? "");
      const place = line.style.margin;
      if (!number) counts.delete(place);
      else {
        const next = counts.has(place) ? counts.get(place)! + 1 : Number(number[1]);
        counts.set(place, next);
        if (String(next) !== number[1]) mark!.textContent = `${next}${number[2]}`;
      }
    }
  };
  /** Takes some letters out. Lines are joined here because the browser would write their stretches again without their marks. */
  const cut = (where: Reach) => {
    const { from, to } = where;
    const range = rangeOf(where);
    if (from.para !== to.para) {
      const lines = linesOf(box);
      const [line, last] = [lines[from.para], lines[to.para]];
      const { endContainer, endOffset } = range;
      range.setEnd(line, line.childNodes.length);
      range.deleteContents();
      range.setStart(last, 0);
      range.setEnd(endContainer, endOffset);
      range.deleteContents();
      last.querySelector(".b")?.remove();
      line.append(...last.childNodes);
      for (const gone of lines.slice(from.para + 1, to.para + 1)) gone.remove();
      hold(line);
      renumber();
    } else range.deleteContents();
    select({ from, to: from });
  };
  const onBefore = (event: InputEvent) => {
    const deletes = event.inputType.startsWith("delete");
    if (event.isComposing || away || !(deletes || event.inputType === "insertText")) return;
    const where = reach();
    let { from, to } = where;
    if (deletes && from === to) {
      const lines = linesOf(box);
      if (event.inputType.endsWith("Backward") && !from.at && from.para) from = { para: from.para - 1, at: plain(readRuns(lines[from.para - 1])).length };
      else if (event.inputType.endsWith("Forward") && from.para < lines.length - 1 && from.at === plain(readRuns(lines[from.para])).length) to = { para: from.para + 1, at: 0 };
    }
    if (from.para === to.para) return;
    event.preventDefault();
    cut({ from, to });
    if (deletes) changed();
    else document.execCommand("insertText", false, event.data ?? "");
  };
  /** One more paragraph like this one, with what was after the caret. */
  const split = () => {
    const now = selection();
    if (!now?.rangeCount) return;
    if (!now.isCollapsed) cut(reach());
    const paragraph = paragraphOf(now.anchorNode);
    if (!paragraph) return;
    const rest = document.createRange();
    rest.setStart(now.anchorNode!, now.anchorOffset);
    rest.setEnd(paragraph, paragraph.childNodes.length);
    const next = paragraph.cloneNode(false) as HTMLElement;
    const bullet = paragraph.querySelector(".b")?.cloneNode(true);
    next.append(...(bullet ? [bullet] : []), rest.extractContents());
    for (const part of [paragraph, next]) hold(part);
    paragraph.after(next);
    renumber();
    const { node } = leavesOf(next)[0];
    if (node instanceof Text) caretAt(node, node.data.startsWith(EMPTY) ? 1 : 0);
    else caretAt(next, 0);
    changed();
  };
  /** Written by hand, because the browser would make a paragraph of it. */
  const breakLine = () => {
    const now = selection();
    if (!now?.rangeCount) return;
    if (!now.isCollapsed) cut(reach());
    const range = now.getRangeAt(0);
    const line = document.createTextNode("\n");
    range.insertNode(line);
    // A line break at the end is not seen without something after it.
    if (!line.nextSibling || (line.nextSibling as Text).data === "") line.after(EMPTY);
    caretAt(line.nextSibling!, 0);
    changed();
  };
  const caretBox = (): DOMRect => {
    const range = selection()!.getRangeAt(0);
    const [seen] = range.getClientRects();
    return seen ?? (paragraphOf(range.startContainer) ?? box).getBoundingClientRect();
  };
  /** An arrow that would go out of the text. */
  const step = (event: KeyboardEvent): boolean => {
    const side = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[event.key] as Way | undefined;
    const now = selection();
    if (!on.edge || !side || !now?.rangeCount || !now.isCollapsed || event.altKey || event.metaKey || event.shiftKey || event.ctrlKey) return false;
    const { from } = reach();
    const { left, top } = caretBox();
    if (side === "left") return !from.para && !from.at && on.edge(side, left);
    if (side === "right") {
      const lines = linesOf(box);
      return from.para === lines.length - 1 && from.at === plain(readRuns(lines[from.para])).length && on.edge(side, left);
    }
    // It is known by trying: a paragraph can take several lines.
    now.modify("move", side === "up" ? "backward" : "forward", "line");
    if (Math.abs(caretBox().top - top) > 1) return true;
    select({ from, to: from });
    on.edge(side, left);
    return true;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (step(event)) return event.preventDefault();
    if (event.key === "Escape" || (event.key === "Enter" && event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      on.done();
    } else if (!event.isTrusted && event.ctrlKey && event.key.toLowerCase() === "a") {
      // It waited for the text to open, and the browser does nothing with a key that is repeated.
      event.preventDefault();
      const lines = linesOf(box);
      select({ from: { para: 0, at: 0 }, to: { para: lines.length - 1, at: plain(readRuns(lines[lines.length - 1])).length } });
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) breakLine();
      else split();
    } else if (event.key === "Tab" && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const { from, to } = reach();
      const inside = from.para === to.para && from.at > 0;
      if (!on.tab(event.shiftKey, inside) && !event.shiftKey) document.execCommand("insertText", false, "\t");
    }
  };
  const add = (text: string) => {
    text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").forEach((line, index) => {
      if (index) split();
      if (line) document.execCommand("insertText", false, line);
    });
  };
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    add(event.clipboardData?.getData("text/plain") ?? "");
  };
  const onInput = () => {
    // What was removed may have been a whole paragraph of a list.
    renumber();
    changed();
  };
  const onBlur = (event: FocusEvent) => {
    if (!document.hasFocus()) return;
    if (!isTool(event.relatedTarget)) return on.leave();
    const now = reach();
    away = now;
    select(now);
  };
  const back = () => {
    keep(null);
    const where = away;
    away = null;
    if (where) select(where);
  };
  const dress = () => {
    // Its own box for the text: the one around it centers with flex, which would eat the caret at the edges.
    box.contentEditable = "plaintext-only";
    box.spellcheck = document.body.spellcheck;
    box.style.outline = "none";
    box.style.cursor = "text";
  };
  dress();
  box.addEventListener("keydown", onKey);
  box.addEventListener("beforeinput", onBefore);
  box.addEventListener("input", onInput);
  box.addEventListener("paste", onPaste);
  box.addEventListener("blur", onBlur);
  // With the pointer the browser puts the caret itself.
  const onPress = () => { keep(null); away = null; };
  box.addEventListener("pointerdown", onPress);
  return {
    read: () => linesOf(box).map(readRuns),
    get sure() { return sure; },
    add, reach, select, taken,
    pend(wear, css) {
      if (away) box.focus({ preventScroll: true });
      back();
      const now = selection();
      if (!now?.rangeCount) return;
      const range = now.getRangeAt(0);
      const line = paragraphOf(range.startContainer);
      if (!line) return;
      const span = document.createElement("span");
      span.dataset.run = stampFor(wear);
      span.style.cssText = css;
      span.textContent = EMPTY;
      // Beside the stretch where the caret is and not inside, where it would inherit from it.
      let host = (range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement)!;
      while (host !== line && !host.parentElement!.matches(".p, .w")) host = host.parentElement!;
      if (host === line) range.insertNode(span);
      else {
        range.setEnd(host, host.childNodes.length);
        const rest = host.cloneNode(false) as HTMLElement;
        rest.append(range.extractContents());
        host.after(span);
        if (clean(rest.textContent ?? "")) span.after(rest);
        if (!clean(host.textContent ?? "")) host.remove();
      }
      for (const node of [...line.childNodes]) if (node instanceof Text && !clean(node.data)) node.remove();
      caretAt(span.firstChild!, 1);
    },
    refill(from, known) {
      const where = reach();
      paras = known;
      box.replaceChildren(...from.childNodes);
      box.style.cssText = from.style.cssText;
      dress();
      sure = stamp(box, paras);
      select(where);
    },
    focus() {
      box.focus({ preventScroll: true });
      back();
    },
    stop() {
      keep(null);
      box.removeEventListener("keydown", onKey);
      box.removeEventListener("beforeinput", onBefore);
      box.removeEventListener("input", onInput);
      box.removeEventListener("paste", onPaste);
      box.removeEventListener("blur", onBlur);
      box.removeEventListener("pointerdown", onPress);
      box.contentEditable = "false";
    },
  };
}
