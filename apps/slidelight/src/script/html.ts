/**
 * What Word, the web and other decks leave on the clipboard, as slides. Only what a script can say comes in:
 * lines, lists, bold, italic and links, tables as rows with tabs, and headings, which start a slide.
 */
import { looksSame, type ListKind, type Run } from "~/app/model";
import type { Pasted, PlainLine, PlainSlide } from "./paste";
import { BULLET, NUMBER } from "./paste";

const BLOCKS = new Set("P DIV SECTION ARTICLE HEADER FOOTER MAIN ASIDE NAV H1 H2 H3 H4 H5 H6 UL OL LI DL DT DD TABLE THEAD TBODY TFOOT TR TD TH CAPTION BLOCKQUOTE PRE FIGURE FIGCAPTION ADDRESS HR FORM FIELDSET DETAILS SUMMARY CENTER BODY".split(" "));
const NOTHING = new Set("SCRIPT STYLE HEAD TITLE META LINK NOSCRIPT TEMPLATE SVG MATH IMG VIDEO AUDIO CANVAS IFRAME OBJECT BUTTON SELECT TEXTAREA INPUT".split(" "));
const styleOf = (element: Element, name: string): string => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(element.getAttribute("style") ?? "")?.[1].trim().toLowerCase() ?? "";
const isBlock = (node: Node): boolean => BLOCKS.has(node.nodeName);
const isGone = (element: Element): boolean =>
  NOTHING.has(element.nodeName.toUpperCase()) || element.hasAttribute("hidden") || styleOf(element, "display") === "none" || styleOf(element, "mso-hide") === "all";

/** `look` is only of what was copied here. */
interface Look { bold: boolean; italic: boolean; exact: boolean; own?: boolean; link?: string; look?: string }
/** Places inside a page mean nothing here. A slide of a script says its number. */
const hrefOf = (element: Element): string | undefined => {
  const jump = element.getAttribute("data-jump");
  const href = element.getAttribute("href")?.trim() ?? "";
  return jump ? `#${jump}` : /^(https?|mailto|tel):/i.test(href) ? href : undefined;
};
function lookOf(element: Element, look: Look): Look {
  let { bold, italic } = look;
  if (/^(B|STRONG|TH)$/.test(element.nodeName)) bold = true;
  if (/^(I|EM|CITE)$/.test(element.nodeName)) italic = true;
  const weight = styleOf(element, "font-weight");
  if (weight) bold = /bold/.test(weight) || Number(weight) >= 600;
  const slant = styleOf(element, "font-style");
  if (slant) italic = slant !== "normal";
  const link = element.nodeName === "A" ? hrefOf(element) ?? look.link : look.link;
  return { bold, italic, link, own: look.own, look: (look.own && element.getAttribute("data-look")) || look.look, exact: look.exact || element.nodeName === "PRE" || /^pre/.test(styleOf(element, "white-space")) };
}

/** The text of an element, without the blocks inside it unless `whole`. */
function runsIn(element: Element, look: Look, whole = false): Run[] {
  const runs: Run[] = [];
  const add = (text: string, now: Look) => {
    if (!text) return;
    const { bold, italic, link, look: key } = now;
    const last = runs.at(-1);
    if (last && looksSame(last, now)) last.text += text;
    else runs.push({ text, ...(bold && { bold }), ...(italic && { italic }), ...(link && { link }), ...(key && { look: key }) });
  };
  const walk = (parent: Element, now: Look) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) add(now.exact ? node.nodeValue!.replace(/\r\n?|\n/g, "\v") : node.nodeValue!.replace(/[ \t\r\n]+/g, " "), now);
      else if (node.nodeName === "BR") add("\v", now);
      else if (node.nodeType === 1 && !isGone(node as Element)) {
        // The mark of a list of Word, written as text.
        if (/ignore/i.test(styleOf(node as Element, "mso-list"))) continue;
        if (isBlock(node) && whole) add(" ", now);
        walk(node as Element, lookOf(node as Element, now));
      }
    }
  };
  walk(element, look);
  return runs;
}

/** Without what is before `from` letters. */
export const cutRuns = (runs: readonly Run[], from: number): Run[] => {
  const left: Run[] = [];
  for (const run of runs) {
    if (from < run.text.length) left.push({ ...run, text: run.text.slice(from) });
    from = Math.max(0, from - run.text.length);
  }
  return left;
};
const say = (runs: readonly Run[]) => runs.map(({ text }) => text).join("");
/** One space where there were several, and none at the ends. */
function tidy(runs: readonly Run[]): Run[] {
  let before = " ";
  const clean: Run[] = [];
  for (const run of runs) {
    let text = "";
    for (const letter of run.text) {
      if (letter === " " && /[ \v\t]/.test(before)) continue;
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u0008\u000e-\u001f]/.test(letter)) continue;
      text += letter;
      before = letter;
    }
    if (text) clean.push({ ...run, text });
  }
  for (let last = clean.at(-1); last; last = clean.at(-1)) {
    last.text = last.text.trimEnd();
    if (last.text) break;
    clean.pop();
  }
  return clean;
}
/** Bold all over says nothing in a title, nor at the top of a table. */
const level = (runs: Run[]): Run[] => (runs.every((run) => run.bold) ? runs.map(({ bold: _bold, ...run }) => run) : runs);

class Reader {
  readonly slides: PlainSlide[] = [];
  private slide: PlainSlide | null = null;
  constructor(private readonly headings: boolean) {}

  /** An empty line. With headings, they are what starts a slide. */
  gap(always = false): void {
    if (always || !this.headings) this.slide = null;
  }
  private open(title?: Run[]): PlainSlide {
    this.slides.push(this.slide = { lines: [], notes: "", ...(title && { title }) });
    return this.slide;
  }
  private put(runs: Run[], list: ListKind, depth: number): void {
    const text = say(runs);
    (this.slide ?? this.open()).lines.push({ text, runs, list, level: depth });
  }
  line(source: Run[], list: ListKind, depth: number, exact = false): void {
    // Two breaks are an empty line. In code each break is a line.
    const pieces: Run[][] = [[]];
    for (const run of source) {
      run.text.split(exact ? "\v" : /\v[ \u00a0]*\v\s*/).forEach((text, index) => {
        if (index) pieces.push([]);
        if (text) pieces.at(-1)!.push({ ...run, text });
      });
    }
    pieces.forEach((piece, index) => {
      const runs = exact ? piece : tidy(piece);
      const text = say(runs);
      if (!text.trim()) {
        if (exact || /[\u00a0\v]/.test(say(piece))) this.gap();
        return;
      }
      if (index && !exact) this.gap();
      if (list !== "none") return this.put(runs, list, depth);
      // Lists that are only text, as those of a PDF.
      for (const [kind, pattern] of [["bullet", BULLET], ["number", NUMBER]] as const) {
        const found = pattern.exec(text);
        if (found) return this.put(cutRuns(runs, found[0].length), kind, depth);
      }
      this.put(runs, "none", 0);
    });
  }

  walk(parent: Element, look: Look, lists: readonly ListKind[], item: { list: ListKind; level: number } | null = null): void {
    let loose: Node[] = [];
    let own = item;
    const flush = () => {
      if (!loose.length) return;
      const box = parent.ownerDocument.createElement("span");
      box.append(...loose.map((node) => node.cloneNode(true)));
      loose = [];
      const runs = runsIn(box, look);
      // Spaces between blocks are not a line.
      if (!/[^ \v]/.test(say(runs)) && !/\v/.test(say(runs))) return;
      this.line(runs, own?.list ?? "none", own?.level ?? 0, look.exact);
      // Only the first text of an item has the mark.
      if (say(runs).trim()) own = null;
    };
    for (const node of [...parent.childNodes]) {
      const element = node.nodeType === 1 ? node as HTMLElement : null;
      if (element && isGone(element)) continue;
      if (!element && node.nodeType !== 3) continue;
      if (element?.nodeName === "BR" && /page/.test(styleOf(element, "page-break-before"))) { flush(); this.gap(true); continue; }
      if (!element || (!isBlock(element) && !element.querySelector([...BLOCKS].join()))) { loose.push(node); continue; }
      flush();
      this.block(element, lookOf(element, look), lists, own);
      if (own && element.textContent!.trim()) own = null;
    }
    flush();
  }
  private block(element: HTMLElement, look: Look, lists: readonly ListKind[], item: { list: ListKind; level: number } | null): void {
    const { nodeName } = element;
    if (/^H[1-3]$/.test(nodeName)) {
      const runs = level(tidy(runsIn(element, look, true)));
      if (runs.length) this.open(runs);
    } else if (nodeName === "HR") this.gap();
    else if (nodeName === "UL" || nodeName === "OL") this.walk(element, look, [...lists, nodeName === "UL" ? "bullet" : "number"]);
    else if (nodeName === "LI") {
      const deep = Number(element.getAttribute("aria-level")) || lists.length || 1;
      this.walk(element, look, lists, { list: lists.at(-1) ?? "bullet", level: Math.min(4, deep - 1) });
    } else if (nodeName === "TABLE" && this.table(element as HTMLTableElement, look)) return;
    else {
      const word = /level(\d)/.exec(styleOf(element, "mso-list"));
      const mark = word && [...element.querySelectorAll("[style]")].find((node) => /ignore/i.test(styleOf(node, "mso-list")));
      const list = mark ? { list: /[\p{L}\d]+[.)]/u.test(mark.textContent!) ? "number" as const : "bullet" as const, level: Math.min(4, Number(word[1]) - 1) } : item;
      this.walk(element, look, lists, list);
    }
  }
  /** Rows of a real table. One that only arranges the page is read as what it holds. */
  private table(element: HTMLTableElement, look: Look): boolean {
    if (element.querySelector("table, h1, h2, h3, ul, ol")) return false;
    const rows = [...element.rows].map((row) => [...row.cells]);
    if (!rows.some((cells) => cells.length > 1)) return false;
    rows.forEach((cells, row) => {
      const runs: Run[] = [];
      cells.forEach((cell, index) => {
        if (index) runs.push({ text: "\t" });
        const own = tidy(runsIn(cell, { ...lookOf(cell, look), bold: false }, true));
        runs.push(...(row ? own : level(own)).map((run) => ({ ...run, text: run.text.replace(/[\v\t]/g, " ") })));
        // The places it takes stay empty.
        if (cell.colSpan > 1 && cell.colSpan < 50) runs.push({ text: "\t".repeat(cell.colSpan - 1) });
      });
      const text = say(runs).trimEnd();
      if (text) this.put(cutEnd(runs, text.length), "none", 0);
    });
    return true;
  }
}
const cutEnd = (runs: readonly Run[], length: number): Run[] => {
  const kept: Run[] = [];
  for (const run of runs) {
    if (length > 0) kept.push({ ...run, text: run.text.slice(0, length) });
    length -= run.text.length;
  }
  return kept;
};

export function readHtml(html: string): Pasted {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const reader = new Reader(body.querySelector("h1, h2, h3") !== null);
  reader.walk(body, { bold: false, italic: false, exact: false }, []);
  return { slides: reader.slides.filter(({ title, lines }) => title || lines.length) };
}

/** Which deck this was copied from, or nothing when it was not in a script. */
export const deckOf = (html: string): string | null => /data-slidelight="([^"]*)"/.exec(html)?.[1] ?? null;

/** The key with which the engine keeps its pictures. */
export const clipOf = (html: string): string => /data-clip="([^"]*)"/.exec(html)?.[1] ?? "";

/** What was copied in a script. `data-ends` says whether each end was in the middle of a text. */
export function readOwn(html: string): Pasted {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const exact: Look = { bold: false, italic: false, exact: true, own: true };
  const read = (parent: Element): PlainSlide => {
    const slide: PlainSlide = { lines: [], notes: "" };
    for (const node of parent.children) {
      const { list, level: depth, of } = (node as HTMLElement).dataset;
      if (node.matches(".ti")) slide.title = runsIn(node, exact);
      else if (node.matches(".no")) slide.notes = node.textContent!;
      else if (node.matches(".pic")) slide.lines.push({ text: "", list: "none", level: 0, picture: Number(of) });
      else if (node.matches(".li")) {
        const runs = runsIn(node, exact);
        slide.lines.push({ text: say(runs), runs, list: (list ?? "none") as PlainLine["list"], level: Number(depth ?? 0) });
      }
    }
    // Its only line was still to be written.
    if (slide.lines.length === 1 && slide.lines[0].picture === undefined && !slide.lines[0].text) slide.lines = [];
    return slide;
  };
  const first = body.querySelector("[data-slidelight]")!;
  const [start, end] = (first.getAttribute("data-ends") ?? "").split(" ").map((word) => word === "in");
  const parent = first.parentElement!;
  const slides = first.matches("section") ? [...parent.querySelectorAll(":scope > section")].map(read) : [read(parent)];
  const [{ title }] = slides;
  if (title && start) {
    // Half a title is only a text.
    slides[0].lines.unshift({ text: say(title), runs: title, list: "none", level: 0 });
    delete slides[0].title;
  }
  return { slides, joins: [start, end] };
}
