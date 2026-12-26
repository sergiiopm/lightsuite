import type { ChartSpec, PageSetup, PictureSpec, SheetInfo, SheetMeta, WorkbookEngine } from "@/engine/contract";
import { MAX_COLS, MAX_ROWS, type CellRange, type DocumentId, type SheetId } from "@/engine/types";
import type { ChartData } from "@/charts/data";
import { getFileName } from "@/files/path";
import { PrintCells } from "./cells";
import { contentOf } from "./content";
import { drawPage } from "./draw";
import { measureFont, paperSize, scaled, type FontMeasure, type Scaled } from "./paper";
import { paginate, sizeOf, type Axis, type Page } from "./pages";
import { SvgFonts } from "./svg-context";
import { heightsOf, withHeights } from "@/grid/geometry/heights";
import { SheetGeometry } from "@/grid/geometry/SheetGeometry";
import { TextMeasurer } from "@/grid/render/TextMeasurer";
import { LIGHT_THEME } from "@/grid/render/theme";

/** What the dialog changes of the setup of the file. It is only for that print. */
export type PrintChanges = Partial<Pick<PageSetup, "landscape" | "paper" | "margins" | "scale" | "fit" | "gridLines" | "headings">>;

export type PrintWhat = "workbook" | "sheet" | "selection";

/** More are not laid out: the browser would not hold them. */
export const MAX_PAGES = 1000;

/** Rows whose height is asked for at once. */
const ROWS = 5000;

/** Width of the column of the headings, in points: up to three digits and each one more. */
const HEADING = 20.76;
const HEADING_DIGIT = 5.64;

export interface SheetToPrint {
  readonly meta: SheetMeta;
  readonly info: SheetInfo;
  readonly setup: PageSetup;
  readonly geometry: SheetGeometry;
  readonly cells: PrintCells;
  readonly font: readonly [string, number];
  readonly measure: FontMeasure;
  readonly charts: ReadonlyArray<ChartSpec>;
  readonly pictures: ReadonlyArray<PictureSpec>;
}

export interface PrintedPage extends Page {
  readonly sheet: SheetToPrint;
  /** With the changes. */
  readonly setup: PageSetup;
  readonly percent: number;
  readonly scale: Scaled;
  readonly heading: { readonly width: number; readonly height: number };
  /** Its number in the headers, and whether it is the first of its sheet. */
  readonly number: number;
  readonly isFirst: boolean;
}

export interface Layout {
  readonly pages: ReadonlyArray<PrintedPage>;
  /** How many there are, though they are too many. */
  readonly count: number;
}

const axisOf = (axis: SheetGeometry["rows"]): Axis => ({
  next: (index) => (index < axis.count ? axis.nextVisible(index, 1) : -1),
  size: (index) => axis.sizeOf(index),
});

/** One print of a document. It reads each sheet once, so that the dialog can lay it out many times. */
export class PrintJob {
  readonly fonts = new SvgFonts();
  readonly date = new Date();
  private readonly sheets = new Map<SheetId, Promise<SheetToPrint>>();
  private readonly images = new Map<string, Promise<string | null>>();
  private readonly data = new Map<ChartSpec, Promise<ChartData>>();
  private isOver = false;

  constructor(
    readonly engine: WorkbookEngine, readonly doc: DocumentId, readonly metas: ReadonlyArray<SheetMeta>,
    readonly path: string | null, readonly name: string,
  ) {}

  get file(): string { return this.path ? getFileName(this.path) : this.name; }
  get folder(): string { return this.path ? this.path.slice(0, this.path.length - getFileName(this.path).length) : ""; }

  sheet(id: SheetId): Promise<SheetToPrint> {
    let known = this.sheets.get(id);
    if (!known) this.sheets.set(id, (known = this.read(id)));
    return known;
  }

  private async read(id: SheetId): Promise<SheetToPrint> {
    const { engine, doc } = this;
    const [said, setup, charts, pictures] = await Promise.all([engine.getSheetInfo(doc, id), engine.getPageSetup(doc, id), engine.getCharts(doc, id), engine.getPictures(doc, id)]);
    const heights = new Map<number, number>();
    const measurer = new TextMeasurer();
    for (let r0 = said.usedRange?.r0 ?? 1, last = said.usedRange?.r1 ?? 0; r0 <= last; r0 += ROWS) {
      for (const [row, height] of await heightsOf(engine, doc, id, r0, Math.min(last, r0 + ROWS - 1), said.defaultRowHeight, measurer, LIGHT_THEME)) heights.set(row, height);
    }
    const info = { ...said, rowOverrides: withHeights(said.rowOverrides, heights) };
    const geometry = new SheetGeometry();
    geometry.apply(info);
    const font = setup.font ?? ["Calibri", 11];
    return { meta: this.metas.find((meta) => meta.id === id)!, info, setup, geometry, cells: new PrintCells(engine, doc, id), font, measure: measureFont(font[0]), charts, pictures };
  }

  /** The pages, and nothing of what is in them yet. */
  async layout(what: PrintWhat, active: SheetId, selection: ReadonlyArray<CellRange>, changes: PrintChanges): Promise<Layout> {
    const ids = what === "workbook" ? this.metas.filter((meta) => !meta.hidden).map((meta) => meta.id) : [active];
    const pages: PrintedPage[] = [];
    let count = 0;
    let number = 1;
    for (const id of ids) {
      const sheet = await this.sheet(id);
      const setup = { ...sheet.setup, ...changes };
      const areas = await this.areas(sheet, what === "selection" ? selection : setup.areas);
      if (areas.length === 0) continue;
      const [width, height] = paperSize(setup).map((mm) => (mm / 25.4) * 72);
      const { left, right, top, bottom } = setup.margins;
      const digits = String(Math.max(...areas.map((area) => area.r1 + 1))).length;
      const headingOf = (percent: number) => ({
        width: setup.headings ? ((HEADING + Math.max(0, digits - 3) * HEADING_DIGIT) * percent) / 100 : 0,
        height: setup.headings ? scaleAt(percent).row(sheet.info.defaultRowHeight) : 0,
      });
      const known = new Map<number, Scaled>();
      const scaleAt = (percent: number): Scaled => {
        let scale = known.get(percent);
        if (!scale) known.set(percent, (scale = scaled(sheet.font, sheet.measure, percent)));
        return scale;
      };
      const cut = paginate(setup, areas, axisOf(sheet.geometry.rows), axisOf(sheet.geometry.cols), scaleAt, (percent) => {
        const heading = headingOf(percent);
        return { width: Math.max(20, width - (left + right) * 72 - heading.width), height: Math.max(20, height - (top + bottom) * 72 - heading.height) };
      });
      number = setup.firstPage ?? number;
      cut.pages.forEach((page, i) => {
        if (pages.length < MAX_PAGES) {
          pages.push({ ...page, sheet, setup, percent: cut.percent, scale: scaleAt(cut.percent), heading: headingOf(cut.percent), number: number + i, isFirst: i === 0 });
        }
      });
      count += cut.pages.length;
      number += cut.pages.length;
    }
    return { pages, count };
  }

  /** What is printed of a sheet: what is said, or from the first cell to the last one with something. */
  private async areas(sheet: SheetToPrint, said: ReadonlyArray<CellRange>): Promise<CellRange[]> {
    const isWhole = (range: CellRange) => range.r1 >= MAX_ROWS - 1 || range.c1 >= MAX_COLS - 1;
    if (said.length > 0 && !said.some(isWhole)) return [...said];
    const content = await contentOf(sheet);
    if (!content) return [];
    if (said.length === 0) return [content];
    return said.map((range) => (isWhole(range) ? { ...range, r1: Math.min(range.r1, content.r1), c1: Math.min(range.c1, content.c1) } : range))
      .filter((range) => range.r0 <= range.r1 && range.c0 <= range.c1);
  }

  async draw(page: PrintedPage, pages: number): Promise<string> {
    return drawPage(this, page, pages);
  }

  chartData(chart: ChartSpec): Promise<ChartData> {
    let known = this.data.get(chart);
    if (!known) this.data.set(chart, (known = import("@/charts/data").then((m) => m.resolveChartData(this.engine, this.doc, chart, this.metas))));
    return known;
  }

  /** The address of a picture, or null for what the browser does not draw. */
  image(part: string): Promise<string | null> {
    let known = this.images.get(part);
    if (!known) {
      known = Promise.all([this.engine.getPicture(this.doc, part), import("@/pictures/look")]).then(([data, { typeOf }]) => {
        const type = typeOf(new Uint8Array(data));
        return type && !this.isOver ? URL.createObjectURL(new Blob([data], { type })) : null;
      }).catch(() => null);
      this.images.set(part, known);
    }
    return known;
  }

  dispose(): void {
    this.isOver = true;
    for (const image of this.images.values()) void image.then((address) => { if (address) URL.revokeObjectURL(address); });
  }
}

/** Points of a run of rows or columns in the paper. */
export const partSize = (page: PrintedPage, axis: "rows" | "cols", first: number, last: number): number =>
  sizeOf(axisOf(page.sheet.geometry[axis]), axis === "rows" ? page.scale.row : page.scale.col, first, last);
