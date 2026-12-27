import type {
  CellAddress,
  CellRange,
  Direction,
  DocumentId,
  SheetId,
  StyleId,
} from "@/engine/types";

/**
 * The `WorkbookEngine` contract: everything the UI knows about a workbook goes
 * through this interface. The production implementation (`TauriEngine`) talks
 * to the native IronCalc engine in `src-tauri/src/engine`; `MemoryEngine` is a
 * small in-memory fake for tests and for developing UI without the backend.
 *
 * Rules (see docs/ARCHITECTURE.md):
 * - Everything is async; nothing here may block the UI thread.
 * - Rows/cols are 0-based. Formulas use en-US syntax (`=SUM(A1:A5,2)`).
 * - One `apply()` call is one undo step. Undo/redo history lives in the engine.
 * - The engine owns values, number formatting, locale-aware display strings,
 *   conditional formatting and recalculation. The grid only renders display
 *   strings + style ids.
 * - Errors reject with `EngineError`; `message` is user-facing Spanish.
 */

// ---------------------------------------------------------------------------
// Blocks (grid data transport)
// ---------------------------------------------------------------------------

/** Blocks are fixed tiles of 64 rows x 16 cols, stored row-major. */
export const BLOCK_ROWS = 64;
export const BLOCK_COLS = 16;
export const BLOCK_SIZE = BLOCK_ROWS * BLOCK_COLS;

export const CellKind = {
  Empty: 0,
  Text: 1,
  Number: 2,
  Bool: 3,
  Error: 4,
  /** Row not loaded yet (large CSV still streaming). Rendered as a placeholder. */
  Pending: 5,
} as const;
export type CellKind = (typeof CellKind)[keyof typeof CellKind];

/** Bit flags per cell (`CellBlock.flags`). */
export const CellFlag = {
  Formula: 1 << 0,
  Comment: 1 << 1,
  Validation: 1 << 2,
  Spill: 1 << 3,
  Hyperlink: 1 << 4,
  /** A number with the General format, which gives digits away when the column is narrow. */
  General: 1 << 5,
} as const;

export interface BlockKey {
  /** Block row = floor(row / BLOCK_ROWS). */
  readonly br: number;
  /** Block col = floor(col / BLOCK_COLS). */
  readonly bc: number;
}

/**
 * One tile of display data. Dense and row-major: cell (r, c) inside the block
 * is index `r * BLOCK_COLS + c`. The text of cell i is
 * `text.slice(textOffsets[i], textOffsets[i + 1])` (equal offsets = no text).
 */
export interface CellBlock extends BlockKey {
  readonly sheet: SheetId;
  /** Opaque content version: equal version => identical block content. */
  readonly version: number;
  readonly text: string;
  /** BLOCK_SIZE + 1 offsets (UTF-16 code units) into `text`. */
  readonly textOffsets: Uint32Array;
  readonly kinds: Uint8Array;
  readonly styleIds: Uint32Array;
  readonly flags: Uint8Array;
  /** Data bars and icons, by the index of their cell. Absent when the block has none. */
  readonly marks?: ReadonlyMap<number, CellMark>;
}

/** What a conditional format draws in a cell besides its style. */
export interface CellMark {
  readonly bar?: CellBar;
  readonly icon?: CellIcon;
}

/** A data bar. The places go from 0 (left edge of the cell) to 1 (right edge). */
export interface CellBar {
  /** Where the bar is, `from <= to`. Equal when there is no bar to draw, only its axis. */
  readonly from: number;
  readonly to: number;
  /** `#rrggbb` */
  readonly color: string;
  /** Fades from `color` to white, away from the side it grows from. */
  readonly gradient: boolean;
  /** `#rrggbb`; null without a border. */
  readonly border: string | null;
  /** It grows to the left: a negative value, or a bar from right to left. */
  readonly leftwards: boolean;
  /** Where the axis is; null when there is none to draw. */
  readonly axis: number | null;
  /** `#rrggbb` */
  readonly axisColor: string;
  /** The cell shows the bar and not its number. */
  readonly hideValue: boolean;
}

/** Names of the file format, with the number of icons first. */
export type IconSetName =
  | "3Arrows" | "3ArrowsGray" | "3Flags" | "3TrafficLights1" | "3TrafficLights2" | "3Signs" | "3Symbols" | "3Symbols2"
  | "3Stars" | "3Triangles"
  | "4Arrows" | "4ArrowsGray" | "4RedToBlack" | "4Rating" | "4TrafficLights"
  | "5Arrows" | "5ArrowsGray" | "5Rating" | "5Quarters" | "5Boxes";

export interface CellIcon {
  readonly set: IconSetName;
  /** 0 is the one of the lowest values, as in the file format. */
  readonly index: number;
  /** The cell shows the icon and not its number. */
  readonly hideValue: boolean;
}

export interface BlockRequest {
  readonly sheet: SheetId;
  readonly keys: ReadonlyArray<BlockKey>;
  /**
   * Optional, parallel to `keys`: versions the client already holds. The
   * engine may answer "unchanged" for those, and `fetchBlocks` omits them.
   */
  readonly knownVersions?: ReadonlyArray<number>;
  /** 0 = visible now, 1 = prefetch. */
  readonly priority: 0 | 1;
}

// ---------------------------------------------------------------------------
// Sheets, geometry, styles
// ---------------------------------------------------------------------------

export interface AxisOverride {
  readonly index: number;
  /** CSS px at 100% zoom. */
  readonly size?: number;
  readonly hidden?: boolean;
}

export interface AutoFilterInfo {
  readonly range: CellRange;
  /** Columns (absolute indices) that currently have a filter applied. */
  readonly filteredCols: ReadonlyArray<number>;
  /** Columns whose button the file hides. */
  readonly noButton?: ReadonlyArray<number>;
}

export interface SheetMeta {
  readonly id: SheetId;
  readonly name: string;
  readonly hidden: boolean;
  /** Tab color as `#rrggbb`. */
  readonly color?: string;
}

export interface SheetInfo {
  readonly sheet: SheetId;
  readonly rowCount: number;
  readonly colCount: number;
  /** CSS px at 100% zoom. */
  readonly defaultRowHeight: number;
  readonly defaultColWidth: number;
  /** Bounding box of non-empty cells; null for an empty sheet. */
  readonly usedRange: CellRange | null;
  readonly rowOverrides: ReadonlyArray<AxisOverride>;
  readonly colOverrides: ReadonlyArray<AxisOverride>;
  readonly merges: ReadonlyArray<CellRange>;
  readonly frozenRows: number;
  readonly frozenCols: number;
  readonly showGridLines: boolean;
  readonly autoFilter: AutoFilterInfo | null;
  /** Those of the tables of the workbook, from the header to the last row of data. */
  readonly tableFilters?: ReadonlyArray<AutoFilterInfo>;
  /** Tables with a header, with their totals. */
  readonly tables?: ReadonlyArray<CellRange>;
  /** Increases on every change to anything in this struct. */
  readonly version: number;
}

export type HAlign = "general" | "left" | "center" | "right" | "fill" | "justify" | "centerContinuous";
export type VAlign = "top" | "middle" | "bottom";
export type BorderStyle = "thin" | "medium" | "thick" | "dashed" | "dotted" | "double" | "hair";

export interface BorderSpec {
  readonly style: BorderStyle;
  /** `#rrggbb` */
  readonly color: string;
}

/**
 * Fully resolved visual style for rendering. Number-format colors (`[Red]`)
 * and conditional formatting are already applied by the engine, so the grid
 * never evaluates formats. Absent field = sheet default.
 */
export interface CellStyle {
  readonly fontFamily?: string;
  /** Points. */
  readonly fontSize?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean | "double";
  readonly strike?: boolean;
  /** `#rrggbb` */
  readonly color?: string;
  /** `#rrggbb` */
  readonly fill?: string;
  readonly hAlign?: HAlign;
  readonly vAlign?: VAlign;
  readonly wrap?: boolean;
  readonly shrinkToFit?: boolean;
  /** Indent level (~3 characters each). */
  readonly indent?: number;
  /** Degrees, -90..90, or 255 for vertical text. */
  readonly rotation?: number;
  readonly borderTop?: BorderSpec;
  readonly borderRight?: BorderSpec;
  readonly borderBottom?: BorderSpec;
  readonly borderLeft?: BorderSpec;
}

/** Editable format of a cell, as shown by the toolbar and the format dialog. */
export interface CellFormat {
  readonly style: CellStyle;
  /** Excel number format code, e.g. `General`, `#,##0.00 "€"`, `dd/mm/yyyy`. */
  readonly numFmt: string;
}

// ---------------------------------------------------------------------------
// Cell queries
// ---------------------------------------------------------------------------

export type CellValue =
  | { readonly type: "empty" }
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "bool"; readonly value: boolean }
  | { readonly type: "error"; readonly value: string };

/** Everything the formula bar / in-cell editor / toolbar needs about one cell. */
export interface CellDetails {
  readonly sheet: SheetId;
  readonly row: number;
  readonly col: number;
  /**
   * Canonical input, as stored: a formula in en-US syntax (`=SUM(A1:A3)`) or
   * the raw value (`1234.5`, `TRUE`, `hello`). The editor converts numbers and
   * dates to the user's locale for editing (`src/lib/locale.ts`).
   */
  readonly input: string;
  readonly value: CellValue;
  /** Locale-formatted display string (what the grid shows). */
  readonly display: string;
  readonly format: CellFormat;
  /** If the cell is inside a merge, the whole merged range. */
  readonly merge: CellRange | null;
  /** If the cell is part of a dynamic-array spill, the anchor cell. */
  readonly spillAnchor: CellAddress | null;
  readonly comment: string | null;
  readonly hyperlink: string | null;
}

export interface SelectionStats {
  /** Non-empty cells (Excel "Recuento"). */
  readonly count: number;
  readonly numericCount: number;
  readonly sum: number;
  readonly average: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

export interface TextSample {
  readonly text: string;
  readonly styleId: StyleId;
}

/** A font that makes a row taller. Its size is in points. */
export interface RowFont {
  readonly family: string;
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
}

/** What the height of a row depends on, when nobody has set it and it may need more than the usual one. */
export interface RowFit {
  readonly row: number;
  readonly fonts: ReadonlyArray<RowFont>;
  /** With the width of their column, in px. */
  readonly texts: ReadonlyArray<{ readonly text: string; readonly width: number; readonly font: RowFont }>;
}

/** Values of a range for charts, row-major. */
export interface RangeValues {
  readonly range: CellRange;
  readonly values: ReadonlyArray<ReadonlyArray<CellValue>>;
  /** Display strings (formatted), same shape as `values`. */
  readonly display: ReadonlyArray<ReadonlyArray<string>>;
}

export interface FindQuery {
  readonly text: string;
  readonly matchCase: boolean;
  readonly wholeCell: boolean;
  /** Search formulas (canonical input) or displayed values. */
  readonly lookIn: "formulas" | "values";
  /** null = every sheet. */
  readonly sheet: SheetId | null;
  /** Restrict to these ranges (e.g. current multi-cell selection). */
  readonly within?: ReadonlyArray<CellRange>;
  readonly byColumns?: boolean;
  /**
   * Every cell that may have the text once it is written as the formula bar shows it, each with what it holds and in
   * no order. Who asks decides. The limit does not count.
   */
  readonly candidates?: boolean;
  /** Maximum matches to return. */
  readonly limit: number;
}

export interface FindMatch {
  readonly sheet: SheetId;
  readonly row: number;
  readonly col: number;
  readonly display: string;
  /** Only with `candidates`. */
  readonly written?: {
    readonly input: string;
    readonly value: CellValue;
    readonly numFmt: string;
    /** A filter hides its row, so it is not replaced with the rest. */
    readonly filtered: boolean;
  };
}

export interface FilterValue {
  /** Display string of the distinct value ("" = blanks). */
  readonly value: string;
  readonly count: number;
  /** Currently visible under the active filter. */
  readonly selected: boolean;
}

// ---------------------------------------------------------------------------
// Data validation
// ---------------------------------------------------------------------------

/** `any` accepts everything: it is there for its prompt. */
export type RuleKind = "any" | "whole" | "decimal" | "list" | "date" | "time" | "textLength" | "custom";

export interface RuleEntry {
  /** What the list shows. */
  readonly shown: string;
  /** What to write in the cell, for `CellInput.input`. */
  readonly input: string;
  /** For `CellInput.numFmt`, when the entry is a date, a percentage… */
  readonly numFmt?: string;
}

/** The data validation of a cell. */
export interface CellRule {
  readonly kind: RuleKind;
  /** Those of a `list`, without the blank ones; empty for the other kinds. */
  readonly entries: ReadonlyArray<RuleEntry>;
  /** Whether the button that opens the list is shown. */
  readonly arrow: boolean;
  /** What is shown beside the cell when it is selected. The title may be empty. */
  readonly prompt: { readonly title: string; readonly text: string } | null;
}

/** A list of the sheet: the one around a cell, or some cells taken as one. */
export interface ListInfo {
  readonly range: CellRange;
  /** Rows at the top that look like headers: 0, 1 or 2. */
  readonly headerRows: number;
  /** Whether that leaves no doubt. */
  readonly sure: boolean;
  /** It is a table of the workbook, without its totals. */
  readonly table: boolean;
  /** For several cells, when there is more at their sides: the whole of what they are part of. */
  readonly wider: CellRange | null;
}

/** What Alt+= writes in some cells. */
export interface SumProposal {
  /** Only a proposal, to go on typing in the cell. It may have none. */
  readonly edit: boolean;
  readonly cells: ReadonlyArray<CellInput>;
  /** The numbers and their totals. */
  readonly selected: CellRange;
}

/** `stop` has to be corrected; with the other two, the user may keep what they typed. */
export type RuleLevel = "stop" | "warning" | "information";

/** An input that the data validation of its cell does not accept. */
export interface RuleBreach {
  readonly level: RuleLevel;
  /** Null when the rule has none of its own: the interface puts the usual one. */
  readonly title: string | null;
  readonly text: string | null;
}

// ---------------------------------------------------------------------------
// Region
// ---------------------------------------------------------------------------

/** How numbers and dates are written where a format leaves it to the system. */
export interface Region {
  readonly decimal: string;
  readonly thousands: string;
  readonly dateOrder: "dmy" | "mdy" | "ymd";
  readonly dateSeparator: string;
  /** The pattern of the short date of Windows (`d.M.yyyy`); without it, the usual one of the order. */
  readonly shortDate?: string;
  /** `en-US`: for the names of months and days. Spanish without it. */
  readonly language?: string;
  /** The one of errors and booleans: `#N/D` or `#N/A`. Spanish without it. */
  readonly functions?: "es" | "en";
  /** Of the built-in currency formats. The euro, after the number, when it is not said. */
  readonly currency?: { readonly symbol: string; readonly before: boolean };
}

/** The one of the engine until `setRegion` is called. */
export const DEFAULT_REGION: Region = { decimal: ",", thousands: ".", dateOrder: "dmy", dateSeparator: "/" };

/**
 * Built-in formats 14 and 22: the short date of the region, alone and with the hour. The file only
 * has their number, and each computer shows them its own way. They are what Excel gives to a date
 * that is typed and to `=TODAY()`.
 */
export const SHORT_DATE = "mm-dd-yy";
export const SHORT_DATE_TIME = "m/d/yy h:mm";

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

export type ChartId = number;
export type ChartType = "column" | "bar" | "line" | "pie" | "area" | "scatter" | "doughnut";

export interface ChartSeries {
  /** Formula-style reference, e.g. `Hoja1!$B$1` (may be null). */
  readonly nameRef: string | null;
  /** Literal name when there is no reference. */
  readonly name: string | null;
  /** e.g. `Hoja1!$A$2:$A$13`; null when categories are 1..n. */
  readonly categoriesRef: string | null;
  /** e.g. `Hoja1!$B$2:$B$13`. */
  readonly valuesRef: string;
  /** `#rrggbb`; null = palette. */
  readonly color: string | null;
  /**
   * Combo charts: plot type of this series when it differs from the chart
   * type (e.g. a `line` series in a `column` chart). Absent/null = chart type.
   */
  readonly chartType?: ChartType | null;
}

/** Cell-anchored position (like xlsx two-cell anchors). Offsets in CSS px at 100%. */
export interface ChartAnchor {
  readonly from: CellAddress & { readonly dx: number; readonly dy: number };
  readonly to: CellAddress & { readonly dx: number; readonly dy: number };
}

/** A picture of the file. It is shown where it is, and nothing else. */
export interface PictureSpec {
  /** Its part in the package, for `getPicture`. */
  readonly part: string;
  readonly anchor: ChartAnchor;
  /** CSS px at 100% zoom, for the ones that do not end in a cell. */
  readonly size: readonly [number, number] | null;
  /** What is cut from each side: left, top, right and bottom, from 0 to 1. */
  readonly crop: readonly [number, number, number, number];
  /** Degrees, clockwise. */
  readonly rotation: number;
  /** Sideways and upside down. */
  readonly flip: readonly [boolean, boolean];
  readonly description: string;
}

/** The two texts of a page, with the codes of the file: `&L`, `&P`, `&"Arial,Bold"`. */
export interface HeaderFooter {
  readonly header: string;
  readonly footer: string;
}

/** How the file says that a sheet is printed. */
export interface PageSetup {
  readonly landscape: boolean;
  /** The number of the paper in the file (9 is A4); null when it says nothing. */
  readonly paper: number | null;
  /** Width and height, for a paper without a number. */
  readonly paperMm: readonly [number, number] | null;
  /** Inches. */
  readonly margins: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number; readonly header: number; readonly footer: number };
  /** Per cent. */
  readonly scale: number;
  /** Instead of the scale: pages across and down. 0 is as many as needed. */
  readonly fit: readonly [number, number] | null;
  /** What is printed, each on its own pages. Empty is the whole sheet. */
  readonly areas: ReadonlyArray<CellRange>;
  /** First and last row that are repeated on every page. */
  readonly titleRows: readonly [number, number] | null;
  readonly titleCols: readonly [number, number] | null;
  /** The first row of each page that starts where the user said. */
  readonly rowBreaks: ReadonlyArray<number>;
  readonly colBreaks: ReadonlyArray<number>;
  readonly overThenDown: boolean;
  readonly centerHorizontally: boolean;
  readonly centerVertically: boolean;
  readonly gridLines: boolean;
  readonly headings: boolean;
  readonly blackAndWhite: boolean;
  readonly firstPage: number | null;
  readonly odd: HeaderFooter;
  /** Null when they are as the odd ones. */
  readonly even: HeaderFooter | null;
  readonly first: HeaderFooter | null;
  readonly headerScales: boolean;
  readonly headerAligns: boolean;
  /** The font of the Normal style, with its points. */
  readonly font: readonly [string, number] | null;
}

export interface ChartSpec {
  readonly id: ChartId;
  readonly sheet: SheetId;
  readonly type: ChartType;
  readonly title: string | null;
  readonly series: ReadonlyArray<ChartSeries>;
  readonly anchor: ChartAnchor;
  readonly legend: "none" | "right" | "bottom" | "top" | "left";
  /** Column/bar: clustered or stacked. */
  readonly grouping: "clustered" | "stacked" | "percentStacked" | "standard";
  readonly xAxisTitle: string | null;
  readonly yAxisTitle: string | null;
  /**
   * True if this chart came from a file and has not been edited: on save the
   * original DrawingML part is written back untouched (perfect fidelity).
   */
  readonly fromFile: boolean;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export type SourceFormat = "new" | "xlsx" | "xls" | "csv" | "ods";
export type SaveFormat = "xlsx" | "csv";

/** Features present in an opened file that Sheetlight cannot fully round-trip. */
export type FidelityFeature =
  | "charts"
  | "images"
  | "shapes"
  | "comments"
  | "dataValidation"
  | "autoFilter"
  | "conditionalFormatting"
  | "pivotTables"
  | "tables"
  | "macros"
  | "externalLinks"
  | "sparklines"
  | "slicers"
  | "chartSheets"
  | "other"
  /** Formulas with another result than the one Excel left in the file or, when `lost`, read as their last result. */
  | "formulas"
  /** Fonts, fills, borders and number formats (of an `.xls`). */
  | "formatting"
  | "sheets";

export interface FidelityWarning {
  readonly feature: FidelityFeature;
  readonly count: number;
  /**
   * What happens on save:
   * - `preserved`: written back unchanged (original package parts re-inserted);
   * - `editable`: Sheetlight understands and saves it;
   * - `lost`: will be dropped when saving as .xlsx.
   */
  readonly onSave: "preserved" | "editable" | "lost";
  /** Some of the cells, as `Sheet!A1`. */
  readonly cells?: ReadonlyArray<string>;
}

export interface CsvOptions {
  /** null = auto-detect. */
  readonly delimiter: "," | ";" | "\t" | "|" | null;
  /** null = auto-detect (UTF-8 with/without BOM, UTF-16, Windows-1252). */
  readonly encoding: "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" | "windows-1252" | null;
  /** Decimal separator used when parsing numbers; null = auto-detect. */
  readonly decimal: "." | "," | null;
}

export interface OpenOptions {
  readonly csv?: Partial<CsvOptions>;
}

export interface DocumentInfo {
  readonly doc: DocumentId;
  readonly sourceFormat: SourceFormat;
  /** Backend currently holding the data. `csv` is the fast typed-column store. */
  readonly backend: "workbook" | "csv";
  readonly path: string | null;
  readonly sheets: ReadonlyArray<SheetMeta>;
  readonly activeSheet: SheetId;
  readonly warnings: ReadonlyArray<FidelityWarning>;
  /** CSV only: options that were detected/used. */
  readonly csv: CsvOptions | null;
  /** True while a large CSV is still streaming in (see `loadProgress` events). */
  readonly loading: boolean;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface SaveOptions {
  readonly format: SaveFormat;
  /** CSV writes only this sheet (default: active sheet). */
  readonly sheet?: SheetId;
  readonly csv?: Partial<CsvOptions>;
  /** What the user has already said yes to. */
  readonly agreed?: ReadonlyArray<SaveQuestion>;
}

/**
 * Something to ask before a file is written: another program changed it, the format does not hold
 * what is in `SaveResult.lost`, or the document has only part of it (there is no yes to this one).
 */
export type SaveQuestion = "changed" | "losses" | "incomplete";

export interface SaveResult {
  readonly path: string;
  readonly format: SaveFormat;
  /** Features that were dropped by this save (empty when nothing was lost). */
  readonly lost: ReadonlyArray<FidelityFeature>;
  /** Nothing has been written: this has to be asked first. */
  readonly question: SaveQuestion | null;
  /** Whether the document is now that file. Otherwise it keeps its own, and its unsaved changes. */
  readonly attached: boolean;
}

// ---------------------------------------------------------------------------
// Operations (mutations). One `apply()` batch = one undo step.
// ---------------------------------------------------------------------------

export interface CellInput {
  readonly row: number;
  readonly col: number;
  /**
   * Canonical input: en-US formula (`=A1*2`) or value (`1234.5`, `TRUE`,
   * `texto`). The editor converts locale input ("1.234,5", "14/02/2025")
   * before building the op. A leading `'` forces text.
   */
  readonly input: string;
  /** Number format to apply together with the value (e.g. a typed date or %). */
  readonly numFmt?: string;
  /**
   * What the user wrote, for the cells with the format of texts: the zeros of `08001` are not in
   * its number.
   */
  readonly typed?: string;
}

/** Partial style change. `null` resets a field to the default. */
export interface StylePatch {
  readonly fontFamily?: string | null;
  readonly fontSize?: number | null;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean | "double";
  readonly strike?: boolean;
  readonly color?: string | null;
  readonly fill?: string | null;
  readonly hAlign?: HAlign | null;
  readonly vAlign?: VAlign | null;
  readonly wrap?: boolean;
  readonly shrinkToFit?: boolean;
  readonly indent?: number;
  readonly rotation?: number;
  readonly numFmt?: string;
}

export type BorderPreset =
  | "all"
  | "outer"
  | "inner"
  | "innerHorizontal"
  | "innerVertical"
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "thickOuter"
  | "doubleBottom"
  | "none";

export type ClearWhat = "contents" | "formats" | "all" | "comments" | "hyperlinks";

export interface SortKey {
  /** Absolute column index. */
  readonly col: number;
  readonly ascending: boolean;
}

export type PasteSource =
  /** From a previous `engine.copy()` in this app session (keeps formulas & formats). */
  | { readonly kind: "internal"; readonly clipId: number; readonly cut: boolean }
  /** From the system clipboard (other apps): tab-separated text. */
  | { readonly kind: "text"; readonly text: string }
  /** From the system clipboard: HTML table (Excel, Google Sheets, LibreOffice). */
  | { readonly kind: "html"; readonly html: string; readonly spreadsheet?: string };

export type PasteMode = "all" | "values" | "formats" | "formulas" | "transpose";

export interface FilterCriteria {
  /** Display strings to keep visible ("" = blanks). */
  readonly values: ReadonlyArray<string>;
}

export type EngineOp =
  // cells
  | { readonly type: "setCells"; readonly sheet: SheetId; readonly cells: ReadonlyArray<CellInput> }
  | { readonly type: "clear"; readonly sheet: SheetId; readonly ranges: ReadonlyArray<CellRange>; readonly what: ClearWhat }
  | { readonly type: "fill"; readonly sheet: SheetId; readonly source: CellRange; readonly target: CellRange; /** Ctrl+D and Ctrl+R: no series, and the selection stays. */ readonly copy?: boolean }
  | { readonly type: "paste"; readonly sheet: SheetId; readonly target: CellRange; readonly source: PasteSource; readonly mode: PasteMode }
  | { readonly type: "sort"; readonly sheet: SheetId; readonly range: CellRange; readonly keys: ReadonlyArray<SortKey>; readonly hasHeader: boolean }
  | { readonly type: "replace"; readonly query: FindQuery; readonly replacement: string; readonly all: boolean; readonly at?: { readonly sheet: SheetId; readonly row: number; readonly col: number } }
  | { readonly type: "setComment"; readonly sheet: SheetId; readonly row: number; readonly col: number; readonly text: string | null }
  | { readonly type: "setHyperlink"; readonly sheet: SheetId; readonly row: number; readonly col: number; readonly url: string | null }
  // formatting
  | { readonly type: "setStyle"; readonly sheet: SheetId; readonly ranges: ReadonlyArray<CellRange>; readonly patch: StylePatch }
  | { readonly type: "setBorders"; readonly sheet: SheetId; readonly ranges: ReadonlyArray<CellRange>; readonly preset: BorderPreset; readonly style: BorderStyle; readonly color: string }
  | { readonly type: "copyFormat"; readonly sheet: SheetId; readonly source: CellRange; readonly targets: ReadonlyArray<CellRange> }
  | { readonly type: "merge"; readonly sheet: SheetId; readonly range: CellRange; readonly mode: "merge" | "mergeCenter" | "mergeAcross" }
  | { readonly type: "unmerge"; readonly sheet: SheetId; readonly ranges: ReadonlyArray<CellRange> }
  // structure & geometry
  | { readonly type: "insertRows"; readonly sheet: SheetId; readonly index: number; readonly count: number }
  | { readonly type: "deleteRows"; readonly sheet: SheetId; readonly index: number; readonly count: number }
  | { readonly type: "insertCols"; readonly sheet: SheetId; readonly index: number; readonly count: number }
  | { readonly type: "deleteCols"; readonly sheet: SheetId; readonly index: number; readonly count: number }
  /** Shift cells (Excel "Insert/Delete cells… shift right/down"). */
  | { readonly type: "insertCells"; readonly sheet: SheetId; readonly range: CellRange; readonly shift: "right" | "down" }
  | { readonly type: "deleteCells"; readonly sheet: SheetId; readonly range: CellRange; readonly shift: "left" | "up" }
  /** `size` null = back to default size. */
  | { readonly type: "setRowHeights"; readonly sheet: SheetId; readonly rows: ReadonlyArray<number>; readonly size: number | null }
  /** Widens a column for what was typed just before. It is undone with it. */
  | { readonly type: "fitColumn"; readonly sheet: SheetId; readonly col: number; readonly size: number }
  | { readonly type: "setColWidths"; readonly sheet: SheetId; readonly cols: ReadonlyArray<number>; readonly size: number | null }
  | { readonly type: "setHidden"; readonly sheet: SheetId; readonly axis: "row" | "col"; readonly indices: ReadonlyArray<number>; readonly hidden: boolean }
  | { readonly type: "setFrozen"; readonly sheet: SheetId; readonly rows: number; readonly cols: number }
  | { readonly type: "setShowGridLines"; readonly sheet: SheetId; readonly show: boolean }
  // sheets
  | { readonly type: "addSheet"; readonly name?: string; readonly index?: number }
  | { readonly type: "deleteSheet"; readonly sheet: SheetId }
  | { readonly type: "renameSheet"; readonly sheet: SheetId; readonly name: string }
  | { readonly type: "moveSheet"; readonly sheet: SheetId; readonly index: number }
  | { readonly type: "duplicateSheet"; readonly sheet: SheetId }
  | { readonly type: "setSheetHidden"; readonly sheet: SheetId; readonly hidden: boolean }
  | { readonly type: "setSheetColor"; readonly sheet: SheetId; readonly color: string | null }
  | { readonly type: "setActiveSheet"; readonly sheet: SheetId }
  // filter
  | { readonly type: "setAutoFilter"; readonly sheet: SheetId; readonly range: CellRange | null }
  | { readonly type: "filterColumn"; readonly sheet: SheetId; readonly col: number; readonly criteria: FilterCriteria | null }
  /** The buttons of the table that the cell is in. */
  | { readonly type: "setTableFilter"; readonly sheet: SheetId; readonly row: number; readonly col: number; readonly on: boolean }
  /** `row` is that of the header of the table. */
  | { readonly type: "filterTable"; readonly sheet: SheetId; readonly row: number; readonly col: number; readonly criteria: FilterCriteria | null }
  // charts
  | { readonly type: "addChart"; readonly chart: Omit<ChartSpec, "id" | "fromFile"> }
  | { readonly type: "updateChart"; readonly chart: Omit<ChartSpec, "fromFile"> }
  | { readonly type: "deleteChart"; readonly sheet: SheetId; readonly id: ChartId }
  // conditional formats, by their place in the list
  /** The new one goes first. */
  | { readonly type: "addFormatRule"; readonly sheet: SheetId; readonly rule: FormatRule }
  | { readonly type: "changeFormatRule"; readonly sheet: SheetId; readonly index: number; readonly rule: FormatRule }
  | { readonly type: "deleteFormatRules"; readonly sheet: SheetId; readonly indices: ReadonlyArray<number> }
  | { readonly type: "moveFormatRule"; readonly sheet: SheetId; readonly index: number; readonly to: number };

export type EngineOpType = EngineOp["type"];

// ---------------------------------------------------------------- conditional formats

export type LimitKind = "min" | "max" | "autoMin" | "autoMax" | "num" | "percent" | "percentile" | "formula";

/** A limit of a color scale, of a data bar or of a set of icons. */
export interface FormatLimit {
  readonly kind: LimitKind;
  /** As in a rule about values, or a formula. Empty for the lowest and the highest. */
  readonly value: string;
  /** With icons: only what is above it reaches it, not the same value. */
  readonly above: boolean;
}

export interface FormatStop {
  readonly limit: FormatLimit;
  readonly color: string;
}

export type CellOperator =
  | "greaterThan" | "lessThan" | "greaterThanOrEqual" | "lessThanOrEqual" | "equal" | "notEqual" | "between" | "notBetween";
export type TextOperator = "contains" | "notContains" | "beginsWith" | "endsWith";
export type DatePeriod =
  | "yesterday" | "today" | "tomorrow" | "last7Days" | "lastWeek" | "thisWeek" | "nextWeek" | "lastMonth" | "thisMonth" | "nextMonth";

/**
 * What a conditional format looks at. The values are canonical inputs, as those of the cells, with
 * their days as `2026-06-15`, `2026-06-15 08:30:00` or `08:30:00`; the formulas are in English after
 * an equals sign, said from the first cell of the rule.
 */
export type FormatKind =
  | { readonly type: "cell"; readonly operator: CellOperator; readonly values: ReadonlyArray<string> }
  | { readonly type: "text"; readonly operator: TextOperator; readonly value: string }
  | { readonly type: "date"; readonly period: DatePeriod }
  | { readonly type: "repeated"; readonly unique: boolean }
  | { readonly type: "blank"; readonly not: boolean }
  | { readonly type: "error"; readonly not: boolean }
  | { readonly type: "top"; readonly bottom: boolean; readonly percent: boolean; readonly rank: number }
  | { readonly type: "average"; readonly below: boolean; readonly equal: boolean; readonly deviations: number }
  | { readonly type: "formula"; readonly formula: string }
  | { readonly type: "scale"; readonly stops: ReadonlyArray<FormatStop> }
  | { readonly type: "bar"; readonly min: FormatLimit; readonly max: FormatLimit; readonly color: string; readonly gradient: boolean; readonly border: boolean; readonly hideValue: boolean }
  /** The limits are those of every icon but the first one. */
  | { readonly type: "icons"; readonly set: IconSetName; readonly limits: ReadonlyArray<FormatLimit>; readonly reverse: boolean; readonly hideValue: boolean }
  /** Something that Sheetlight does not have, by its name in the file. */
  | { readonly type: "other"; readonly name: string };

/** What a conditional format changes in a cell. What is absent stays as it was. */
export interface FormatLook {
  readonly fill?: string;
  readonly color?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly border?: BorderSpec;
}

export interface FormatRule {
  readonly ranges: ReadonlyArray<CellRange>;
  readonly kind: FormatKind;
  /** The rules under it are not looked at when this one is true. */
  readonly stop: boolean;
  readonly look: FormatLook;
}

/** One of the list of a sheet, where its place is its name. */
export interface FormatRuleItem extends FormatRule {
  /** Without it, it can only be moved and deleted. */
  readonly editable: boolean;
}

/** Selection the UI should show after an operation, undo or redo (Excel restores it). */
export interface SelectionHint {
  readonly sheet: SheetId;
  readonly ranges: ReadonlyArray<CellRange>;
  readonly active: CellAddress;
}

export interface ApplyResult {
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly selection: SelectionHint | null;
  /** Ids created by the batch (`addSheet`, `duplicateSheet`, `addChart`), in op order. */
  readonly created: ReadonlyArray<number>;
  /** Number of cells changed by `replace`, `fill`, `paste`… (for status messages). */
  readonly affected: number;
  /** Functions of what was typed that may not give the result of Excel. */
  readonly doubtful?: ReadonlyArray<string>;
  /** Copied formulas that a paste of everything, or of formulas, left as their result. */
  readonly asValues?: number;
  /** What the copy of a sheet does not have. */
  readonly lost?: ReadonlyArray<FidelityFeature>;
  /** Engine time spent, for diagnostics. */
  readonly elapsedMs: number;
}

export interface ClipboardData {
  /** Pass back in `PasteSource.internal`. */
  readonly clipId: number;
  /** Tab-separated display values for the system clipboard. */
  readonly text: string;
  /** HTML table with inline styles for the system clipboard. */
  readonly html: string;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type EngineEvent =
  /** Cell contents changed (edit, recalc, CSV streaming). The grid refetches affected blocks. */
  | { readonly type: "cells"; readonly doc: DocumentId; readonly sheet: SheetId; readonly ranges: ReadonlyArray<CellRange> }
  /** Everything in a sheet may have changed (full recalc, sort, paste…): refetch visible blocks. */
  | { readonly type: "sheetData"; readonly doc: DocumentId; readonly sheet: SheetId }
  /** `SheetInfo` changed (sizes, merges, frozen panes, filter…): call `getSheetInfo` again. */
  | { readonly type: "sheetInfo"; readonly doc: DocumentId; readonly sheet: SheetId; readonly version: number }
  /** Rows/cols inserted or deleted; lets the grid shift its cache before refetching. */
  | { readonly type: "structure"; readonly doc: DocumentId; readonly sheet: SheetId; readonly axis: "row" | "col"; readonly op: "insert" | "delete"; readonly index: number; readonly count: number }
  /** Style table entries changed meaning (rare: theme change). */
  | { readonly type: "styles"; readonly doc: DocumentId }
  /** Sheet list, names, order, colors or active sheet changed. */
  | { readonly type: "sheets"; readonly doc: DocumentId; readonly sheets: ReadonlyArray<SheetMeta>; readonly activeSheet: SheetId }
  | { readonly type: "charts"; readonly doc: DocumentId; readonly sheet: SheetId }
  | { readonly type: "docState"; readonly doc: DocumentId; readonly dirty: boolean; readonly canUndo: boolean; readonly canRedo: boolean }
  /** Large CSV streaming progress. `rowsLoaded` grows until `done`. */
  | { readonly type: "loadProgress"; readonly doc: DocumentId; readonly rowsLoaded: number; readonly bytesRead: number; readonly bytesTotal: number; readonly done: boolean; readonly error: string | null }
  /** The CSV fast store was converted into a full workbook (first formula/format edit). */
  | { readonly type: "backendChanged"; readonly doc: DocumentId; readonly backend: "workbook" | "csv" };

export type EngineEventListener = (event: EngineEvent) => void;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type EngineErrorCode =
  | "notFound"
  | "io"
  | "parse"
  | "unsupported"
  | "invalidOp"
  | "invalidFormula"
  | "sheetName"
  | "protected"
  | "tooLarge"
  | "internal";

export class EngineError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message: string) {
    super(message);
    this.name = "EngineError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

export interface FunctionName {
  /** Upper-case en-US name, e.g. `SUMIFS`. */
  readonly name: string;
}

/** Changes that were not saved when the app ended. */
export interface Recovery {
  readonly key: string;
  /** `null` for a workbook that was never saved. */
  readonly path: string | null;
  /** Milliseconds since 1970. */
  readonly savedAt: number;
}

export interface WorkbookEngine {
  // documents
  newDocument(): Promise<DocumentInfo>;
  openDocument(path: string, options?: OpenOptions): Promise<DocumentInfo>;
  /** Browser/dev only (no filesystem): open from bytes. */
  openBytes(fileName: string, bytes: Uint8Array, options?: OpenOptions): Promise<DocumentInfo>;
  getDocumentInfo(doc: DocumentId): Promise<DocumentInfo>;
  saveDocument(doc: DocumentId, path: string, options: SaveOptions): Promise<SaveResult>;
  closeDocument(doc: DocumentId): Promise<void>;
  /** The newest first. */
  recoveries(): Promise<Recovery[]>;
  /** The document is open and unsaved. Without a path when it cannot take the place of its file. */
  openRecovery(key: string): Promise<DocumentInfo>;
  discardRecovery(key: string): Promise<void>;

  // grid data
  getSheetInfo(doc: DocumentId, sheet: SheetId): Promise<SheetInfo>;
  fetchBlocks(doc: DocumentId, req: BlockRequest): Promise<CellBlock[]>;
  /** Style definitions for render style ids. */
  getStyles(doc: DocumentId, ids: ReadonlyArray<StyleId>): Promise<ReadonlyArray<readonly [StyleId, CellStyle]>>;
  /** Excel Ctrl+Arrow target ("jump to data edge"). */
  findDataEdge(doc: DocumentId, sheet: SheetId, from: CellAddress, dir: Direction): Promise<CellAddress>;
  /** Longest display strings of a column, for autofit. */
  getColumnTextSamples(doc: DocumentId, sheet: SheetId, col: number, limit: number): Promise<TextSample[]>;

  // cell queries
  getCell(doc: DocumentId, sheet: SheetId, cell: CellAddress): Promise<CellDetails>;
  getRangeValues(doc: DocumentId, sheet: SheetId, range: CellRange): Promise<RangeValues>;
  getSelectionStats(doc: DocumentId, sheet: SheetId, ranges: ReadonlyArray<CellRange>): Promise<SelectionStats>;
  find(doc: DocumentId, query: FindQuery): Promise<FindMatch[]>;
  /** `row` is that of the header of the filter. */
  getFilterValues(doc: DocumentId, sheet: SheetId, row: number, col: number, limit: number): Promise<FilterValue[]>;
  /** The data validation of a cell; null without one. */
  cellRule(doc: DocumentId, sheet: SheetId, cell: CellAddress): Promise<CellRule | null>;
  /**
   * What is wrong with an input for the data validation of its cell, or null when it is accepted.
   * `input` is the one of `setCells`. As in Excel, only what is typed is to be checked, and not what
   * is pasted or filled.
   */
  checkRule(doc: DocumentId, sheet: SheetId, cell: CellAddress, input: string): Promise<RuleBreach | null>;
  /**
   * The list that goes together around a cell, or what several cells are as a list. It is the only
   * rule for that: the used range of the sheet has other lists too.
   */
  listAt(doc: DocumentId, sheet: SheetId, range: CellRange): Promise<ListInfo | null>;
  sumsAt(doc: DocumentId, sheet: SheetId, range: CellRange): Promise<SumProposal>;
  /** The conditional formats of a sheet, the first one first. */
  formatRules(doc: DocumentId, sheet: SheetId): Promise<FormatRuleItem[]>;
  /**
   * Shows a sheet as an edit of its conditional formats would leave it, without changing the
   * document. Null shows it as it is. It fails when the edit is not valid, and then shows nothing.
   */
  previewFormats(doc: DocumentId, sheet: SheetId, op: EngineOp | null): Promise<void>;
  getCharts(doc: DocumentId, sheet: SheetId): Promise<ChartSpec[]>;
  /** From the one at the back to the one in front. */
  getPictures(doc: DocumentId, sheet: SheetId): Promise<PictureSpec[]>;
  getPicture(doc: DocumentId, part: string): Promise<ArrayBuffer>;
  getPageSetup(doc: DocumentId, sheet: SheetId): Promise<PageSetup>;
  /** Of the rows from `r0` to `r1`, only those that may need more than the usual height. */
  getRowFits(doc: DocumentId, sheet: SheetId, r0: number, r1: number): Promise<RowFit[]>;

  // mutations
  apply(doc: DocumentId, ops: ReadonlyArray<EngineOp>): Promise<ApplyResult>;
  undo(doc: DocumentId): Promise<ApplyResult>;
  redo(doc: DocumentId): Promise<ApplyResult>;
  /** Copies a range into the engine clipboard and returns text/HTML for the system clipboard. */
  copy(doc: DocumentId, sheet: SheetId, range: CellRange): Promise<ClipboardData>;
  /** What Excel put in the clipboard with its values as they are, which the web view does not give. */
  clipboardSpreadsheet?(): Promise<string | null>;

  // settings
  /** For every document, open or not yet. Those that are open send `sheetData` events. */
  setRegion(region: Region): Promise<void>;

  // formulas
  listFunctions(): Promise<FunctionName[]>;

  subscribe(listener: EngineEventListener): () => void;
}
