/** What is drawn around the text: sheets, headers, footers, notes, repeated table rows. Only for pages in view. */
import type { TableBox } from "./boxes";
import { endnotesOf } from "./endnotes";
import type { StoryKind } from "./geometry";
import type { NumberedLine } from "./page-marks";
import type { PageLayout } from "./paginate";
import type { NoteKind } from "./types";

export interface ChromeSource {
  pages(): readonly PageLayout[];
  pageTop(index: number): number;
  /** Rendered header or footer of a page, not attached anywhere. */
  story(page: PageLayout, kind: StoryKind): { element: HTMLElement; height: number; id: string } | null;
  note(kind: NoteKind, page: PageLayout, slice: { id: string; from: number }): HTMLElement | null;
  noteSeparator(): number;
  tableElement(box: TableBox): HTMLTableElement | null;
  revision(): number;
  /** Border of a page, or null. */
  border(page: PageLayout): HTMLElement | null;
  /** Changes with the numbers of the lines of a page, or with their places. */
  linesKey(index: number): string;
  /** Numbers of the lines of a page, in the pixels of the page. */
  lineNumbers(index: number): NumberedLine[];
  /** Style of those numbers. */
  numberClass(): string;
  /** Classes the document stylesheet hangs from. */
  rootClass(): string;
  onStory(page: number, kind: StoryKind, event: MouseEvent): void;
  onNote(page: number, kind: NoteKind, id: string, event: MouseEvent): void;
}

function div(name: string, x: number, y: number, width?: number, height?: number): HTMLElement {
  const element = document.createElement("div");
  element.className = name;
  element.style.left = `${x}px`;
  element.style.top = `${y}px`;
  if (width !== undefined) element.style.width = `${width}px`;
  if (height !== undefined) element.style.height = `${height}px`;
  return element;
}

/** Column widths of a table that does not declare them, from the edges of its cells. */
function columnGroup(table: HTMLTableElement, from: number, to: number, scale: number): HTMLElement {
  const edges = new Set<number>();
  const { left } = table.getBoundingClientRect();
  for (let index = 0; index < table.rows.length && index < 200; index += 1) {
    if (index >= 20 && (index < from || index > to)) continue;
    for (const cell of table.rows[index].cells) {
      edges.add(Math.round(((cell.getBoundingClientRect().right - left) / scale) * 8) / 8);
    }
  }
  const group = document.createElement("colgroup");
  let previous = 0;
  for (const edge of [...edges].sort((a, b) => a - b)) {
    if (edge - previous < 1) continue;
    const col = document.createElement("col");
    col.style.width = `${edge - previous}px`;
    group.append(col);
    previous = edge;
  }
  return group;
}

/** Copy of some rows with the widths they have in the full table. */
export function tableSlice(table: HTMLTableElement, from: number, to: number, scale: number): HTMLTableElement {
  const copy = table.cloneNode(false) as HTMLTableElement;
  const body = document.createElement("tbody");
  copy.append(body);
  const columns = table.querySelector(":scope > colgroup");
  copy.prepend(columns?.childElementCount ? columns.cloneNode(true) : columnGroup(table, from, to, scale));
  copy.style.width = getComputedStyle(table).width;
  copy.style.maxWidth = "none";
  copy.style.tableLayout = "fixed";
  for (let index = from; index < to; index += 1) {
    const row = table.rows[index];
    if (row) body.append(row.cloneNode(true));
  }
  return copy;
}

export class Chrome {
  readonly under = document.createElement("div");
  readonly over = document.createElement("div");
  private readonly shown = new Map<number, { key: string; sheet: HTMLElement; page: HTMLElement }>();

  constructor(private readonly source: ChromeSource) {
    this.under.className = "dl-layer dl-pages";
    this.over.className = "dl-layer dl-over";
    this.over.contentEditable = "false";
    for (const layer of [this.under, this.over]) layer.setAttribute("aria-hidden", "true");
  }

  destroy(): void {
    this.under.remove();
    this.over.remove();
    this.shown.clear();
  }
  get count(): number {
    return this.shown.size;
  }

  /** Draws pages `from` to `to`, both included, and drops the others. */
  show(from: number, to: number, busy: (index: number) => boolean, scale: number): void {
    const pages = this.source.pages();
    for (const [index, item] of this.shown) {
      if (index >= from && index <= to && index < pages.length) continue;
      if (busy(index)) continue;
      item.sheet.remove();
      item.page.remove();
      this.shown.delete(index);
    }
    for (let index = from; index <= to && index < pages.length; index += 1) {
      const page = pages[index];
      const top = this.source.pageTop(index);
      const key = `${this.source.revision()}|${top}|${pages.length}|${page.number}|${page.x}|${this.source.linesKey(index)}`;
      const known = this.shown.get(index);
      if (known && known.key === key && known.page.dataset.start === startKey(page, pages[index + 1])) continue;
      if (known && busy(index)) continue;
      known?.sheet.remove();
      known?.page.remove();
      const sheet = div("dl-sheet", page.x, top, page.geometry.width, page.geometry.height);
      sheet.dataset.page = String(index + 1);
      const element = this.draw(page, index, scale);
      element.style.top = `${top}px`;
      element.dataset.start = startKey(page, pages[index + 1]);
      sheet.append(...this.behind(element));
      this.under.append(sheet);
      this.over.append(element);
      this.shown.set(index, { key, sheet, page: element });
    }
  }

  /** Copies of the headers and footers that only show their objects: Word draws those under the text. */
  behind(overlay: HTMLElement): HTMLElement[] {
    return [...overlay.querySelectorAll<HTMLElement>(":scope > .dl-story")].filter((story) => story.querySelector(".dl-anchored"))
      .map((story) => {
        const copy = story.cloneNode(true) as HTMLElement;
        copy.classList.add("dl-story-behind");
        return copy;
      });
  }

  /** While a story is edited, the editor draws its objects. */
  hideBehind(index: number, kind: StoryKind): void {
    const copy = this.shown.get(index)?.sheet.querySelector<HTMLElement>(`.dl-story-behind[data-kind=${kind}]`);
    if (copy) copy.style.display = "none";
  }

  /** Everything over the text of one page, at the origin. */
  draw(page: PageLayout, index: number, scale: number): HTMLElement {
    const { geometry } = page;
    const root = div("dl-page", page.x, 0, geometry.width, geometry.height);
    root.dataset.page = String(index + 1);
    if (page.blank) return root;
    const border = this.source.border(page);
    if (border) root.append(border);
    for (const kind of ["header", "footer"] as const) {
      const story = this.source.story(page, kind);
      const zoneTop = kind === "header" ? 0 : Math.min(page.bodyBottom, geometry.height - geometry.footerBottom - 18);
      const zoneHeight = kind === "header" ? page.bodyTop : geometry.height - zoneTop;
      const hit = div("dl-story-hit", 0, zoneTop, geometry.width, zoneHeight);
      hit.dataset.kind = kind;
      hit.addEventListener("dblclick", (event) => this.source.onStory(index, kind, event));
      root.append(hit);
      if (!story) continue;
      const { element, height } = story;
      element.style.left = `${geometry.left}px`;
      element.style.top = `${kind === "header" ? geometry.headerTop : geometry.height - geometry.footerBottom - height}px`;
      element.dataset.kind = kind;
      element.dataset.story = story.id;
      root.append(element);
    }
    this.lines(index, root);
    this.notes(page, index, root);
    for (const region of page.regions) {
      if (!region.columns.separator || region.columns.count < 2) continue;
      for (let column = 1; column < region.columns.count; column += 1) {
        const before = region.columns.at[column - 1];
        const x = geometry.left + (before.x + before.width + region.columns.at[column].x) / 2;
        root.append(div("dl-column-rule", x, region.top, undefined, region.bottom - region.top));
      }
    }
    for (const brk of page.breaks) {
      if (brk.at !== "row" || brk.box.kind !== "table") continue;
      const table = this.source.tableElement(brk.box);
      if (!table) continue;
      const placed = page.placed.find((item) => item.box === brk.box);
      const x = geometry.left + (placed?.x ?? 0) + (Number.parseFloat(getComputedStyle(table).marginLeft) || 0);
      const width = table.getBoundingClientRect().width / scale;
      if (brk.headerY !== null) {
        const height = brk.y - brk.headerY;
        const repeat = div(`${this.source.rootClass()} dl-table-repeat`, x - 2, brk.headerY - 1, width + 4, height + 2);
        const slice = tableSlice(table, 0, brk.box.headerRows, scale);
        slice.style.cssText += ";position:absolute;left:2px!important;top:1px";
        repeat.append(slice);
        root.append(repeat);
      }
      this.edge(root, table, brk.row!, x, brk.y, width);
    }
    // Collapsed borders belong to the row that moved on: draw the edge it leaves here.
    const following = this.source.pages().slice(index + 1).find((next) => !next.blank);
    for (const brk of following?.breaks ?? []) {
      if (brk.at !== "row" || brk.pagesBack === 0) continue;
      const table = brk.box.kind === "table" && this.source.tableElement(brk.box);
      const placed = page.placed.find((item) => item.box === brk.box);
      if (!table || !placed) continue;
      const x = geometry.left + placed.x + (Number.parseFloat(getComputedStyle(table).marginLeft) || 0);
      this.edge(root, table, brk.row!, x, brk.oldBottom, table.getBoundingClientRect().width / scale);
    }
    return root;
  }

  private lines(index: number, root: HTMLElement): void {
    const numbers = this.source.lineNumbers(index);
    if (!numbers.length) return;
    const list = div(`${this.source.rootClass()} dl-line-numbers`, 0, 0);
    for (const { text, right, y } of numbers) {
      const line = div("dl-line-number", right, y);
      const label = document.createElement("span");
      label.className = this.source.numberClass();
      label.textContent = text;
      line.append(label);
      list.append(line);
    }
    root.append(list);
  }

  private edge(root: HTMLElement, table: HTMLTableElement, row: number, x: number, y: number, width: number): void {
    const edge = tableEdge(table, row);
    if (!edge) return;
    const line = div("dl-edge", x, y - edge.width / 2, width);
    line.style.borderTop = edge.css;
    root.append(line);
  }

  private notes(page: PageLayout, index: number, root: HTMLElement): void {
    const separator = this.source.noteSeparator();
    if (page.notes.length) {
      let y = page.notesTop ?? page.bodyBottom - page.notes.reduce((sum, slice) => sum + slice.height, 0);
      const slices = page.notes.map((slice) => {
        const placed = { ...slice, y };
        y += slice.height;
        return placed;
      });
      this.noteList("footnote", page, index, root, slices[0].y - separator / 2, slices, slices[0].from > 0);
    }
    for (const { top, slices, continued } of endnotesOf(page)) this.noteList("endnote", page, index, root, top + separator / 2, slices, continued);
  }

  private noteList(
    kind: NoteKind, page: PageLayout, index: number, root: HTMLElement, rule: number,
    slices: { id: string; from: number; y: number; height: number }[], continued: boolean,
  ): void {
    const { geometry } = page;
    // Word draws a long rule over what goes on from the page before.
    root.append(div("dl-note-rule", geometry.left, rule, continued ? geometry.contentWidth : Math.min(192, geometry.contentWidth)));
    for (const slice of slices) {
      const element = this.source.note(kind, page, slice);
      if (!element) continue;
      const box = div("dl-note-slice", geometry.left, slice.y, geometry.contentWidth, slice.height);
      box.dataset.note = slice.id;
      box.dataset.kind = kind;
      box.addEventListener("click", (event) => this.source.onNote(index, kind, slice.id, event));
      box.append(element);
      root.append(box);
    }
  }
}

const breaksKey = (page: PageLayout) => page.breaks
  .map((brk) => `${brk.at}${brk.row ?? ""}${Math.round(brk.y)}:${Math.round(brk.oldBottom)}`).join();

const startKey = (page: PageLayout, next: PageLayout | undefined): string =>
  `${next ? breaksKey(next) : ""}|${breaksKey(page)}|${page.notes
    .map((slice) => `${slice.id}:${slice.from}-${slice.to}`).join()}${Math.round(page.notesTop ?? 0)}|${endnotesOf(page).map(({ top, slices }) => `${Math.round(top)}:${slices
    .map((slice) => `${slice.id}:${slice.from}-${slice.to}`).join()}`).join()}|${page.section}${page.variant}|${page.regions
    .map((region) => `${Math.round(region.top)}-${Math.round(region.bottom)}`).join()}`;

function tableEdge(table: HTMLTableElement, row: number): { css: string; width: number } | null {
  const cell = table.rows[Math.min(row, table.rows.length - 1)]?.cells[0];
  if (!cell) return null;
  const style = getComputedStyle(cell);
  for (const side of ["Top", "Bottom"] as const) {
    const width = Number.parseFloat(style[`border${side}Width`]);
    const line = style[`border${side}Style`];
    if (width > 0 && line !== "none" && line !== "hidden") {
      return { css: `${width}px ${line} ${style[`border${side}Color`]}`, width };
    }
  }
  return null;
}
