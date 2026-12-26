import { lookOf } from "@/charts/controller";
import { anchorToBox, type Box, type GridGeometry } from "@/charts/geometry";
import { renderChart } from "@/charts/render";
import type { BlockCache } from "@/grid/data/BlockCache";
import { SheetGeometry } from "@/grid/geometry/SheetGeometry";
import { overflowColumns, type GridLayout, type Pane, type PaneKind } from "@/grid/geometry/layout";
import { BaseRenderer } from "@/grid/render/BaseRenderer";
import { StyleResolver } from "@/grid/render/StyleResolver";
import { TextMeasurer } from "@/grid/render/TextMeasurer";
import { LIGHT_THEME, type GridTheme } from "@/grid/render/theme";
import { frameOf, imageIn, pictureBox } from "@/pictures/look";
import { currentLocale, dateToSerial, formatEditDate, formatEditTime, timeToFraction } from "@/lib/locale";
import { readHeader, type HeaderRun, type HeaderValues } from "./headers";
import { partSize, type PrintedPage, type PrintJob, type SheetToPrint } from "./job";
import { paperSize, PX } from "./paper";
import { asCanvas, escape, SvgContext } from "./svg-context";

/** Dots in a px of the drawing. Edges fall in whole ones. */
const DOTS = 4;
/** What is drawn of the cell before the first one: the line between them. */
const EDGE = 0.75;
/** Room around the cells, for the lines of their edges. */
const AROUND = 2;

const PAPER: GridTheme = {
  ...LIGHT_THEME, gridline: "#a3a6ab", placeholder: "transparent", headerBg: "transparent", headerText: "#000000", headerLine: "#a3a6ab",
  hiddenMarker: "transparent", frozenLine: "transparent",
};

/** The sheet as it is drawn in the paper, by the scale of its columns and rows. */
interface Drawn {
  readonly geometry: SheetGeometry;
  readonly renderer: BaseRenderer;
  readonly grid: GridGeometry;
}

const drawn = new WeakMap<SheetToPrint, Map<string, Drawn>>();

/** The renderer of the screen, over a sheet whose sizes are those of the paper. */
function sheetAt(page: PrintedPage): Drawn {
  const { sheet, setup, scale, percent } = page;
  const key = `${percent} ${setup.gridLines} ${setup.blackAndWhite}`;
  let known = drawn.get(sheet);
  if (!known) drawn.set(sheet, (known = new Map()));
  let one = known.get(key);
  if (one) return one;
  const { info, cells } = sheet;
  const px = (points: number) => (points * 100) / percent / PX;
  const geometry = new SheetGeometry();
  const sizes = (overrides: typeof info.rowOverrides, usual: number, measure: (px: number) => number) =>
    overrides.map((o) => ({ ...o, size: px(measure(o.size ?? usual)) }));
  geometry.rows.reset(info.rowCount, px(scale.row(info.defaultRowHeight)), sizes(info.rowOverrides, info.defaultRowHeight, scale.row));
  geometry.cols.reset(info.colCount, px(scale.col(info.defaultColWidth)), sizes(info.colOverrides, info.defaultColWidth, scale.col));
  geometry.merges.setAll(info.merges);
  geometry.showGridLines = setup.gridLines;
  const styles = new StyleResolver(PAPER, (id) => {
    const style = cells.style(id);
    return setup.blackAndWhite ? { ...style, color: "#000000", fill: undefined } : style;
  });
  styles.setScale(DOTS);
  const renderer = new BaseRenderer({ geom: geometry, cache: () => cells as unknown as BlockCache, styles, measurer: new TextMeasurer() }, PAPER);
  const grid: GridGeometry = {
    getRangeRect: ({ r0, c0, r1, c1 }) => {
      const [x, y] = [geometry.cols.offsetOf(c0), geometry.rows.offsetOf(r0)];
      return { x, y, left: x, top: y, width: geometry.cols.endOf(c1) - x, height: geometry.rows.endOf(r1) - y } as DOMRect;
    },
    getViewport: () => ({ topLeft: { row: 0, col: 0 }, zoom: 1 }),
  };
  one = { geometry, renderer, grid };
  known.set(key, one);
  return one;
}

/** One page, as an SVG in points as large as its paper. */
export async function drawPage(job: PrintJob, page: PrintedPage, pages: number): Promise<string> {
  const { setup, percent, heading } = page;
  const [widthMm, heightMm] = paperSize(setup);
  const [width, height] = [widthMm, heightMm].map((mm) => (mm / 25.4) * 72);
  const { margins } = setup;
  const size = {
    w: heading.width + (page.cols.titled ? partSize(page, "cols", ...setup.titleCols!) : 0) + partSize(page, "cols", page.cols.first, page.cols.last),
    h: heading.height + (page.rows.titled ? partSize(page, "rows", ...setup.titleRows!) : 0) + partSize(page, "rows", page.rows.first, page.rows.last),
  };
  const spare = { w: width - (margins.left + margins.right) * 72 - size.w, h: height - (margins.top + margins.bottom) * 72 - size.h };
  const x = margins.left * 72 + (setup.centerHorizontally ? Math.max(0, spare.w / 2) : 0);
  const y = margins.top * 72 + (setup.centerVertically ? Math.max(0, spare.h / 2) : 0);
  const cells = await drawCells(job, page);
  // From px of the sheet to points of the paper.
  const unit = (PX * percent) / 100;
  const inside = cells.context.svg(cells.width * unit, cells.height * unit, `x="${x - AROUND * unit}" y="${y - AROUND * unit}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${widthMm}mm" height="${heightMm}mm">${inside}${drawHeaders(job, page, pages, width, height)}</svg>`;
}

async function drawCells(job: PrintJob, page: PrintedPage): Promise<{ context: SvgContext; width: number; height: number }> {
  const { setup, sheet, percent, heading } = page;
  const { geometry, renderer, grid } = sheetAt(page);
  const { rows, cols } = geometry;
  const px = (points: number) => (points * 100) / percent / PX;
  const headerW = px(heading.width);
  const headerH = px(heading.height);
  const across = page.cols.titled ? setup.titleCols : null;
  const down = page.rows.titled ? setup.titleRows : null;
  const between = (axis: typeof rows, first: number, last: number) => axis.endOf(last) - axis.offsetOf(first);
  const frozenW = across ? between(cols, ...across) : 0;
  const frozenH = down ? between(rows, ...down) : 0;
  const mainW = between(cols, page.cols.first, page.cols.last);
  const mainH = between(rows, page.rows.first, page.rows.last);
  const pane = (kind: PaneKind, c: readonly [number, number], r: readonly [number, number], left: number, top: number): Pane => {
    // Those at the edge begin in the line of the cell before.
    const ex = left === 0 && headerW === 0 ? EDGE : 0;
    const ey = top === 0 && headerH === 0 ? EDGE : 0;
    const baseX = cols.offsetOf(c[0]) - ex;
    const baseY = rows.offsetOf(r[0]) - ey;
    return {
      kind, x: AROUND + headerW + left - ex, y: AROUND + headerH + top - ey, w: between(cols, ...c) + ex, h: between(rows, ...r) + ey,
      originX: baseX, originY: baseY, baseX, baseY, scrollDevX: 0, scrollDevY: 0, r0: r[0], r1: r[1], c0: c[0], c1: c[1], scrollsX: true, scrollsY: true,
    };
  };
  const mainCols = [page.cols.first, page.cols.last] as const;
  const mainRows = [page.rows.first, page.rows.last] as const;
  const main = pane("main", mainCols, mainRows, frozenW, frozenH);
  const panes = [
    ...(across && down ? [pane("corner", across, down, 0, 0)] : []),
    ...(down ? [pane("top", mainCols, down, frozenW, 0)] : []),
    ...(across ? [pane("left", across, mainRows, 0, frozenH)] : []),
    main,
  ];
  for (const { r0, r1, ...rest } of panes) {
    const { ce0, ce1 } = overflowColumns(geometry, { r0, r1, ...rest }, 1);
    await sheet.cells.load({ r0, r1, c0: ce0, c1: ce1 });
  }
  // The text of a merge is in its first cell, that may be in another page.
  for (const merge of geometry.merges.query({ r0: main.r0, r1: main.r1, c0: main.c0, c1: main.c1 })) await sheet.cells.load({ r0: merge.r0, r1: merge.r0, c0: merge.c0, c1: merge.c0 });

  const width = headerW + frozenW + mainW + 2 * AROUND;
  const height = headerH + frozenH + mainH + 2 * AROUND;
  const context = new SvgContext(Math.ceil(width * DOTS), Math.ceil(height * DOTS), job.fonts);
  const layout: GridLayout = {
    width, height, dpr: DOTS, zoom: 1, headerW: headerW && headerW + AROUND, headerH: headerH && headerH + AROUND, frozenW, frozenH, scrollX: 0, scrollY: 0, panes, main,
  };
  renderer.render(asCanvas(context), layout);
  const line = EDGE * DOTS;
  const [x0, y0] = [AROUND * DOTS - line, AROUND * DOTS - line];
  const [x1, y1] = [(width - AROUND) * DOTS, (height - AROUND) * DOTS];
  if (setup.gridLines || setup.headings) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = PAPER.gridline;
    context.fillRect(x0, y0, x1 - x0, line);
    context.fillRect(x0, y0, line, y1 - y0);
  }

  const over = (box: Box): Box | null => {
    const at = { ...box, x: box.x - main.baseX + main.x, y: box.y - main.baseY + main.y };
    const isIn = at.x < main.x + main.w && at.y < main.y + main.h && at.x + at.w > main.x && at.y + at.h > main.y;
    return isIn && box.w > 0 && box.h > 0 ? at : null;
  };
  const inMain = (draw: () => void) => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.save();
    context.beginPath();
    context.rect(main.x * DOTS, main.y * DOTS, main.w * DOTS, main.h * DOTS);
    context.clip();
    draw();
    context.restore();
  };
  for (const picture of sheet.pictures) {
    const whole = over(pictureBox(grid, picture));
    const address = whole && (await job.image(picture.part));
    if (!whole || !address) continue;
    const frame = frameOf(whole, picture);
    const image = imageIn(picture.crop);
    const [w, h] = [frame.w * DOTS, frame.h * DOTS];
    const [cx, cy] = [(frame.x + frame.w / 2) * DOTS, (frame.y + frame.h / 2) * DOTS];
    const [sx, sy] = picture.flip.map((isFlipped) => (isFlipped ? -1 : 1));
    const reach = picture.rotation % 180 === 0 ? [w, h] : [Math.hypot(w, h), Math.hypot(w, h)];
    inMain(() => context.place(
      `<g transform="translate(${cx} ${cy}) rotate(${picture.rotation}) scale(${sx} ${sy})"><svg x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}">` +
        `<image x="${image.x * w}" y="${image.y * h}" width="${image.w * w}" height="${image.h * h}" preserveAspectRatio="none" href="${escape(address)}"/></svg></g>`,
      cx - reach[0] / 2, cy - reach[1] / 2, reach[0], reach[1],
    ));
  }
  for (const chart of sheet.charts) {
    const box = over(anchorToBox(grid, chart.anchor));
    if (!box) continue;
    const data = await job.chartData(chart);
    inMain(() => {
      context.setTransform(DOTS, 0, 0, DOTS, box.x * DOTS, box.y * DOTS);
      renderChart(context as never, box.w, box.h, lookOf(chart), data);
    });
  }
  return { context, width, height };
}

// ------------------------------------------------------------------- headers

/** Excel puts the headers here, from the sides of the paper, when they do not follow the margins. */
const SIDE = 0.7 * 72;

function drawHeaders(job: PrintJob, page: PrintedPage, pages: number, width: number, height: number): string {
  const { setup, sheet, number, isFirst } = page;
  const text = (isFirst && setup.first) || (number % 2 === 0 && setup.even) || setup.odd;
  if (!text.header && !text.footer) return "";
  const { date } = job;
  const locale = currentLocale();
  const serial = dateToSerial(date.getFullYear(), date.getMonth() + 1, date.getDate()) ?? 0;
  const values: HeaderValues = {
    page: number, pages, file: job.file, folder: job.folder, sheet: sheet.meta.name, date: formatEditDate(serial, locale),
    time: formatEditTime(timeToFraction(date.getHours(), date.getMinutes(), 0), locale).replace(/^(\d+:\d\d):\d\d/, "$1"),
  };
  const scale = setup.headerScales ? page.percent / 100 : 1;
  const [left, right] = setup.headerAligns ? [setup.margins.left * 72, width - setup.margins.right * 72] : [SIDE, width - SIDE];
  const places = { L: [left, "start"], C: [(left + right) / 2, "middle"], R: [right, "end"] } as const;
  let out = "";
  for (const which of ["header", "footer"] as const) {
    const parts = readHeader(text[which], values);
    for (const side of ["L", "C", "R"] as const) {
      const lines = parts[side].map((runs) => lineOf(job, page, runs, scale));
      const all = lines.reduce((sum, line) => sum + line.ascent + line.descent, 0);
      let y = which === "header" ? setup.margins.header * 72 : height - setup.margins.footer * 72 - all;
      const [x, anchor] = places[side];
      for (const line of lines) {
        y += line.ascent;
        if (line.spans) out += `<text x="${x}" y="${Math.round(y * 100) / 100}" text-anchor="${anchor}" xml:space="preserve">${line.spans}</text>`;
        y += line.descent;
      }
    }
  }
  return out;
}

function lineOf(job: PrintJob, page: PrintedPage, runs: ReadonlyArray<HeaderRun>, scale: number): { spans: string; ascent: number; descent: number } {
  const [family, points] = page.sheet.font;
  const fontOf = (run: HeaderRun | null) => {
    const size = Math.round((run?.size ?? points) * scale * (run?.raised ? 0.65 : 1) * 100) / 100;
    return `${run?.italic ? "italic " : ""}${run?.bold ? "bold " : ""}${size}px "${(run?.font ?? family).replace(/["\\]/g, "")}", Calibri, Carlito, sans-serif`;
  };
  let [ascent, descent] = [0, 0];
  let spans = "";
  for (const run of runs.length ? runs : [null]) {
    const font = fontOf(run);
    const metrics = job.fonts.text(font, "x");
    ascent = Math.max(ascent, metrics.fontBoundingBoxAscent);
    descent = Math.max(descent, metrics.fontBoundingBoxDescent);
    if (!run) continue;
    const lines = [run.underline ? `underline${run.underline === 2 ? " double" : ""}` : "", run.strike ? "line-through" : ""].filter(Boolean).join(" ");
    const shift = run.raised ? ` baseline-shift="${run.raised > 0 ? "super" : "sub"}"` : "";
    spans += `<tspan class="${job.fonts.name(font)}" fill="${run.color ?? "#000000"}"${lines ? ` text-decoration="${lines}"` : ""}${shift}>${escape(run.text)}</tspan>`;
  }
  return { spans, ascent, descent };
}
