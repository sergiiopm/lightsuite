//! Serde mirror of the TypeScript contract in `src/engine/contract.ts`.
//! Field names are camelCase on the wire. Keep both files in sync: a change
//! here without the matching change there (or vice versa) is a bug.
//! Rows/cols are 0-based everywhere in this module.

use serde::{Deserialize, Serialize};

pub type DocumentId = u32;
pub type SheetId = u32;
pub type StyleId = u32;
pub type ChartId = u32;

pub const MAX_ROWS: u32 = 1_048_576;
pub const MAX_COLS: u32 = 16_384;

pub const BLOCK_ROWS: u32 = 64;
pub const BLOCK_COLS: u32 = 16;
pub const BLOCK_SIZE: usize = (BLOCK_ROWS * BLOCK_COLS) as usize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CellAddress {
    pub row: u32,
    pub col: u32,
}

/// Inclusive, normalized range (r0 <= r1, c0 <= c1).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CellRange {
    pub r0: u32,
    pub c0: u32,
    pub r1: u32,
    pub c1: u32,
}

impl CellRange {
    pub fn contains(&self, row: u32, col: u32) -> bool {
        row >= self.r0 && row <= self.r1 && col >= self.c0 && col <= self.c1
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Up,
    Down,
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum CellKind {
    Empty = 0,
    Text = 1,
    Number = 2,
    Bool = 3,
    Error = 4,
    Pending = 5,
}

#[allow(dead_code)] // contract constants; not every flag is produced yet
pub mod cell_flag {
    pub const FORMULA: u8 = 1 << 0;
    pub const COMMENT: u8 = 1 << 1;
    pub const VALIDATION: u8 = 1 << 2;
    pub const SPILL: u8 = 1 << 3;
    pub const HYPERLINK: u8 = 1 << 4;
    pub const GENERAL: u8 = 1 << 5;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlockKey {
    pub br: u32,
    pub bc: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockRequest {
    pub sheet: SheetId,
    pub keys: Vec<BlockKey>,
    #[serde(default)]
    pub known_versions: Option<Vec<u32>>,
    pub priority: u8,
}

// ---------------------------------------------------------------------------
// Sheets, geometry, styles
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AxisOverride {
    pub index: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoFilterInfo {
    pub range: CellRange,
    /// Those with a criterion, also of a kind that the program does not have.
    pub filtered_cols: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub no_button: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SheetMeta {
    pub id: SheetId,
    pub name: String,
    pub hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetInfo {
    pub sheet: SheetId,
    pub row_count: u32,
    pub col_count: u32,
    pub default_row_height: f64,
    pub default_col_width: f64,
    pub used_range: Option<CellRange>,
    pub row_overrides: Vec<AxisOverride>,
    pub col_overrides: Vec<AxisOverride>,
    pub merges: Vec<CellRange>,
    pub frozen_rows: u32,
    pub frozen_cols: u32,
    pub show_grid_lines: bool,
    pub auto_filter: Option<AutoFilterInfo>,
    pub table_filters: Vec<AutoFilterInfo>,
    /// Tables with a header, with their totals.
    pub tables: Vec<CellRange>,
    pub version: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HAlign {
    General,
    Left,
    Center,
    Right,
    Fill,
    Justify,
    CenterContinuous,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VAlign {
    Top,
    Middle,
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BorderStyle {
    Thin,
    Medium,
    Thick,
    Dashed,
    Dotted,
    Double,
    Hair,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BorderSpec {
    pub style: BorderStyle,
    pub color: String,
}

/// `true`/`false` or `"double"` on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Underline {
    Single(bool),
    Double(DoubleTag),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DoubleTag {
    Double,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellStyle {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<Underline>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub h_align: Option<HAlign>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub v_align: Option<VAlign>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wrap: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shrink_to_fit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub indent: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_top: Option<BorderSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_right: Option<BorderSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_bottom: Option<BorderSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_left: Option<BorderSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellFormat {
    pub style: CellStyle,
    pub num_fmt: String,
}

// ---------------------------------------------------------------------------
// Cell queries
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum CellValue {
    Empty,
    Number { value: f64 },
    Text { value: String },
    Bool { value: bool },
    Error { value: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellDetails {
    pub sheet: SheetId,
    pub row: u32,
    pub col: u32,
    pub input: String,
    pub value: CellValue,
    pub display: String,
    pub format: CellFormat,
    pub merge: Option<CellRange>,
    pub spill_anchor: Option<CellAddress>,
    pub comment: Option<String>,
    pub hyperlink: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionStats {
    pub count: u64,
    pub numeric_count: u64,
    pub sum: f64,
    pub average: Option<f64>,
    pub min: Option<f64>,
    pub max: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextSample {
    pub text: String,
    pub style_id: StyleId,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RangeValues {
    pub range: CellRange,
    pub values: Vec<Vec<CellValue>>,
    pub display: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LookIn {
    Formulas,
    Values,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindQuery {
    pub text: String,
    pub match_case: bool,
    pub whole_cell: bool,
    pub look_in: LookIn,
    pub sheet: Option<SheetId>,
    #[serde(default)]
    pub within: Option<Vec<CellRange>>,
    #[serde(default)]
    pub by_columns: Option<bool>,
    /// Every cell that may have the text once it is written as the formula bar shows it, in the language and
    /// with the marks of the user, which only the interface knows. The limit does not count here.
    #[serde(default)]
    pub candidates: bool,
    pub limit: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindMatch {
    pub sheet: SheetId,
    pub row: u32,
    pub col: u32,
    pub display: String,
    /// Only with `candidates`: what is in the cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written: Option<Written>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    pub input: String,
    pub value: CellValue,
    pub num_fmt: String,
    /// A filter hides its row, so it is not replaced with the rest.
    pub filtered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilterValue {
    pub value: String,
    pub count: u64,
    pub selected: bool,
}

// ---------------------------------------------------------------------------
// Data bars and icons
// ---------------------------------------------------------------------------

/// What a conditional format draws in a cell besides its style.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CellMark {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar: Option<CellBar>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<CellIcon>,
}

/// A data bar. The places go from 0 (left edge of the cell) to 1 (right edge).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellBar {
    pub from: f64,
    pub to: f64,
    pub color: String,
    pub gradient: bool,
    pub border: Option<String>,
    pub leftwards: bool,
    pub axis: Option<f64>,
    pub axis_color: String,
    pub hide_value: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellIcon {
    /// `3Arrows`, `5Quarters`… as in the file.
    pub set: String,
    /// 0 is the one of the lowest values.
    pub index: u32,
    pub hide_value: bool,
}

// ---------------------------------------------------------------------------
// Data validation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RuleKind {
    #[default]
    Any,
    Whole,
    Decimal,
    List,
    Date,
    Time,
    TextLength,
    Custom,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleEntry {
    pub shown: String,
    /// What to write in the cell.
    pub input: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub num_fmt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RulePrompt {
    pub title: String,
    pub text: String,
}

/// A limit of a color scale, of a data bar or of a set of icons.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatLimit {
    /// `min`, `max`, `autoMin`, `autoMax`, `num`, `percent`, `percentile` or `formula`.
    pub kind: String,
    #[serde(default)]
    pub value: String,
    /// With icons: only what is above it reaches it, not the same value.
    #[serde(default)]
    pub above: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatStop {
    pub limit: FormatLimit,
    pub color: String,
}

/// What a conditional format looks at. The values are those of the contract (`FormatKind`), with the
/// formulas in English after an equals sign, said from the first of its cells.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FormatKind {
    /// The operators are those of the file: `greaterThan`, `between`…
    Cell { operator: String, values: Vec<String> },
    /// `contains`, `notContains`, `beginsWith` or `endsWith`.
    Text { operator: String, value: String },
    /// `yesterday`, `last7Days`, `thisMonth`…
    Date { period: String },
    Repeated { unique: bool },
    Blank { not: bool },
    Error { not: bool },
    Top { bottom: bool, percent: bool, rank: u32 },
    Average { below: bool, #[serde(default)] equal: bool, #[serde(default)] deviations: u32 },
    Formula { formula: String },
    Scale { stops: Vec<FormatStop> },
    Bar { min: FormatLimit, max: FormatLimit, color: String, gradient: bool, border: bool, hide_value: bool },
    /// The limits are those of every icon but the first one.
    Icons { set: String, limits: Vec<FormatLimit>, reverse: bool, hide_value: bool },
    /// Something that Sheetlight does not have, by the name of the file.
    Other { name: String },
}

/// What a conditional format changes in a cell.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FormatLook {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<bool>,
    /// Around the cell.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border: Option<BorderSpec>,
}

/// A conditional format.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatRule {
    pub ranges: Vec<CellRange>,
    pub kind: FormatKind,
    #[serde(default)]
    pub stop: bool,
    #[serde(default)]
    pub look: FormatLook,
}

/// One of the list, where its place is its name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatRuleItem {
    #[serde(flatten)]
    pub rule: FormatRule,
    /// Without it, it can only be moved and deleted.
    pub editable: bool,
}

/// The data validation of a cell.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CellRule {
    pub kind: RuleKind,
    pub entries: Vec<RuleEntry>,
    pub arrow: bool,
    pub prompt: Option<RulePrompt>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RuleLevel {
    #[default]
    Stop,
    Warning,
    Information,
}

/// A list of the sheet: the one around a cell, or some cells taken as one.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListInfo {
    pub range: CellRange,
    /// Rows at the top that look like headers: 0, 1 or 2.
    pub header_rows: u32,
    /// The header leaves no doubt.
    pub sure: bool,
    /// It is a table of the workbook, without its totals.
    pub table: bool,
    /// For several cells, when there is more at their sides: the whole of what they are part of.
    pub wider: Option<CellRange>,
}

/// What Alt+= writes in some cells.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SumProposal {
    /// Only a proposal, to go on typing in the cell. It may have none.
    pub edit: bool,
    pub cells: Vec<CellInput>,
    /// The numbers and their totals.
    pub selected: CellRange,
}

/// An input that the data validation of its cell does not accept.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuleBreach {
    pub level: RuleLevel,
    pub title: Option<String>,
    pub text: Option<String>,
}

// ---------------------------------------------------------------------------
// Region
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DateOrder {
    #[default]
    Dmy,
    Mdy,
    Ymd,
}

/// How numbers and dates are written where a format leaves it to the system.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Region {
    pub decimal: String,
    pub thousands: String,
    pub date_order: DateOrder,
    pub date_separator: String,
    /// The pattern of the short date of Windows, such as `d.M.yyyy`. Without it, the usual one of the order.
    #[serde(default)]
    pub short_date: Option<String>,
    /// `en-US`: for the names of months and days. Spanish without it.
    #[serde(default)]
    pub language: Option<String>,
    /// `en` shows `TRUE` and `#N/A`; anything else, `VERDADERO` and `#N/D`.
    #[serde(default)]
    pub functions: Option<String>,
    /// The one of the built-in formats of currency. The euro, after the number, when it is not said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub currency: Option<Currency>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Currency {
    pub symbol: String,
    pub before: bool,
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChartType {
    Column,
    Bar,
    Line,
    Pie,
    Area,
    Scatter,
    Doughnut,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartSeries {
    pub name_ref: Option<String>,
    pub name: Option<String>,
    pub categories_ref: Option<String>,
    pub values_ref: String,
    pub color: Option<String>,
    /// Combo charts: plot type of this series when it differs from the chart
    /// type (e.g. a `Line` series in a `Column` chart). `None` = chart type.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chart_type: Option<ChartType>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct AnchorPoint {
    pub row: u32,
    pub col: u32,
    pub dx: f64,
    pub dy: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ChartAnchor {
    pub from: AnchorPoint,
    pub to: AnchorPoint,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LegendPosition {
    None,
    Right,
    Bottom,
    Top,
    Left,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChartGrouping {
    Clustered,
    Stacked,
    PercentStacked,
    Standard,
}

/// Chart without id (as sent by `addChart`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartDraft {
    pub sheet: SheetId,
    #[serde(rename = "type")]
    pub chart_type: ChartType,
    pub title: Option<String>,
    pub series: Vec<ChartSeries>,
    pub anchor: ChartAnchor,
    pub legend: LegendPosition,
    pub grouping: ChartGrouping,
    pub x_axis_title: Option<String>,
    pub y_axis_title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartSpec {
    pub id: ChartId,
    #[serde(flatten)]
    pub draft: ChartDraft,
    pub from_file: bool,
}

/// In inches, as in the file.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct PageMargins {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
    pub header: f64,
    pub footer: f64,
}

impl Default for PageMargins {
    fn default() -> Self {
        PageMargins { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 }
    }
}

/// With the codes of the file: `&L`, `&P`, `&"Arial,Bold"`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct HeaderFooter {
    pub header: String,
    pub footer: String,
}

/// A font that makes a row taller.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowFont {
    pub family: String,
    /// Points.
    pub size: f64,
    pub bold: bool,
    pub italic: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedText {
    pub text: String,
    /// Of its column, in px.
    pub width: f64,
    pub font: RowFont,
}

/// What the height of a row depends on, when nobody has set it and it may need more than the usual one.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowFit {
    pub row: u32,
    pub fonts: Vec<RowFont>,
    pub texts: Vec<WrappedText>,
}

/// How the file says that a sheet is printed. Rows and columns count from 0.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSetup {
    pub landscape: bool,
    /// The number of the paper in the file (9 is A4); `None` when it says nothing.
    pub paper: Option<u32>,
    /// Width and height, for a paper without a number.
    pub paper_mm: Option<(f64, f64)>,
    pub margins: PageMargins,
    /// Per cent.
    pub scale: u32,
    /// Instead of the scale: pages across and down. 0 is as many as needed.
    pub fit: Option<(u32, u32)>,
    /// What is printed, each on its own pages. Empty is the whole sheet.
    pub areas: Vec<CellRange>,
    /// First and last row that are repeated on every page.
    pub title_rows: Option<(u32, u32)>,
    pub title_cols: Option<(u32, u32)>,
    /// The first row of each page that starts where the user said.
    pub row_breaks: Vec<u32>,
    pub col_breaks: Vec<u32>,
    pub over_then_down: bool,
    pub center_horizontally: bool,
    pub center_vertically: bool,
    pub grid_lines: bool,
    pub headings: bool,
    pub black_and_white: bool,
    pub first_page: Option<i32>,
    pub odd: HeaderFooter,
    /// `None` when they are as the odd ones.
    pub even: Option<HeaderFooter>,
    pub first: Option<HeaderFooter>,
    /// Headers change their size with the scale.
    pub header_scales: bool,
    /// Headers go from margin to margin, and not from fixed places of the paper.
    pub header_aligns: bool,
    /// The font of the Normal style, with its points: the headers and the width of the columns are its own.
    pub font: Option<(String, f64)>,
}

impl Default for PageSetup {
    fn default() -> Self {
        PageSetup {
            landscape: false,
            paper: None,
            paper_mm: None,
            margins: PageMargins::default(),
            scale: 100,
            fit: None,
            areas: Vec::new(),
            title_rows: None,
            title_cols: None,
            row_breaks: Vec::new(),
            col_breaks: Vec::new(),
            over_then_down: false,
            center_horizontally: false,
            center_vertically: false,
            grid_lines: false,
            headings: false,
            black_and_white: false,
            first_page: None,
            odd: HeaderFooter::default(),
            even: None,
            first: None,
            header_scales: true,
            header_aligns: true,
            font: None,
        }
    }
}

/// A picture of the file. It is shown where it is, and nothing else.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PictureSpec {
    /// Its part in the package.
    pub part: String,
    pub anchor: ChartAnchor,
    /// CSS px, for the ones that do not end in a cell.
    pub size: Option<(f64, f64)>,
    /// What is cut from each side: left, top, right and bottom, from 0 to 1.
    pub crop: [f64; 4],
    /// Degrees, clockwise.
    pub rotation: f64,
    pub flip: (bool, bool),
    /// The alternative text.
    pub description: String,
    /// What it does when its cells move.
    #[serde(skip)]
    pub follows: Follows,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Follows {
    /// Moves and changes its size with them.
    Both,
    Moves,
    Nothing,
}

/// Chart with id but without `fromFile` (as sent by `updateChart`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChartUpdate {
    pub id: ChartId,
    #[serde(flatten)]
    pub draft: ChartDraft,
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceFormat {
    New,
    Xlsx,
    Xls,
    Csv,
    Ods,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SaveFormat {
    Xlsx,
    Csv,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackendKind {
    Workbook,
    Csv,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FidelityFeature {
    Charts,
    Images,
    Shapes,
    Comments,
    DataValidation,
    AutoFilter,
    ConditionalFormatting,
    PivotTables,
    Tables,
    Macros,
    ExternalLinks,
    Sparklines,
    Slicers,
    /// Sheets that are only a chart.
    ChartSheets,
    Other,
    /// Formulas with another result than in Excel or, when `Lost`, read as their last result.
    Formulas,
    /// Fonts, fills, borders and number formats (of an `.xls`).
    Formatting,
    /// Sheets that a CSV does not hold.
    Sheets,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OnSave {
    Preserved,
    Editable,
    Lost,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FidelityWarning {
    pub feature: FidelityFeature,
    pub count: u32,
    pub on_save: OnSave,
    /// Some of the cells, as `Sheet!A1`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cells: Vec<String>,
}

/// `null` fields = auto-detect. On the wire `delimiter` is one of `,` `;` `\t` `|`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CsvOptions {
    #[serde(default)]
    pub delimiter: Option<String>,
    /// `utf-8` | `utf-8-bom` | `utf-16le` | `utf-16be` | `windows-1252`
    #[serde(default)]
    pub encoding: Option<String>,
    /// `.` | `,`
    #[serde(default)]
    pub decimal: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct OpenOptions {
    #[serde(default)]
    pub csv: Option<CsvOptions>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    pub doc: DocumentId,
    pub source_format: SourceFormat,
    pub backend: BackendKind,
    pub path: Option<String>,
    pub sheets: Vec<SheetMeta>,
    pub active_sheet: SheetId,
    pub warnings: Vec<FidelityWarning>,
    pub csv: Option<CsvOptions>,
    pub loading: bool,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveOptions {
    pub format: SaveFormat,
    #[serde(default)]
    pub sheet: Option<SheetId>,
    #[serde(default)]
    pub csv: Option<CsvOptions>,
    /// What the user has already said yes to.
    #[serde(default)]
    pub agreed: Vec<SaveQuestion>,
}

/// Something to ask before a file is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SaveQuestion {
    /// Another program has changed the file since it was opened or saved.
    Changed,
    /// The format does not hold what is in `SaveResult::lost`.
    Losses,
    /// The document has only part of the file. There is no yes to this one: it is saved apart.
    Incomplete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveResult {
    pub path: String,
    pub format: SaveFormat,
    pub lost: Vec<FidelityFeature>,
    /// Nothing has been written: this has to be asked first.
    pub question: Option<SaveQuestion>,
    /// Whether the document is now that file. When something was left out it is not: it keeps the
    /// file it had and its unsaved changes.
    pub attached: bool,
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellInput {
    pub row: u32,
    pub col: u32,
    pub input: String,
    #[serde(default)]
    pub num_fmt: Option<String>,
    /// What the user wrote, for the cells with the format of texts: the zeros of `08001` are not in
    /// its number.
    #[serde(default)]
    pub typed: Option<String>,
}

/// Partial style change. For `Option<Option<T>>` fields: absent = keep,
/// `null` = reset to default, value = set.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StylePatch {
    #[serde(default, with = "nullable")]
    pub font_family: Option<Option<String>>,
    #[serde(default, with = "nullable")]
    pub font_size: Option<Option<f64>>,
    #[serde(default)]
    pub bold: Option<bool>,
    #[serde(default)]
    pub italic: Option<bool>,
    #[serde(default)]
    pub underline: Option<Underline>,
    #[serde(default)]
    pub strike: Option<bool>,
    #[serde(default, with = "nullable")]
    pub color: Option<Option<String>>,
    #[serde(default, with = "nullable")]
    pub fill: Option<Option<String>>,
    #[serde(default, with = "nullable")]
    pub h_align: Option<Option<HAlign>>,
    #[serde(default, with = "nullable")]
    pub v_align: Option<Option<VAlign>>,
    #[serde(default)]
    pub wrap: Option<bool>,
    #[serde(default)]
    pub shrink_to_fit: Option<bool>,
    #[serde(default)]
    pub indent: Option<u32>,
    #[serde(default)]
    pub rotation: Option<i32>,
    #[serde(default)]
    pub num_fmt: Option<String>,
}

/// Distinguishes a missing field from an explicit `null`.
mod nullable {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        Option::<T>::deserialize(deserializer).map(Some)
    }

    pub fn serialize<T, S>(value: &Option<Option<T>>, serializer: S) -> Result<S::Ok, S::Error>
    where
        T: Serialize,
        S: Serializer,
    {
        match value {
            Some(inner) => inner.serialize(serializer),
            None => serializer.serialize_none(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BorderPreset {
    All,
    Outer,
    Inner,
    InnerHorizontal,
    InnerVertical,
    Top,
    Bottom,
    Left,
    Right,
    ThickOuter,
    DoubleBottom,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClearWhat {
    Contents,
    Formats,
    All,
    Comments,
    Hyperlinks,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SortKey {
    pub col: u32,
    pub ascending: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PasteSource {
    Internal { clip_id: u32, cut: bool },
    Text { text: String },
    Html {
        html: String,
        /// The `XML Spreadsheet` that Excel gives with it, which has the values as they are.
        #[serde(default)]
        spreadsheet: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PasteMode {
    All,
    Values,
    Formats,
    Formulas,
    Transpose,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilterCriteria {
    pub values: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MergeMode {
    Merge,
    MergeCenter,
    MergeAcross,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Axis {
    Row,
    Col,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShiftDir {
    Right,
    Down,
    Left,
    Up,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CellPosition {
    pub sheet: SheetId,
    pub row: u32,
    pub col: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EngineOp {
    // cells
    SetCells { sheet: SheetId, cells: Vec<CellInput> },
    Clear { sheet: SheetId, ranges: Vec<CellRange>, what: ClearWhat },
    /// `copy` is Ctrl+D and Ctrl+R: no series, and the selection stays.
    Fill { sheet: SheetId, source: CellRange, target: CellRange, #[serde(default)] copy: bool },
    Paste { sheet: SheetId, target: CellRange, source: PasteSource, mode: PasteMode },
    Sort { sheet: SheetId, range: CellRange, keys: Vec<SortKey>, has_header: bool },
    Replace { query: FindQuery, replacement: String, all: bool, #[serde(default)] at: Option<CellPosition> },
    SetComment { sheet: SheetId, row: u32, col: u32, text: Option<String> },
    SetHyperlink { sheet: SheetId, row: u32, col: u32, url: Option<String> },
    // formatting
    SetStyle { sheet: SheetId, ranges: Vec<CellRange>, patch: StylePatch },
    SetBorders { sheet: SheetId, ranges: Vec<CellRange>, preset: BorderPreset, style: BorderStyle, color: String },
    CopyFormat { sheet: SheetId, source: CellRange, targets: Vec<CellRange> },
    Merge { sheet: SheetId, range: CellRange, mode: MergeMode },
    Unmerge { sheet: SheetId, ranges: Vec<CellRange> },
    // structure & geometry
    InsertRows { sheet: SheetId, index: u32, count: u32 },
    DeleteRows { sheet: SheetId, index: u32, count: u32 },
    InsertCols { sheet: SheetId, index: u32, count: u32 },
    DeleteCols { sheet: SheetId, index: u32, count: u32 },
    InsertCells { sheet: SheetId, range: CellRange, shift: ShiftDir },
    DeleteCells { sheet: SheetId, range: CellRange, shift: ShiftDir },
    SetRowHeights { sheet: SheetId, rows: Vec<u32>, size: Option<f64> },
    /// Widens a column for what was typed just before. It is undone with it.
    FitColumn { sheet: SheetId, col: u32, size: f64 },
    SetColWidths { sheet: SheetId, cols: Vec<u32>, size: Option<f64> },
    SetHidden { sheet: SheetId, axis: Axis, indices: Vec<u32>, hidden: bool },
    SetFrozen { sheet: SheetId, rows: u32, cols: u32 },
    SetShowGridLines { sheet: SheetId, show: bool },
    // sheets
    AddSheet { #[serde(default)] name: Option<String>, #[serde(default)] index: Option<u32> },
    DeleteSheet { sheet: SheetId },
    RenameSheet { sheet: SheetId, name: String },
    MoveSheet { sheet: SheetId, index: u32 },
    DuplicateSheet { sheet: SheetId },
    SetSheetHidden { sheet: SheetId, hidden: bool },
    SetSheetColor { sheet: SheetId, color: Option<String> },
    SetActiveSheet { sheet: SheetId },
    // filter
    SetAutoFilter { sheet: SheetId, range: Option<CellRange> },
    FilterColumn { sheet: SheetId, col: u32, criteria: Option<FilterCriteria> },
    /// The filter buttons of the table that the cell is in.
    SetTableFilter { sheet: SheetId, row: u32, col: u32, on: bool },
    /// `row` is that of its header.
    FilterTable { sheet: SheetId, row: u32, col: u32, criteria: Option<FilterCriteria> },
    // conditional formats, by their place in the list
    AddFormatRule { sheet: SheetId, rule: FormatRule },
    ChangeFormatRule { sheet: SheetId, index: u32, rule: FormatRule },
    DeleteFormatRules { sheet: SheetId, indices: Vec<u32> },
    MoveFormatRule { sheet: SheetId, index: u32, to: u32 },
    // charts
    AddChart { chart: ChartDraft },
    UpdateChart { chart: ChartUpdate },
    DeleteChart { sheet: SheetId, id: ChartId },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SelectionHint {
    pub sheet: SheetId,
    pub ranges: Vec<CellRange>,
    pub active: CellAddress,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    pub selection: Option<SelectionHint>,
    pub created: Vec<u32>,
    pub affected: u64,
    /// Functions of what was typed that may not give the result of Excel.
    pub doubtful: Vec<String>,
    /// Copied formulas that were pasted as their result.
    pub as_values: u32,
    /// What the copy of a sheet does not have.
    pub lost: Vec<FidelityFeature>,
    pub elapsed_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardData {
    pub clip_id: u32,
    pub text: String,
    pub html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FunctionName {
    pub name: String,
}

// ---------------------------------------------------------------------------
// Events (emitted as the Tauri event `engine://event`)
// ---------------------------------------------------------------------------

pub const ENGINE_EVENT: &str = "engine://event";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StructureOp {
    Insert,
    Delete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EngineEvent {
    Cells { doc: DocumentId, sheet: SheetId, ranges: Vec<CellRange> },
    SheetData { doc: DocumentId, sheet: SheetId },
    SheetInfo { doc: DocumentId, sheet: SheetId, version: u32 },
    Structure { doc: DocumentId, sheet: SheetId, axis: Axis, op: StructureOp, index: u32, count: u32 },
    Styles { doc: DocumentId },
    Sheets { doc: DocumentId, sheets: Vec<SheetMeta>, active_sheet: SheetId },
    Charts { doc: DocumentId, sheet: SheetId },
    DocState { doc: DocumentId, dirty: bool, can_undo: bool, can_redo: bool },
    LoadProgress { doc: DocumentId, rows_loaded: u64, bytes_read: u64, bytes_total: u64, done: bool, error: Option<String> },
    BackendChanged { doc: DocumentId, backend: BackendKind },
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EngineErrorCode {
    NotFound,
    Io,
    Parse,
    Unsupported,
    InvalidOp,
    InvalidFormula,
    SheetName,
    Protected,
    TooLarge,
    Internal,
}

/// Rejection payload of every engine command. `message` is user-facing Spanish.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineError {
    pub code: EngineErrorCode,
    pub message: String,
}

impl EngineError {
    pub fn new(code: EngineErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }

    pub fn unsupported(what: &str) -> Self {
        Self::new(EngineErrorCode::Unsupported, format!("Todavía no disponible: {what}."))
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(EngineErrorCode::NotFound, message)
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(EngineErrorCode::Io, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(EngineErrorCode::Internal, message)
    }
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for EngineError {}

pub type EngineResult<T> = Result<T, EngineError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ops_deserialize_from_camel_case_json() {
        let json = r#"[
            {"type":"setCells","sheet":1,"cells":[{"row":0,"col":0,"input":"=SUM(A2:A3)"},{"row":1,"col":0,"input":"0.5","numFmt":"0%"}]},
            {"type":"setStyle","sheet":1,"ranges":[{"r0":0,"c0":0,"r1":2,"c1":3}],"patch":{"bold":true,"fill":null,"hAlign":"center"}},
            {"type":"paste","sheet":1,"target":{"r0":0,"c0":0,"r1":0,"c1":0},"source":{"kind":"internal","clipId":3,"cut":false},"mode":"values"},
            {"type":"addSheet"},
            {"type":"sort","sheet":1,"range":{"r0":0,"c0":0,"r1":9,"c1":2},"keys":[{"col":1,"ascending":false}],"hasHeader":true}
        ]"#;
        let ops: Vec<EngineOp> = serde_json::from_str(json).expect("ops parse");
        assert_eq!(ops.len(), 5);
        match &ops[1] {
            EngineOp::SetStyle { patch, .. } => {
                assert_eq!(patch.bold, Some(true));
                assert_eq!(patch.fill, Some(None), "explicit null resets");
                assert_eq!(patch.color, None, "absent keeps");
                assert_eq!(patch.h_align, Some(Some(HAlign::Center)));
            }
            other => panic!("unexpected op {other:?}"),
        }
    }

    #[test]
    fn events_serialize_to_camel_case_json() {
        let event = EngineEvent::DocState { doc: 1, dirty: true, can_undo: true, can_redo: false };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"type":"docState","doc":1,"dirty":true,"canUndo":true,"canRedo":false}"#);
        let value = serde_json::to_string(&CellValue::Number { value: 2.5 }).unwrap();
        assert_eq!(value, r#"{"type":"number","value":2.5}"#);
    }

    #[test]
    fn chart_spec_is_flat_on_the_wire() {
        let json = r#"{"id":4,"sheet":1,"type":"column","title":"Ventas","series":[{"nameRef":null,"name":"2026","categoriesRef":"Hoja1!$A$2:$A$13","valuesRef":"Hoja1!$B$2:$B$13","color":null}],
            "anchor":{"from":{"row":1,"col":4,"dx":0,"dy":0},"to":{"row":16,"col":11,"dx":0,"dy":0}},
            "legend":"bottom","grouping":"clustered","xAxisTitle":null,"yAxisTitle":null,"fromFile":false}"#;
        let chart: ChartSpec = serde_json::from_str(json).unwrap();
        assert_eq!(chart.id, 4);
        assert_eq!(chart.draft.chart_type, ChartType::Column);
        let back: serde_json::Value = serde_json::to_value(&chart).unwrap();
        assert_eq!(back["type"], "column");
        assert_eq!(back["fromFile"], false);
    }
}
