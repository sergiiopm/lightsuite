//! IronCalc workbook backend: one `UserModel` (locale/language `en`, so
//! formulas stay en-US) plus the metadata Sheetlight models itself (comments,
//! autofilter, charts), a render style table and a batch undo history.
//!
//! Coordinates: the contract is 0-based (`u32`), IronCalc is 1-based (`i32`);
//! conversions happen at the edges of this module (`ic_row`, `ic_col`, `area`).

mod clipboard;
mod conditional;
mod copied_rules;
mod display;
mod doubtful;
pub(crate) mod number_format;
mod fill;
mod format_rules;
mod format_xml;
mod formulas;
mod functions;
mod filter;
mod heights;
mod find;
mod history;
mod lists;
mod io;
mod locale_in;
mod move_cells;
mod ops;
pub mod outside;
mod paste;
mod print;
mod queries;
mod bulk;
mod read;
mod auto_format;
mod rule_limits;
mod rules;
mod marks;
mod validate;
mod save;
mod sheets;
mod shift;
mod sort;
mod styles;
mod table_styles;
mod tables;
mod units;
mod volatile;

#[cfg(test)]
mod tests;

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use ironcalc_base::expressions::types::Area;
use ironcalc_base::types::{Style, Worksheet};
use ironcalc_base::{Model, UserModel};

use super::backend::{ApplyOutcome, DocumentBackend};
use super::blocks::BlockCells;
use super::types::*;
use crate::xlsx_package::patch::copied::BroughtRules;
use crate::xlsx_package::patch::Shift;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::OriginalPackage;

pub use clipboard::copy_values;
pub use io::{import_workbook, new_workbook, MODEL_LANGUAGE, MODEL_LOCALE};
pub use functions::FUNCTION_NAMES;
pub(crate) use styles::style_at;

use history::History;
use ops::plain_number;
use styles::StyleTable;

/// Autofilter modeled by Sheetlight (IronCalc drops `<autoFilter>`): the
/// header row is `range.r0`; rows `r0+1..=r1` are filtered.
#[derive(Debug, Clone, PartialEq)]
pub struct AutoFilter {
    pub range: CellRange,
    /// Absolute column → display values to keep visible ("" = blanks).
    pub criteria: BTreeMap<u32, Vec<String>>,
    /// Columns that still have the criterion of the file. Those not in `criteria` have one of a
    /// kind Sheetlight does not have.
    pub kept: BTreeSet<u32>,
    /// Columns without a button.
    pub no_button: BTreeSet<u32>,
}

impl AutoFilter {
    pub fn new(range: CellRange) -> AutoFilter {
        AutoFilter { range, criteria: BTreeMap::new(), kept: BTreeSet::new(), no_button: BTreeSet::new() }
    }

    pub fn active(&self) -> bool {
        !self.criteria.is_empty() || !self.kept.is_empty()
    }

    /// Whether it is the one of the header in this cell.
    pub fn has_button(&self, row: u32, col: u32) -> bool {
        self.range.r0 == row && (self.range.c0..=self.range.c1).contains(&col)
    }

    /// Whether it has criteria that only the file knows.
    pub fn unknown(&self) -> bool {
        self.kept.iter().any(|c| !self.criteria.contains_key(c))
    }

    /// Columns with a criterion of any kind.
    pub fn filtered_cols(&self) -> Vec<u32> {
        self.criteria.keys().chain(&self.kept).copied().collect::<BTreeSet<u32>>().into_iter().collect()
    }
}

impl SheetExtra {
    /// The filter of the sheet and those of its tables.
    pub fn filters(&self) -> impl Iterator<Item = &AutoFilter> {
        self.filter.iter().chain(&self.table_filters)
    }
}

/// Sheetlight-owned data of one sheet. Cloned into undo snapshots.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SheetExtra {
    /// (row, col) → note text.
    pub comments: BTreeMap<(u32, u32), String>,
    pub filter: Option<AutoFilter>,
    /// Those of its tables, from the header to the last row of data. The place says which table it is.
    pub table_filters: Vec<AutoFilter>,
    pub charts: Vec<ChartSpec>,
    /// Index of the sheet in the original xlsx package (None for new sheets).
    pub original_index: Option<usize>,
    /// It is a copy of that sheet, not the sheet itself.
    pub is_copy: bool,
    /// Rows and columns inserted and deleted since the file was opened.
    pub log: Vec<Shift>,
    /// The conditional formats and validations that cells of other sheets brought.
    pub brought: BroughtRules,
    /// The conditional formats, when they are no longer the ones of the original.
    pub formats: Option<Arc<crate::xlsx_package::patch::formats::Edited>>,
    /// Pictures of the file.
    pub pictures: Vec<PictureSpec>,
    /// Ids of the charts of the original sheet, in its order.
    pub file_charts: Vec<ChartId>,
    /// Charts edited by the user, not just moved along with the cells.
    pub edited_charts: BTreeSet<ChartId>,
    /// The formulas written with tables. One counts only while its cell has the same formula.
    pub named: Arc<tables::Named>,
    /// Where the pivot tables of the file are in it.
    pub pivots: Arc<[CellRange]>,
    /// It has slicers or timelines, which a copy does not get.
    pub slicers: bool,
    /// How wide the columns are that say nothing, in the characters of the file.
    pub default_width: Option<f64>,
    /// Rows changed since the file worked out their height, which is theirs no more.
    pub refitted: BTreeSet<u32>,
    /// The CSV file the sheet comes from.
    pub csv: Option<crate::csv_store::Origin>,
}

/// Metadata snapshot used by undo/redo.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Meta {
    pub sheets: HashMap<SheetId, SheetExtra>,
    pub tables: Arc<Vec<tables::Table>>,
    /// How many changes of place there have been.
    pub clock: u32,
    /// Whether the file counts dates from 1904.
    pub dates_1904: bool,
}

/// Per-xf (IronCalc style index) info cached for rendering.
#[derive(Debug, Clone)]
struct XfInfo {
    num_fmt: String,
    quote_prefix: bool,
}

pub struct WorkbookBackend {
    um: UserModel<'static>,
    meta: Meta,
    next_chart_id: ChartId,
    /// `SheetInfo.version` per sheet (monotonic, never restored by undo).
    info_versions: HashMap<SheetId, u32>,
    styles: RefCell<StyleTable>,
    xf_cache: RefCell<HashMap<i32, XfInfo>>,
    /// Workbook default style (index 0), the reference for "absent" fields.
    base_style: Style,
    history: History,
    /// Length of `flush_send_queue()` when nothing was queued.
    empty_queue_len: usize,
    /// Identifies this backend for internal cut/paste.
    token: u64,
    /// The one of the CSV it was before.
    pub former_token: Option<u64>,
    /// Scratch model used to check how IronCalc would read a text input.
    scratch: RefCell<Model<'static>>,
    /// Formulas of the file with another result than the one it says.
    pub(crate) different_results: Vec<volatile::Place>,
    /// Formulas of an `.xls` that became their last result.
    pub(crate) without_formula: u32,
    /// Cells that are many to move one by one.
    many: usize,
    /// The data validations and conditional formats of the file.
    rules: rules::Rules,
    /// What they draw in each sheet, until something changes.
    marks: HashMap<SheetId, Arc<marks::SheetMarks>>,
    /// What they change in the blocks that were asked for.
    drawn: conditional::Drawn,
    /// The styles with what they change, by the one of the cell, the look and whether its number has a color.
    formatted: RefCell<HashMap<(StyleId, usize, bool), StyleId>>,
    /// The conditional formats of a sheet that are shown without being in the document yet.
    preview: Option<(SheetId, Arc<crate::xlsx_package::patch::formats::Edited>)>,
    /// The day that counts as today, for the tests.
    pub fixed_today: Option<f64>,
    /// The same for the look of its tables.
    worked: RefCell<table_styles::Worked>,
}

static NEXT_TOKEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub(crate) fn sheet_not_found() -> EngineError {
    EngineError::not_found("La hoja no existe.")
}

/// Maps an IronCalc error string to a user-facing Spanish error.
pub(crate) fn ic_error(message: String) -> EngineError {
    let lower = message.to_lowercase();
    let text = if lower.contains("merged cell") {
        "No se puede cambiar parte de una celda combinada."
    } else if lower.contains("array formula") {
        "No se puede cambiar parte de una matriz."
    } else if lower.contains("invalid sheet") || lower.contains("invalid worksheet") {
        "La hoja no existe."
    } else if lower.contains("more than one cell with content") {
        "Solo se puede combinar si como mucho una celda tiene datos."
    } else {
        eprintln!("[engine] IronCalc error: {message}");
        "No se pudo completar la operación."
    };
    EngineError::new(EngineErrorCode::InvalidOp, text)
}

pub(crate) fn ic_row(row: u32) -> i32 {
    row as i32 + 1
}

pub(crate) fn ic_col(col: u32) -> i32 {
    col as i32 + 1
}

pub(crate) fn area(sheet_index: u32, range: &CellRange) -> Area {
    Area {
        sheet: sheet_index,
        row: ic_row(range.r0),
        column: ic_col(range.c0),
        width: (range.c1 - range.c0 + 1) as i32,
        height: (range.r1 - range.r0 + 1) as i32,
    }
}

pub(crate) fn norm(range: CellRange) -> CellRange {
    CellRange {
        r0: range.r0.min(range.r1).min(MAX_ROWS - 1),
        c0: range.c0.min(range.c1).min(MAX_COLS - 1),
        r1: range.r0.max(range.r1).min(MAX_ROWS - 1),
        c1: range.c0.max(range.c1).min(MAX_COLS - 1),
    }
}

pub(crate) fn full_cols(range: &CellRange) -> bool {
    range.r0 == 0 && range.r1 >= MAX_ROWS - 1
}

pub(crate) fn full_rows(range: &CellRange) -> bool {
    range.c0 == 0 && range.c1 >= MAX_COLS - 1
}

impl WorkbookBackend {
    /// Wraps a loaded model (no undo history). `extras` seeds per-sheet
    /// metadata by sheet index (comments are also imported from the model).
    pub fn from_model(model: Model<'static>, mut extras: Vec<SheetExtra>) -> Self {
        let base_style = styles::style_at(&model.workbook.styles, 0).unwrap_or_default();
        let mut meta = Meta::default();
        for (index, ws) in model.workbook.worksheets.iter().enumerate() {
            let mut extra = if index < extras.len() { std::mem::take(&mut extras[index]) } else { SheetExtra::default() };
            for comment in &ws.comments {
                if let Some((row, col)) = parse_a1(&comment.cell_ref) {
                    extra.comments.entry((row, col)).or_insert_with(|| comment.text.clone());
                }
            }
            meta.sheets.insert(ws.sheet_id, extra);
        }
        let next_chart_id = meta.sheets.values().flat_map(|e| &e.charts).map(|c| c.id + 1).max().unwrap_or(1);
        let mut um = UserModel::from_model(model);
        let _ = um.flush_send_queue();
        let empty_queue_len = um.flush_send_queue().len();
        #[allow(clippy::expect_used)]
        let scratch = Model::new_empty("scratch", MODEL_LOCALE, "UTC", MODEL_LANGUAGE).expect("scratch model");
        Self {
            um,
            meta,
            next_chart_id,
            info_versions: HashMap::new(),
            styles: RefCell::new(StyleTable::default()),
            xf_cache: RefCell::new(HashMap::new()),
            base_style,
            history: History::default(),
            empty_queue_len,
            former_token: None,
            token: NEXT_TOKEN.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            scratch: RefCell::new(scratch),
            different_results: Vec::new(),
            without_formula: 0,
            many: bulk::MANY,
            rules: rules::Rules::default(),
            marks: HashMap::new(),
            drawn: conditional::Drawn::default(),
            formatted: RefCell::default(),
            preview: None,
            fixed_today: None,
            worked: RefCell::default(),
        }
    }

    /// Opens an `.xlsx`: what the engine reads plus what `inspect` found.
    pub fn open(original: &OriginalPackage, name: &str) -> EngineResult<Self> {
        Self::open_package(original, &Package::read_shared(original.bytes.clone())?, name)
    }

    /// The same, with the package already read.
    pub fn open_package(original: &OriginalPackage, pkg: &Package, name: &str) -> EngineResult<Self> {
        let mut in_file = HashMap::new();
        let model = io::load_with(pkg, name, original.dates_from_1904, |workbook| in_file = save::file_results(workbook))?;
        let different = save::different_results(&in_file, &model);
        let mut extras: Vec<SheetExtra> =
            (0..model.workbook.worksheets.len()).map(|i| SheetExtra { original_index: Some(i), ..SheetExtra::default() }).collect();
        for (extra, (_, path)) in extras.iter_mut().zip(pkg.worksheets()) {
            extra.slicers = pkg.rels(&path).iter().any(|rel| rel.rel_type.ends_with("/slicer") || rel.rel_type.ends_with("/timeline"));
            extra.default_width = pkg.view(&path).and_then(|text| crate::xlsx_package::patch::sheet::default_width(&text));
        }
        for chart in &original.charts {
            if let (Some(extra), Some(ws)) = (extras.get_mut(chart.sheet), model.workbook.worksheets.get(chart.sheet)) {
                let mut spec = chart.spec.clone();
                spec.draft.sheet = ws.sheet_id;
                extra.file_charts.push(spec.id);
                extra.charts.push(spec);
            }
        }
        for (sheet, picture) in &original.pictures {
            if let Some(extra) = extras.get_mut(*sheet) {
                extra.pictures.push(picture.clone());
            }
        }
        let mut backend = Self::from_model(model, extras);
        backend.different_results = different;
        let _ = backend.um.set_selected_sheet(save::active_tab(pkg));
        backend.read_tables(pkg);
        backend.read_pivots(pkg);
        backend.rules = rules::Rules::of(pkg);
        for (index, file) in &original.auto_filters {
            let Some(ws) = backend.model().workbook.worksheets.get(*index) else { continue };
            let filter = backend.import_filter(ws, file);
            let sheet = ws.sheet_id;
            backend.extra_mut(sheet).filter = Some(filter);
        }
        for (index, _, file) in &original.table_filters {
            let Some(ws) = backend.model().workbook.worksheets.get(*index) else { continue };
            let filter = backend.import_filter(ws, file);
            let sheet = ws.sheet_id;
            backend.extra_mut(sheet).table_filters.push(filter);
        }
        backend.meta.dates_1904 = original.dates_from_1904;
        Ok(backend)
    }

    pub fn model(&self) -> &Model<'_> {
        self.um.get_model()
    }

    /// `Sheet!A1`, as they are written in a formula.
    pub(crate) fn names_of(&self, places: &[volatile::Place]) -> Vec<String> {
        let sheets = &self.model().workbook.worksheets;
        places
            .iter()
            .filter_map(|&(sheet, row, col)| {
                let cell = crate::xlsx_package::a1::cell_name((row - 1) as u32, (col - 1) as u32);
                Some(format!("{}!{cell}", crate::charts::write::quote_sheet(&sheets.get(sheet)?.name)))
            })
            .collect()
    }

    pub fn token(&self) -> u64 {
        self.token
    }

    pub(crate) fn sheet_index(&self, sheet: SheetId) -> EngineResult<u32> {
        self.model()
            .workbook
            .worksheets
            .iter()
            .position(|ws| ws.sheet_id == sheet)
            .map(|i| i as u32)
            .ok_or_else(sheet_not_found)
    }

    pub(crate) fn worksheet(&self, sheet: SheetId) -> EngineResult<&Worksheet> {
        let index = self.sheet_index(sheet)?;
        Ok(&self.model().workbook.worksheets[index as usize])
    }

    pub(crate) fn sheet_id_at(&self, index: u32) -> Option<SheetId> {
        self.model().workbook.worksheets.get(index as usize).map(|ws| ws.sheet_id)
    }

    pub(crate) fn extra(&self, sheet: SheetId) -> Option<&SheetExtra> {
        self.meta.sheets.get(&sheet)
    }

    pub(crate) fn extra_mut(&mut self, sheet: SheetId) -> &mut SheetExtra {
        self.meta.sheets.entry(sheet).or_default()
    }

    pub(crate) fn bump_info(&mut self, sheet: SheetId) -> u32 {
        let version = self.info_versions.entry(sheet).or_insert(0);
        *version += 1;
        *version
    }

    pub(crate) fn info_version(&self, sheet: SheetId) -> u32 {
        self.info_versions.get(&sheet).copied().unwrap_or(0)
    }

    /// What is drawn besides the cells may be another after a change.
    fn forget_drawn(&mut self) {
        self.marks.clear();
        self.worked.take();
        self.drawn = conditional::Drawn::default();
        self.formatted.borrow_mut().clear();
    }

    /// Number format and quote-prefix flag of an IronCalc style index.
    /// Days between a date of the file and the same one of the engine, in a cell with this format.
    fn days_moved(&self, xf: i32) -> f64 {
        if self.meta.dates_1904 && fill::is_date_format(&self.xf_info(xf).num_fmt) { save::DAYS_1904 } else { 0.0 }
    }

    fn xf_info(&self, xf: i32) -> XfInfo {
        if let Some(info) = self.xf_cache.borrow().get(&xf) {
            return info.clone();
        }
        let style = styles::style_at(&self.model().workbook.styles, xf).unwrap_or_default();
        let info = XfInfo { num_fmt: style.num_fmt.clone(), quote_prefix: style.quote_prefix };
        self.xf_cache.borrow_mut().insert(xf, info.clone());
        info
    }

    /// Render style id of an IronCalc style index (+ number-format color).
    fn render_style_id(&self, xf: i32, nf_color: Option<&'static str>, worn: Option<usize>) -> StyleId {
        let own = || {
            let model = self.model();
            let style = styles::style_at(&model.workbook.styles, xf).unwrap_or_default();
            styles::to_cell_style(&style, &self.base_style, &model.workbook.theme, nf_color)
        };
        if let Some(worn) = worn {
            return self.dressed_style(worn, Some((xf, nf_color)), own);
        }
        if xf == 0 && nf_color.is_none() {
            return 0;
        }
        if let Some(id) = self.styles.borrow().cached_xf(xf, nf_color) {
            return id;
        }
        let cell_style = own();
        let mut table = self.styles.borrow_mut();
        let id = table.intern(cell_style);
        table.cache_xf(xf, nf_color, id);
        id
    }

    pub fn pictures(&self, sheet: SheetId) -> Vec<PictureSpec> {
        self.extra(sheet).map(|e| e.pictures.clone()).unwrap_or_default()
    }

    pub fn charts(&self, sheet: SheetId) -> Vec<ChartSpec> {
        self.extra(sheet).map(|e| e.charts.clone()).unwrap_or_default()
    }

    /// What a CSV of one sheet does not hold: only the values of its cells are written.
    pub fn csv_losses(&self, sheet: SheetId) -> Vec<FidelityFeature> {
        use ironcalc_base::types::Cell;
        let workbook = &self.model().workbook;
        let others = workbook.worksheets.iter().filter(|ws| ws.sheet_id != sheet);
        let sheets = others.clone().any(|ws| ws.sheet_data.cells().next().is_some());
        // Fonts, fills and borders. Numbers are written as they are shown.
        let look = |index: i32| workbook.styles.cell_xfs.get(index as usize).map(|x| (x.font_id, x.fill_id, x.border_id));
        let plain = look(0);
        let looks: Vec<bool> = (0..workbook.styles.cell_xfs.len()).map(|i| look(i as i32) != plain).collect();
        let (mut formulas, mut formats) = (false, false);
        for ws in &workbook.worksheets {
            for (_, _, cell) in ws.sheet_data.cells() {
                formulas |= cell.has_formula();
                formats |= !matches!(&*cell, Cell::EmptyCell { .. }) && looks.get(cell.get_style() as usize) == Some(&true);
                if formulas && formats {
                    break;
                }
            }
        }
        let extras = || self.meta.sheets.values();
        let found = [
            (FidelityFeature::Sheets, sheets),
            (FidelityFeature::Formulas, formulas),
            (FidelityFeature::Formatting, formats),
            (FidelityFeature::ConditionalFormatting, workbook.worksheets.iter().any(|ws| self.has_formats(ws.sheet_id))),
            (FidelityFeature::Charts, extras().any(|e| !e.charts.is_empty())),
            (FidelityFeature::Comments, extras().any(|e| !e.comments.is_empty())),
        ];
        found.into_iter().filter(|(_, any)| *any).map(|(feature, _)| feature).collect()
    }

    pub fn all_charts(&self) -> Vec<ChartSpec> {
        let mut charts = Vec::new();
        for ws in &self.model().workbook.worksheets {
            if let Some(extra) = self.extra(ws.sheet_id) {
                charts.extend(extra.charts.iter().cloned());
            }
        }
        charts
    }
}

/// `"B7"` → (6, 1), 0-based.
pub(crate) fn parse_a1(text: &str) -> Option<(u32, u32)> {
    let text = text.trim().trim_start_matches('$');
    let split = text.find(|c: char| c.is_ascii_digit())?;
    let (letters, digits) = text.split_at(split);
    let letters = letters.trim_end_matches('$');
    if letters.is_empty() || letters.len() > 3 {
        return None;
    }
    let mut col: u32 = 0;
    for ch in letters.chars() {
        if !ch.is_ascii_alphabetic() {
            return None;
        }
        col = col * 26 + (ch.to_ascii_uppercase() as u32 - 'A' as u32 + 1);
    }
    let row: u32 = digits.parse().ok()?;
    if row == 0 || row > MAX_ROWS || col == 0 || col > MAX_COLS {
        return None;
    }
    Some((row - 1, col - 1))
}

impl DocumentBackend for WorkbookBackend {
    fn kind(&self) -> BackendKind {
        BackendKind::Workbook
    }

    fn sheets(&self) -> Vec<SheetMeta> {
        self.sheet_metas()
    }

    fn active_sheet(&self) -> SheetId {
        let index = self.um.get_selected_sheet();
        self.sheet_id_at(index).or_else(|| self.sheet_id_at(0)).unwrap_or(0)
    }

    fn sheet_info(&self, sheet: SheetId) -> EngineResult<SheetInfo> {
        self.sheet_info_impl(sheet)
    }

    fn prepare_blocks(&mut self, sheet: SheetId, keys: &[BlockKey]) -> EngineResult<()> {
        self.prepare_marks(sheet)?;
        self.prepare_formats(sheet, keys)
    }

    fn format_rules(&self, sheet: SheetId) -> EngineResult<Vec<FormatRuleItem>> {
        self.format_rules_impl(sheet)
    }

    fn preview_formats(&mut self, sheet: SheetId, op: Option<&EngineOp>) -> EngineResult<Vec<SheetId>> {
        self.preview_formats_impl(sheet, op)
    }

    fn write_block(&self, sheet: SheetId, key: BlockKey, cells: &mut BlockCells) -> EngineResult<()> {
        self.write_block_impl(sheet, key, cells)
    }

    fn styles(&self, ids: &[StyleId]) -> Vec<(StyleId, CellStyle)> {
        let table = self.styles.borrow();
        ids.iter().filter_map(|id| table.get(*id).map(|s| (*id, s.clone()))).collect()
    }

    fn find_data_edge(&self, sheet: SheetId, from: CellAddress, dir: Direction) -> EngineResult<CellAddress> {
        self.find_data_edge_impl(sheet, from, dir)
    }

    fn column_text_samples(&self, sheet: SheetId, col: u32, limit: u32) -> EngineResult<Vec<TextSample>> {
        self.column_text_samples_impl(sheet, col, limit)
    }

    fn cell_details(&self, sheet: SheetId, cell: CellAddress) -> EngineResult<CellDetails> {
        self.cell_details_impl(sheet, cell)
    }

    fn range_values(&self, sheet: SheetId, range: CellRange) -> EngineResult<RangeValues> {
        self.range_values_impl(sheet, range)
    }

    fn selection_stats(&self, sheet: SheetId, ranges: &[CellRange]) -> EngineResult<SelectionStats> {
        self.selection_stats_impl(sheet, ranges)
    }

    fn find(&self, query: &FindQuery) -> EngineResult<Vec<FindMatch>> {
        self.find_impl(query)
    }

    fn filter_values(&self, sheet: SheetId, row: Option<u32>, col: u32, limit: u32) -> EngineResult<Vec<FilterValue>> {
        self.filter_values_impl(sheet, row, col, limit)
    }

    fn cell_rule(&mut self, sheet: SheetId, cell: CellAddress) -> EngineResult<Option<CellRule>> {
        self.cell_rule_impl(sheet, cell)
    }

    fn check_rule(&mut self, sheet: SheetId, cell: CellAddress, input: &str) -> EngineResult<Option<RuleBreach>> {
        self.check_rule_impl(sheet, cell, input)
    }

    fn list_at(&self, sheet: SheetId, range: CellRange) -> EngineResult<Option<ListInfo>> {
        self.list_of(sheet, range)
    }

    fn sums_at(&self, sheet: SheetId, range: CellRange) -> EngineResult<SumProposal> {
        self.sums_of(sheet, range)
    }

    fn change_region(&mut self, region: &Region) {
        if let Some(new) = number_format::Regional::of(region) {
            self.change_filter_texts(new);
            // A rule about texts reads the numbers as they are written.
            self.forget_drawn();
        }
    }

    fn supports(&self, _op: &EngineOp) -> bool {
        true
    }

    fn apply(&mut self, ops: &[EngineOp]) -> EngineResult<ApplyOutcome> {
        self.preview = None;
        self.forget_drawn();
        self.apply_batch(ops)
    }

    fn undo(&mut self) -> EngineResult<ApplyOutcome> {
        self.preview = None;
        self.forget_drawn();
        self.undo_impl()
    }

    fn redo(&mut self) -> EngineResult<ApplyOutcome> {
        self.preview = None;
        self.forget_drawn();
        self.redo_impl()
    }

    fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    fn can_redo(&self) -> bool {
        self.history.can_redo()
    }

    fn export_cells(&self, sheet: SheetId, visit: &mut dyn FnMut(u32, u32, &str)) -> EngineResult<()> {
        self.export_cells_impl(sheet, visit)
    }

    fn write_csv(&self, sheet: SheetId, out: &mut dyn std::io::Write, options: &CsvOptions) -> EngineResult<()> {
        self.write_csv_impl(sheet, out, options)
    }
}
