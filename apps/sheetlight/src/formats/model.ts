import { t } from "@/app/i18n";
import { resolveRef } from "@/charts/refs";
import { readFormula, showFormula } from "@/editor/language";
import type {
  CellOperator, DatePeriod, FormatKind, FormatLimit, FormatLook, FormatRule, FormatStop, IconSetName, LimitKind, SheetMeta, TextOperator,
} from "@/engine/contract";
import { MAX_COLS, MAX_ROWS, cellName, colName, type CellRange, type SheetId } from "@/engine/types";
import {
  dateToSerial, formatEditDate, formatEditTime, localNumber, parseUserInput, serialToDate, timeToFraction, toEditText, type Locale,
} from "@/lib/locale";

/**
 * The conditional formats as the panel has them: the same `FormatKind` as the engine, with its
 * formulas in the language of the user. `prepare` gives the rule of the engine, or what is wrong.
 */

export type KindName = Exclude<FormatKind["type"], "other">;
export type KindOf<T extends FormatKind["type"]> = Extract<FormatKind, { type: T }>;

export const KINDS: Record<KindName, `formats.${"kCell" | "kText" | "kDate" | "kRepeated" | "kBlank" | "kError" | "kTop" | "kAverage" | "kFormula" | "kScale" | "kBar" | "kIcons"}`> = {
  cell: "formats.kCell", text: "formats.kText", date: "formats.kDate", repeated: "formats.kRepeated", blank: "formats.kBlank", error: "formats.kError",
  top: "formats.kTop", average: "formats.kAverage", formula: "formats.kFormula", scale: "formats.kScale", bar: "formats.kBar", icons: "formats.kIcons",
};
export const OPERATORS: readonly CellOperator[] = ["greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual", "equal", "notEqual", "between", "notBetween"];
export const TEXT_OPERATORS: readonly TextOperator[] = ["contains", "notContains", "beginsWith", "endsWith"];
export const PERIODS: readonly DatePeriod[] = ["yesterday", "today", "tomorrow", "last7Days", "lastWeek", "thisWeek", "nextWeek", "lastMonth", "thisMonth", "nextMonth"];

/** The six of Excel. */
export const PRESETS = {
  red: { fill: "#ffc7ce", color: "#9c0006" },
  yellow: { fill: "#ffeb9c", color: "#9c5700" },
  green: { fill: "#c6efce", color: "#006100" },
  redFill: { fill: "#ffc7ce" },
  redText: { color: "#9c0006" },
  redBorder: { border: { style: "thin", color: "#9c0006" } },
} as const satisfies Record<string, FormatLook>;
export type PresetName = keyof typeof PRESETS;

/** Colors from the lowest to the highest, those of Excel. */
export const SCALES = {
  gyr: ["#f8696b", "#ffeb84", "#63be7b"],
  ryg: ["#63be7b", "#ffeb84", "#f8696b"],
  bwr: ["#5a8ac6", "#fcfcff", "#f8696b"],
  gw: ["#fcfcff", "#63be7b"],
  wg: ["#63be7b", "#fcfcff"],
  rw: ["#fcfcff", "#f8696b"],
} as const;
export type ScaleName = keyof typeof SCALES;

/** The ones that are offered. Those of a file keep theirs. */
export const SETS = {
  "3Arrows": "formats.arrows3", "3TrafficLights1": "formats.lights3", "3Flags": "formats.flags3", "3Signs": "formats.signs3", "5Arrows": "formats.arrows5", "5Rating": "formats.bars5",
} as const satisfies Partial<Record<IconSetName, string>>;
export const iconCount = (set: IconSetName): number => Number(set[0]);

const limit = (kind: LimitKind, value = "", above = false): FormatLimit => ({ kind, value, above });
/** Without a value of its own. */
export const isOpen = (kind: LimitKind): boolean => kind === "min" || kind === "max" || kind === "autoMin" || kind === "autoMax";

/** As Excel makes them: at 0, 33 and 67 %, or every 20 %. */
export const usualLimits = (set: IconSetName): FormatLimit[] => {
  const count = iconCount(set);
  return Array.from({ length: count - 1 }, (_, i) => limit("percent", String(Math.round(((i + 1) * 100) / count))));
};

/** The limits are kept: only the colors, and whether there is one in the middle, change. */
export function withColors(colors: readonly string[], stops: readonly FormatStop[] = []): FormatStop[] {
  const [first, last] = [stops[0]?.limit ?? limit("min"), stops.at(-1)?.limit ?? limit("max")];
  const middle = stops.length === 3 ? stops[1].limit : limit("percentile", "50");
  const limits = colors.length === 3 ? [first, middle, last] : [first, last];
  return limits.map((of, i) => ({ limit: of, color: colors[i] }));
}

export function newKind(type: KindName): FormatKind {
  switch (type) {
    case "cell": return { type, operator: "greaterThan", values: [""] };
    case "text": return { type, operator: "contains", value: "" };
    case "date": return { type, period: "today" };
    case "repeated": return { type, unique: false };
    case "blank": return { type, not: false };
    case "error": return { type, not: false };
    case "top": return { type, bottom: false, percent: false, rank: 10 };
    case "average": return { type, below: false, equal: false, deviations: 0 };
    case "formula": return { type, formula: "" };
    case "scale": return { type, stops: withColors(SCALES.gyr) };
    case "bar": return { type, min: limit("autoMin"), max: limit("autoMax"), color: "#638ec6", gradient: true, border: true, hideValue: false };
    case "icons": return { type, set: "3Arrows", limits: usualLimits("3Arrows"), reverse: false, hideValue: false };
  }
}

/** These draw on their own: they have no format, and they do not stop the ones after them. */
export const draws = (kind: FormatKind): boolean => kind.type === "scale" || kind.type === "bar" || kind.type === "icons";

export const isPlain = (look: FormatLook): boolean => Object.values(look).every((value) => value === undefined);

export function presetOf(look: FormatLook): PresetName | null {
  const say = ({ fill, color, bold, italic, underline, strike, border }: FormatLook) =>
    JSON.stringify([fill, color, bold, italic, underline, strike, border?.style, border?.color].map((value) => value ?? null)).toLowerCase();
  return (Object.keys(PRESETS) as PresetName[]).find((name) => say(PRESETS[name]) === say(look)) ?? null;
}

// ------------------------------------------------------------------ cells

const LAST_ROW = MAX_ROWS - 1;
const LAST_COL = MAX_COLS - 1;

export function rangeText({ r0, c0, r1, c1 }: CellRange): string {
  if (r0 === 0 && r1 === LAST_ROW) return `${colName(c0)}:${colName(c1)}`;
  if (c0 === 0 && c1 === LAST_COL) return `${r0 + 1}:${r1 + 1}`;
  const from = cellName({ row: r0, col: c0 });
  return r0 === r1 && c0 === c1 ? from : `${from}:${cellName({ row: r1, col: c1 })}`;
}
export const rangesText = (ranges: ReadonlyArray<CellRange>, locale: Locale): string => ranges.map(rangeText).join(`${locale.list} `);

/** Cells of the sheet, with a comma or a semicolon between them. Null when they are not. */
export function readRanges(text: string, sheets: ReadonlyArray<SheetMeta>, sheet: SheetId): CellRange[] | null {
  const parts = text.trim().replace(/^=/, "").split(/[;,](?=(?:[^']*'[^']*')*[^']*$)/).map((part) => part.trim());
  const found = parts.map((part) => resolveRef(part, sheets, sheet));
  return found.every((areas) => areas?.length === 1 && areas[0].sheet === sheet) ? found.map((areas) => areas![0].range) : null;
}

export const firstCell = (ranges: ReadonlyArray<CellRange>) => ({ row: Math.min(...ranges.map(({ r0 }) => r0)), col: Math.min(...ranges.map(({ c0 }) => c0)) });

export const touches = (rule: FormatRule, ranges: ReadonlyArray<CellRange>): boolean =>
  rule.ranges.some((a) => ranges.some((b) => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1));

// ----------------------------------------------------------------- values

/** Every value of a kind, by the name of its field. */
function mapValues(kind: FormatKind, change: (value: string, field: Field, always: boolean) => string): FormatKind {
  const ofLimit = (of: FormatLimit, field: Field): FormatLimit => (isOpen(of.kind) ? of : { ...of, value: change(of.value, field, of.kind === "formula") });
  switch (kind.type) {
    case "cell": return { ...kind, values: kind.values.map((value, i) => change(value, `value${i}`, false)) };
    case "text": return { ...kind, value: change(kind.value, "value0", false) };
    case "formula": return { ...kind, formula: change(kind.formula, "value0", true) };
    case "scale": return { ...kind, stops: kind.stops.map((stop, i) => ({ ...stop, limit: ofLimit(stop.limit, `value${i}`) })) };
    case "bar": return { ...kind, min: ofLimit(kind.min, "value0"), max: ofLimit(kind.max, "value1") };
    case "icons": return { ...kind, limits: kind.limits.map((of, i) => ofLimit(of, `value${i}`)) };
    default: return kind;
  }
}

const DAY = /^(?:(\d{4})-(\d\d)-(\d\d))?\s?(?:(\d\d):(\d\d):(\d\d))?$/;

/** A value of the engine, as a cell with it shows it when it is edited. */
function shownValue(value: string, locale: Locale): string {
  const day = value ? DAY.exec(value) : null;
  if (day) {
    const [y, m, d, hh, mi, ss] = day.slice(1).map((part) => (part === undefined ? null : Number(part)));
    const serial = (y === null ? 0 : dateToSerial(y, m!, d!) ?? 0) + (hh === null ? 0 : timeToFraction(hh, mi!, ss!));
    return [y === null ? "" : formatEditDate(serial, locale), hh === null ? "" : formatEditTime(serial, locale)].filter(Boolean).join(" ");
  }
  const upper = value.toUpperCase();
  const input = { input: value, format: { numFmt: "general" } };
  if (upper === "TRUE" || upper === "FALSE") return toEditText({ ...input, value: { type: "bool", value: upper === "TRUE" } }, locale);
  if (value.trim() !== "" && Number.isFinite(Number(value))) return toEditText({ ...input, value: { type: "number", value: Number(value) } }, locale);
  return toEditText({ ...input, value: { type: "text", value } }, locale);
}

/** What was typed, read as a cell reads it: the same for every region, and with its days apart from its numbers. */
function readValue(text: string, locale: Locale): string {
  const read = parseUserInput(text.trim(), locale);
  if (read.kind !== "date" && read.kind !== "time") return read.input;
  const serial = Number(read.input);
  const { y, m, d, hh, mi, ss } = serialToDate(serial);
  const two = (n: number) => String(n).padStart(2, "0");
  const time = `${two(hh)}:${two(mi)}:${two(ss)}`;
  if (serial < 1) return time;
  return `${String(y).padStart(4, "0")}-${two(m)}-${two(d)}${Number.isInteger(serial) ? "" : ` ${time}`}`;
}

/** A kind of the engine, as this user reads it. */
export const shownKind = (kind: FormatKind, locale: Locale): FormatKind =>
  mapValues(kind, (value) => (value.startsWith("=") ? showFormula(value, locale) : kind.type === "text" ? value : shownValue(value, locale)));

/** A plain number, or null for anything else. */
export function plainNumber(text: string, locale: Locale): number | null {
  const clean = text.trim().split(locale.group).join("").replace(locale.decimal, ".");
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(clean) ? Number(clean) : null;
}

export type Field = `value${number}` | "cells" | "rule";
export type Errors = Partial<Record<Field, string>>;

export interface Draft {
  readonly cells: string;
  readonly kind: FormatKind;
  /** How many, as it is written, in the rules of the first ones. */
  readonly rank: string;
  readonly look: FormatLook;
  readonly stop: boolean;
}
export type Prepared =
  | { readonly rule: FormatRule; readonly errors?: undefined }
  /** `missing`: nothing is wrong yet, something is still to be written. */
  | { readonly rule?: undefined; readonly errors: Errors; readonly missing: boolean };

export const draftOf = (rule: FormatRule, locale: Locale): Draft => ({ cells: rangesText(rule.ranges, locale), kind: shownKind(rule.kind, locale), rank: rule.kind.type === "top" ? String(rule.kind.rank) : "10", look: rule.look, stop: rule.stop });

export function prepare({ cells, kind, rank, look, stop }: Draft, sheets: ReadonlyArray<SheetMeta>, sheet: SheetId, locale: Locale): Prepared {
  const absent: Errors = {};
  const wrong: Errors = {};
  const ranges = readRanges(cells, sheets, sheet);
  if (!ranges) wrong.cells = t("formats.badCells", { example: rangesText([{ r0: 0, c0: 0, r1: 9, c1: 0 }, { r0: 0, c0: 2, r1: 9, c1: 2 }], locale) });
  const read = mapValues(kind, (value, field, always) => {
    if (kind.type === "text" ? value === "" : value.trim().replace(/^=\s*$/, "") === "") {
      absent[field] = t(kind.type === "text" ? "formats.noText" : kind.type === "formula" ? "formats.noFormula" : "formats.noValue");
      return value;
    }
    const written = value.trim();
    // Where only a formula goes, the equals sign can be left out.
    const formula = always && !written.startsWith("=") ? `=${written}` : written;
    const plain = formula.startsWith("=") || kind.type === "text" ? formula : readValue(written, locale);
    if (!plain.startsWith("=")) return kind.type === "text" ? value : plain;
    const reading = readFormula(plain, locale);
    if ("formula" in reading) return reading.formula;
    wrong[field] = reading.message.split("\n\n")[0];
    return value;
  });
  const count = plainNumber(rank, locale);
  if (kind.type === "top") {
    const most = kind.percent ? 100 : 1000;
    if (rank.trim() === "") absent.value0 = t("formats.noValue");
    else if (count === null || !Number.isInteger(count) || count < 1 || count > most) wrong.value0 = t("formats.badRank", { most: localNumber(most, 0) });
  }
  const numbers = (values: ReadonlyArray<string>) => values.map((value) => plainNumber(value, locale));
  const above = (low: number | null, high: number | null) => low !== null && high !== null && low > high;
  const same = (a: FormatLimit, b: FormatLimit) => a.kind === b.kind && !isOpen(a.kind);
  if (kind.type === "cell" && kind.values.length === 2) {
    const [low, high] = numbers(kind.values);
    if (above(low, high)) wrong.value0 = t("formats.crossed");
  } else if (kind.type === "bar" || kind.type === "scale") {
    const limits = kind.type === "bar" ? [kind.min, kind.max] : kind.stops.map((stop) => stop.limit);
    const values = numbers(limits.map((of) => of.value));
    for (let i = 1; i < limits.length; i += 1) {
      for (let j = 0; j < i; j += 1) if (same(limits[i], limits[j]) && above(values[j], values[i])) wrong[`value${j}`] ??= t(limits.length === 2 ? "formats.crossed" : "formats.disordered");
    }
  } else if (kind.type === "icons") {
    const values = numbers(kind.limits.map((of) => of.value));
    for (let i = 1; i < values.length; i += 1) if (same(kind.limits[i], kind.limits[i - 1]) && above(values[i - 1], values[i])) wrong[`value${i}`] = t("formats.disordered");
  }
  const errors = { ...absent, ...wrong };
  if (!ranges || Object.keys(errors).length) return { errors, missing: Object.keys(wrong).length === 0 };
  const alone = draws(kind);
  return { rule: { ranges, kind: read.type === "top" ? { ...read, rank: count! } : read, look: alone ? {} : look, stop: !alone && stop } };
}

// ---------------------------------------------------------------- in words

export function describe(kind: FormatKind, locale: Locale): string {
  const shown = shownKind(kind, locale);
  switch (shown.type) {
    case "cell": return `${t(`formats.${shown.operator}`)} ${shown.values.length === 2 ? t("formats.and", { a: shown.values[0], b: shown.values[1] }) : shown.values[0]}`;
    case "text": return `${t(`formats.${shown.operator}`)} ${shown.value.startsWith("=") ? shown.value : `"${shown.value}"`}`;
    case "date": return t(`formats.${shown.period}`);
    case "repeated": return t(shown.unique ? "formats.unique" : "formats.repeated");
    case "blank": return t(shown.not ? "formats.notBlank" : "formats.blank");
    case "error": return t(shown.not ? "formats.notError" : "formats.error");
    case "top": return t(shown.bottom ? "formats.bottomOf" : "formats.topOf", { count: shown.percent ? `${shown.rank} %` : String(shown.rank) });
    case "average": return t(`formats.${shown.below ? "below" : "above"}${shown.equal ? "Equal" : ""}`);
    case "formula": return shown.formula;
    case "scale": return t("formats.kScale");
    case "bar": return t("formats.kBar");
    case "icons": return t("formats.kIcons");
    case "other": return t("formats.otherKind");
  }
}
