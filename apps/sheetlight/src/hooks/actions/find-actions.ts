import { t } from "@/app/i18n";
import { EngineError, type CellInput, type EngineOp, type FindMatch, type FindQuery, type SheetMeta } from "@/engine/contract";
import { cellName, cellRange, type CellAddress } from "@/engine/types";
import { otherFunctions, readFormula } from "@/editor/language";
import type { AppController } from "@/hooks/app-controller";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { isSingleCell, parseReference } from "@/hooks/selection-ops";
import { currentLocale, parseUserInput, toEditText } from "@/lib/locale";

/** "Buscar y reemplazar" (Ctrl+F / Ctrl+H) and "Ir a" (Ctrl+G). */

export interface FindOptions {
  readonly text: string;
  readonly matchCase: boolean;
  readonly wholeCell: boolean;
  readonly lookIn: "formulas" | "values";
  readonly scope: "sheet" | "workbook";
  readonly byColumns: boolean;
}

export const DEFAULT_FIND_OPTIONS: FindOptions = {
  text: "",
  matchCase: false,
  wholeCell: false,
  lookIn: "formulas",
  scope: "sheet",
  byColumns: false,
};

export const FIND_LIMIT = 10_000;
/** The engine counts them in 32 bits. */
const EVERY_MATCH = 0xffff_ffff;

/** Engine query for the options; a multi-cell selection restricts the search like Excel. */
export function buildQuery(c: AppController, options: FindOptions, limit = FIND_LIMIT): FindQuery | null {
  const session = c.session;
  const s = c.selection;
  if (!session || !s || options.text === "") return null;
  const multi = s.ranges.length > 1 || !isSingleCell(s.ranges[0]);
  return {
    text: options.text,
    matchCase: options.matchCase,
    wholeCell: options.wholeCell,
    lookIn: options.lookIn,
    sheet: options.scope === "sheet" ? s.sheet : null,
    within: options.scope === "sheet" && multi ? s.ranges : undefined,
    byColumns: options.byColumns,
    limit,
  };
}

/** Sort key: sheet order, then rows (or columns) like Excel's search order. */
export function matchOrder(sheets: ReadonlyArray<SheetMeta>, byColumns: boolean) {
  const sheetIndex = new Map(sheets.map((s, i) => [s.id, i]));
  return (a: { sheet: number } & CellAddress, b: { sheet: number } & CellAddress): number => {
    const sa = sheetIndex.get(a.sheet) ?? 0;
    const sb = sheetIndex.get(b.sheet) ?? 0;
    if (sa !== sb) return sa - sb;
    return byColumns ? a.col - b.col || a.row - b.row : a.row - b.row || a.col - b.col;
  };
}

/** Next match after `from` (wrapping), or before it when `backwards`. */
export function pickNext(
  matches: ReadonlyArray<FindMatch>,
  from: { sheet: number } & CellAddress,
  sheets: ReadonlyArray<SheetMeta>,
  byColumns: boolean,
  backwards = false,
): FindMatch | null {
  if (matches.length === 0) return null;
  const compare = matchOrder(sheets, byColumns);
  const sorted = [...matches].sort(compare);
  if (backwards) {
    for (let i = sorted.length - 1; i >= 0; i -= 1) if (compare(sorted[i], from) < 0) return sorted[i];
    return sorted[sorted.length - 1];
  }
  return sorted.find((m) => compare(m, from) > 0) ?? sorted[0];
}

type Written = NonNullable<FindMatch["written"]>;

/** What the formula bar shows for a cell, without the mark that only says that it is a text. */
function shownInBar({ input, value, numFmt }: Written): { mark: string; text: string } {
  const text = toEditText({ input, value, format: { numFmt } });
  return value.type === "text" && !input.startsWith("=") && text.startsWith("'") ? { mark: "'", text: text.slice(1) } : { mark: "", text };
}

/** Every appearance of a text, however it is written unless `matchCase`. */
function pattern(options: Pick<FindQuery, "text" | "matchCase" | "wholeCell">): RegExp {
  const text = options.text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  return new RegExp(options.wholeCell ? `^${text}$` : text, options.matchCase ? "gu" : "giu");
}

/**
 * The matches of a query. In formulas, what is compared is what the formula bar shows, so that `SUMA(`, `1,5` and
 * `25/12/2026` are found although the engine has `SUM(`, `1.5` and a number of days.
 */
async function search(c: AppController, query: FindQuery): Promise<FindMatch[]> {
  const session = c.session;
  if (!session) return [];
  if (query.lookIn === "values") return session.after(() => c.engine.find(session.doc, query));
  const found = await session.after(() => c.engine.find(session.doc, { ...query, candidates: true }));
  const looked = pattern(query);
  return found
    .filter(({ written }) => !written || shownInBar(written).text.search(looked) >= 0)
    .sort(matchOrder(session.info.sheets, query.byColumns ?? false))
    .slice(0, query.limit);
}

/** The ops that replace a text in some matches: what is left is read as if somebody wrote it. */
function replacing(matches: ReadonlyArray<FindMatch>, query: FindQuery, replacement: string): EngineOp[] {
  const locale = currentLocale();
  const looked = pattern(query);
  const sheets = new Map<number, CellInput[]>();
  for (const { sheet, row, col, written } of matches) {
    if (!written) continue;
    const { mark, text } = shownInBar(written);
    const typed = mark + text.replace(looked, () => replacement);
    if (typed === mark + text) continue;
    const parsed = parseUserInput(typed, locale, { cellNumFmt: written.numFmt });
    let { input } = parsed;
    if (parsed.kind === "formula") {
      const reading = readFormula(input, locale, otherFunctions(written.input));
      if ("message" in reading) throw new EngineError("invalidFormula", `${t("msg.badReplacement", { cell: cellName({ row, col }), formula: typed.length > 200 ? `${typed.slice(0, 200)}…` : typed })} ${reading.message.split("\n")[0]}`);
      input = reading.formula;
    }
    const cells = sheets.get(sheet) ?? [];
    cells.push({ row, col, input, ...(parsed.numFmt !== undefined && { numFmt: parsed.numFmt }), ...(typed !== input && { typed }) });
    sheets.set(sheet, cells);
  }
  return [...sheets].map(([sheet, cells]) => ({ type: "setCells", sheet, cells }));
}

export async function findAll(c: AppController, options: FindOptions, limit = 1000): Promise<FindMatch[]> {
  const session = c.session;
  const query = buildQuery(c, options, limit);
  if (!session || !query) return [];
  const matches = await search(c, query);
  return matches.sort(matchOrder(session.info.sheets, options.byColumns));
}

/** Moves the active cell to a match; keeps a multi-cell selection when searching inside it. */
export async function revealMatch(c: AppController, match: FindMatch, keepSelection = false): Promise<void> {
  const session = c.session;
  if (!session) return;
  const s = session.selection.get();
  if (keepSelection && match.sheet === s.sheet) {
    const index = s.ranges.findIndex((r) => r.r0 <= match.row && match.row <= r.r1 && r.c0 <= match.col && match.col <= r.c1);
    if (index !== -1) {
      session.selection.set({ ...s, activeRange: index, active: { row: match.row, col: match.col } });
      session.grid?.scrollIntoView({ row: match.row, col: match.col });
      return;
    }
  }
  await c.select(match.sheet, cellRange(match), { row: match.row, col: match.col });
}

export async function findNext(c: AppController, options: FindOptions, backwards = false): Promise<FindMatch | null> {
  const session = c.session;
  const query = buildQuery(c, options);
  if (!session || !query) return null;
  try {
    const matches = await search(c, query);
    const s = session.selection.get();
    const next = pickNext(matches, { sheet: s.sheet, ...s.active }, session.info.sheets, options.byColumns, backwards);
    if (!next) {
      c.notify(t("msg.notFound", { text: options.text }), "info");
      return null;
    }
    await revealMatch(c, next, query.within !== undefined);
    return next;
  } catch (error) {
    c.notify(error instanceof Error ? error.message : t("msg.findFailed"), "error");
    return null;
  }
}

/** Replaces in the matches; null when it could not. A file of data has no formulas, and its engine does it all. */
async function replaceIn(c: AppController, session: WorkbookSession | null, matches: ReadonlyArray<FindMatch>, query: FindQuery, replacement: string, whole: EngineOp): Promise<number | null> {
  if (matches.some((match) => !match.written)) return (await c.apply([whole], session))?.affected ?? null;
  try {
    const ops = replacing(matches, query, replacement);
    const count = ops.reduce((sum, op) => sum + (op.type === "setCells" ? op.cells.length : 0), 0);
    return count === 0 || (await c.apply(ops, session)) ? count : null;
  } catch (error) {
    c.notify(error instanceof Error ? error.message : t("msg.findFailed"), "error");
    return null;
  }
}

/** Replaces the active cell if it matches, then moves to the next match. */
export async function replaceOne(c: AppController, options: FindOptions, replacement: string): Promise<FindMatch | null> {
  const session = c.session;
  const query = buildQuery(c, options);
  if (!session || !query) return null;
  const s = session.selection.get();
  const at = { sheet: s.sheet, row: s.active.row, col: s.active.col };
  const here = await search(c, { ...query, lookIn: "formulas", sheet: s.sheet, within: [cellRange(s.active)], limit: 1 }).catch(() => []);
  if (here.length > 0 && (await replaceIn(c, session, here, query, replacement, { type: "replace", query, replacement, all: false, at })) === null) return null;
  return findNext(c, options);
}

export async function replaceAll(c: AppController, options: FindOptions, replacement: string): Promise<number> {
  const session = c.session;
  const query = buildQuery(c, options, EVERY_MATCH);
  if (!query) return 0;
  const found = await search(c, { ...query, lookIn: "formulas" }).catch(() => null);
  if (!found) {
    c.notify(t("msg.findFailed"), "error");
    return 0;
  }
  const whole: EngineOp = { type: "replace", query: { ...query, limit: FIND_LIMIT }, replacement, all: true };
  const count = await replaceIn(c, session, found.filter((match) => !match.written?.filtered), query, replacement, whole);
  if (count !== null) c.notify(count === 0 ? t("msg.notFound", { text: options.text }) : t("msg.replaced", { count }), "info");
  return count ?? 0;
}

/** "Ir a": returns a Spanish error, or null when it navigated. */
export async function goTo(c: AppController, text: string): Promise<string | null> {
  const session = c.session;
  if (!session) return t("msg.noWorkbook");
  const ref = parseReference(text, session.info.sheets);
  if (!ref) return t("msg.badReference");
  const sheet = ref.sheet ?? session.activeSheet;
  const meta = session.info.sheets.find((s) => s.id === sheet);
  if (meta?.hidden) return t("msg.sheetHidden", { name: meta.name });
  await c.select(sheet, ref.range);
  return null;
}
