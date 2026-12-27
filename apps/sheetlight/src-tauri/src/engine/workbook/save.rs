//! Saving as `.xlsx`: finds what was edited and hands it to `xlsx_package::patch`.
//!
//! The document is compared with the *baseline*: the original file, with the same changes to
//! sheets, rows and columns, loaded by the same engine. Whatever the engine reads badly or not at
//! all is the same in both, so it does not count as edited and stays in the file as it was.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use ironcalc_base::expressions::parser::stringify::{to_excel_array_formula_string, to_excel_string};
use ironcalc_base::expressions::parser::Node;
use ironcalc_base::expressions::types::CellReferenceRC;
use ironcalc_base::types::{ArrayKind, Cell, Col, Row, Workbook, Worksheet};
use ironcalc_base::Model;

use super::display::{raw_value, RawValue};
use super::fill::is_date_format;
use super::volatile::{self, Place};
use super::{ic_col, ic_row, io, AutoFilter, SheetExtra, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::patch::copied;
use crate::xlsx_package::patch::cells::{CellChange, ColChange, Content, Formula, RowChange, Value};
use crate::xlsx_package::patch::sheet::{ChartChange, Filter, FilterColumn, NoteChange};
use crate::xlsx_package::patch::structure::{self, SheetPlan};
use crate::xlsx_package::patch::styles::StyleWriter;
use crate::xlsx_package::patch::{self, SheetChanges, refs::rewrite_tables, TableHeader, TableRename, Total, WorkbookChanges};
use crate::xlsx_package::{self, xml, FileChart, FileFilter, OriginalPackage};

/// Days between the two ways of counting dates.
pub(crate) const DAYS_1904: f64 = 1462.0;

/// Width the engine gives to a column the file says nothing about.
const DEFAULT_CHARS: f64 = 10.0;

impl WorkbookBackend {
    /// The document as an `.xlsx` (or `.xlsm`, with `macros`), and what it could not hold.
    pub fn save_xlsx(&self, original: Option<&OriginalPackage>, macros: bool) -> EngineResult<(Vec<u8>, Vec<FidelityFeature>)> {
        match original {
            Some(original) => self.save_over(original, macros),
            None => self.save_new(macros),
        }
    }

    pub(super) fn plan(&self) -> Vec<SheetPlan> {
        self.model()
            .workbook
            .worksheets
            .iter()
            .map(|ws| {
                let extra = self.extra(ws.sheet_id);
                SheetPlan {
                    name: ws.name.clone(),
                    id: ws.sheet_id,
                    source: extra.and_then(|e| e.original_index),
                    copy: extra.is_some_and(|e| e.is_copy),
                    log: extra.map(|e| e.log.clone()).unwrap_or_default(),
                    brought: extra.map(|e| e.brought.clone()).unwrap_or_default(),
                    formats: extra.and_then(|e| e.formats.clone()),
                }
            })
            .collect()
    }

    fn save_over(&self, original: &OriginalPackage, macros: bool) -> EngineResult<(Vec<u8>, Vec<FidelityFeature>)> {
        let mut pkg = Package::read_shared(original.bytes.clone())?;
        let mut lost = Vec::new();
        let kind_changed = {
            let before = pkg.content_types().of(&pkg.workbook_path()).map(str::to_string);
            if patch::set_macros(&mut pkg, macros) {
                lost.push(FidelityFeature::Macros);
            }
            before.as_deref() != pkg.content_types().of(&pkg.workbook_path())
        };
        if self.history.pristine() {
            let bytes = if kind_changed || !lost.is_empty() { pkg.write()? } else { original.bytes.to_vec() };
            return Ok((bytes, lost));
        }

        let (paths, moved) = structure::apply(&mut pkg, &self.plan());
        let (mut results, mut blocks) = (HashMap::new(), HashMap::new());
        let baseline = {
            io::load_with(&pkg, "base", original.dates_from_1904, |workbook| {
                if moved {
                    results = file_results(workbook);
                    blocks = file_blocks(workbook);
                }
            })?
        };
        let found = xlsx_package::scan(&pkg);
        let headers: Vec<Vec<TableHeader>> = paths.iter().map(|p| patch::table_headers(&pkg, p)).collect();
        let styles_text = pkg.text("xl/styles.xml").unwrap_or_default();

        let mut diff = Diff {
            doc: self,
            now: self.model(),
            base: &baseline,
            dates_1904: original.dates_from_1904,
            results,
            blocks,
            styles: StyleWriter::new(&styles_text, &baseline.workbook.styles),
            strings: Strings::new(&pkg, &baseline),
        };
        let mut changes = WorkbookChanges { recalculate: moved, ..WorkbookChanges::default() };
        for (index, ws) in self.model().workbook.worksheets.iter().enumerate() {
            let Some(base) = baseline.workbook.worksheets.get(index) else {
                return Err(EngineError::internal("El archivo guardado no tendría las mismas hojas."));
            };
            let mut sheet = SheetChanges { name: ws.name.clone(), ..SheetChanges::default() };
            let mut refit = diff.cells(index, ws, base, &mut sheet);
            refit.extend(self.extra(ws.sheet_id).into_iter().flat_map(|e| &e.refitted));
            diff.rows(ws, base, refit, &mut sheet);
            diff.cols(ws, base, &mut sheet);
            diff.tables(ws, base, &headers[index], &mut sheet, self);
            view(ws, base, &mut sheet);
            if let Some(extra) = self.extra(ws.sheet_id) {
                sheet.notes = notes(extra, base);
                let old = found.auto_filters.iter().find(|(i, _)| *i == index).map(|(_, f)| f);
                sheet.filter = self.filter_change(ws, extra.filter.as_ref(), old);
                for table in &headers[index] {
                    let Some(row) = table.row else { continue };
                    let now = extra.table_filters.iter().find(|f| (f.range.r0, f.range.c0) == (row, table.first_col));
                    let old = found.table_filters.iter().find(|(_, part, _)| *part == table.part).map(|(_, _, f)| f);
                    if let Some(change) = self.filter_change(ws, now, old) {
                        sheet.table_filters.push((table.part.clone(), change));
                    }
                }
                let charts: Vec<&FileChart> = found.charts.iter().filter(|c| c.sheet == index).collect();
                sheet.charts = chart_changes(extra, &charts, ws.sheet_id);
            }
            changes.sheets.push(sheet);
        }
        changes.active = Some(self.um.get_selected_sheet()).filter(|a| *a != active_tab(&pkg)).map(|a| a as usize);
        let Diff { styles, strings, .. } = diff;
        changes.styles = styles.finish();
        changes.strings = strings.added;
        drop(baseline);
        lost.extend(patch::write(&mut pkg, &paths, &changes)?);
        lost.dedup();
        Ok((pkg.write()?, lost))
    }

    /// A document that does not come from an `.xlsx`: the engine writes the file, and only what
    /// it does not model is added.
    fn save_new(&self, macros: bool) -> EngineResult<(Vec<u8>, Vec<FidelityFeature>)> {
        let mut pkg = Package::read_shared(Arc::new(io::export_xlsx(self.model())?))?;
        patch::set_macros(&mut pkg, macros);
        let paths: Vec<String> = pkg.worksheets().into_iter().map(|(_, p)| p).collect();
        copied::bring(&mut pkg, &paths, &self.plan());
        let mut changes = WorkbookChanges::default();
        for ws in &self.model().workbook.worksheets {
            let mut sheet = SheetChanges { name: ws.name.clone(), ..SheetChanges::default() };
            // The engine writes a height in every row that has something of its own.
            let unsaid = ws.rows.iter().filter(|row| !self.is_height_said(ws.sheet_id, row));
            sheet.rows = unsaid.map(|row| ((row.r - 1) as u32, RowChange { refit: true, ..RowChange::default() })).collect();
            if let Some(extra) = self.extra(ws.sheet_id) {
                sheet.notes = extra.comments.iter().map(|(cell, text)| (*cell, NoteChange::Write(text.clone()))).collect();
                sheet.filter = self.filter_change(ws, extra.filter.as_ref(), None);
                sheet.charts = extra.charts.iter().cloned().map(ChartChange::Add).collect();
            }
            changes.sheets.push(sheet);
        }
        let lost = patch::write(&mut pkg, &paths, &changes)?;
        Ok((pkg.write()?, lost))
    }

    fn filter_change(&self, ws: &Worksheet, now: Option<&AutoFilter>, old: Option<&FileFilter>) -> Option<Option<Filter>> {
        let Some(now) = now else { return old.map(|_| None) };
        let columns: BTreeSet<u32> = now.kept.iter().chain(now.criteria.keys()).chain(&now.no_button).copied().collect();
        if let Some(old) = old {
            let before: BTreeSet<u32> = old.columns.iter().map(|c| c.0).chain(old.no_button.iter().copied()).collect();
            if old.range == now.range && before == columns && columns.iter().all(|c| now.kept.contains(c) || (now.no_button.contains(c) && !now.criteria.contains_key(c) && !old.columns.iter().any(|o| o.0 == *c))) {
                return None;
            }
        }
        let columns = columns
            .into_iter()
            .map(|col| (col, (!now.kept.contains(&col)).then(|| self.filter_column(ws, now, col))))
            .collect();
        Some(Some(Filter { range: now.range, columns }))
    }

    /// Dates go by day, and the rest by the text that is shown.
    fn filter_column(&self, ws: &Worksheet, filter: &AutoFilter, col: u32) -> FilterColumn {
        let wanted: HashSet<&str> = filter.criteria.get(&col).into_iter().flatten().map(String::as_str).collect();
        let mut days: BTreeMap<String, (i32, u32, u32)> = BTreeMap::new();
        for row in filter.range.r0 + 1..=filter.range.r1 {
            let Some(cell) = ws.sheet_data.cell(ic_row(row), ic_col(col)) else { continue };
            if !is_date_format(&self.xf_info(cell.get_style()).num_fmt) {
                continue;
            }
            let (raw, text) = self.value_display(ws, ic_row(row), ic_col(col));
            if let (RawValue::Number(n), true) = (raw, wanted.contains(text.as_str())) {
                if let Some(day) = day_of(n) {
                    days.insert(text, day);
                }
            }
        }
        let mut out = FilterColumn { blank: wanted.contains(""), no_button: filter.no_button.contains(&col), any: filter.criteria.contains_key(&col), ..FilterColumn::default() };
        out.values = filter.criteria.get(&col).into_iter().flatten().filter(|v| !v.is_empty() && !days.contains_key(*v)).cloned().collect();
        out.days = days.into_values().collect::<BTreeSet<_>>().into_iter().collect();
        out
    }

    /// The criteria of the file as the texts Sheetlight filters by.
    pub(crate) fn import_filter(&self, ws: &Worksheet, file: &FileFilter) -> AutoFilter {
        let mut filter = AutoFilter { range: file.range, criteria: BTreeMap::new(), kept: file.columns.iter().map(|c| c.0).collect(), no_button: file.no_button.iter().copied().collect() };
        for (col, criteria) in &file.columns {
            let Some(criteria) = criteria else { continue };
            let mut texts: BTreeSet<String> = criteria.values.iter().cloned().collect();
            if criteria.blank {
                texts.insert(String::new());
            }
            for row in file.range.r0 + 1..=file.range.r1 {
                let (raw, text) = self.value_display(ws, ic_row(row), ic_col(*col));
                let passes = match raw {
                    RawValue::Number(n) => {
                        let by_date = day_of(n).is_some_and(|(y, m, d)| criteria.dates.iter().any(|w| w.0 == y && (w.1 == 0 || w.1 == m) && (w.2 == 0 || w.2 == d)));
                        // Excel compares the value too, not only how it looks.
                        by_date || criteria.values.iter().any(|v| v.parse::<f64>().is_ok_and(|v| v == n))
                    }
                    RawValue::Text(ref t) => criteria.values.iter().any(|v| v.eq_ignore_ascii_case(t)),
                    _ => false,
                };
                if passes {
                    texts.insert(text);
                }
            }
            filter.criteria.insert(*col, texts.into_iter().collect());
        }
        filter
    }
}

/// Year, month and day of a date serial.
pub(super) fn day_of(serial: f64) -> Option<(i32, u32, u32)> {
    if !(1.0..2_958_466.0).contains(&serial) {
        return None;
    }
    let mut days = serial.floor() as i64;
    // Excel has a 29 February 1900 that never was.
    if days < 60 {
        days += 1;
    }
    // Days from 0000-03-01 (Howard Hinnant's `civil_from_days`).
    let z = days - 25_569 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    Some((year as i32, month as u32, day as u32))
}

fn notes(extra: &SheetExtra, base: &Worksheet) -> Vec<((u32, u32), NoteChange)> {
    let old: BTreeMap<(u32, u32), &str> = base.comments.iter().filter_map(|c| Some((super::parse_a1(&c.cell_ref)?, c.text.as_str()))).collect();
    // Notes that are no longer where they were: the same text in another cell is one of them.
    let mut gone: Vec<(&(u32, u32), &str)> = old.iter().filter(|(cell, text)| extra.comments.get(*cell).map(String::as_str) != Some(**text)).map(|(c, t)| (c, *t)).collect();
    let mut out: Vec<_> = extra
        .comments
        .iter()
        .filter(|(cell, text)| old.get(*cell) != Some(&text.as_str()))
        .map(|(cell, text)| match gone.iter().position(|(_, t)| t == text) {
            Some(at) => (*cell, NoteChange::From(*gone.remove(at).0)),
            None => (*cell, NoteChange::Write(text.clone())),
        })
        .collect();
    out.extend(old.keys().filter(|cell| !extra.comments.contains_key(*cell)).map(|cell| (*cell, NoteChange::Remove)));
    out
}

fn chart_changes(extra: &SheetExtra, file: &[&FileChart], sheet: SheetId) -> Vec<ChartChange> {
    let mut out = Vec::new();
    for (position, chart) in file.iter().enumerate() {
        let id = extra.file_charts.get(position);
        let Some(now) = id.and_then(|id| extra.charts.iter().find(|c| c.id == *id)) else {
            out.push(ChartChange::Remove(chart.anchor));
            continue;
        };
        if !extra.edited_charts.contains(&now.id) {
            continue;
        }
        let mut old = chart.spec.draft.clone();
        old.sheet = sheet;
        if old == now.draft {
            continue;
        }
        old.anchor = now.draft.anchor;
        out.push(if old == now.draft { ChartChange::Move(chart.anchor, now.draft.anchor) } else { ChartChange::Replace(chart.anchor, now.clone()) });
    }
    out.extend(extra.charts.iter().filter(|c| !extra.file_charts.contains(&c.id)).cloned().map(ChartChange::Add));
    out
}

fn view(ws: &Worksheet, base: &Worksheet, out: &mut SheetChanges) {
    let ranges = |ws: &Worksheet| -> Vec<CellRange> {
        ws.merged_cells
            .iter()
            .map(|m| CellRange { r0: (m.row - 1) as u32, c0: (m.column - 1) as u32, r1: (m.last_row() - 1) as u32, c1: (m.last_column() - 1) as u32 })
            .collect()
    };
    let (now, old) = (ranges(ws), ranges(base));
    if now.len() != old.len() || now.iter().collect::<HashSet<_>>() != old.iter().collect::<HashSet<_>>() {
        out.merges = Some(now);
    }
    if (ws.frozen_rows, ws.frozen_columns) != (base.frozen_rows, base.frozen_columns) {
        out.frozen = Some((ws.frozen_rows.max(0) as u32, ws.frozen_columns.max(0) as u32));
    }
    if ws.show_grid_lines != base.show_grid_lines {
        out.grid_lines = Some(ws.show_grid_lines);
    }
    if ws.color != base.color {
        out.tab_color = Some(ws.color.clone());
    }
    if ws.state != base.state {
        out.state = Some(match ws.state.to_string().as_str() {
            "visible" => "visible".to_string(),
            other => other.to_string(),
        });
    }
    let place = |(r, c): (i32, i32)| ((r - 1) as u32, (c - 1) as u32);
    for (cell, link) in &ws.links {
        if base.links.get(cell) != Some(link) {
            out.links.push((place(*cell), Some(link.clone())));
        }
    }
    out.links.extend(base.links.keys().filter(|c| !ws.links.contains_key(*c)).map(|c| (place(*c), None)));
    out.links.sort_by_key(|l| l.0);
}

/// The strings of the file and the ones to add.
struct Strings {
    /// How many the file has.
    old: usize,
    /// The ones with formats inside.
    rich: HashSet<usize>,
    /// Indexes by text.
    by_text: HashMap<String, Vec<usize>>,
    /// `(string, column)` of the cells with a formatted string.
    used: HashSet<(usize, i32)>,
    added: Vec<String>,
}

impl Strings {
    fn new(pkg: &Package, base: &Model<'_>) -> Self {
        let (old, rich) = patch::shared_strings(pkg);
        let texts = &base.workbook.shared_strings;
        let mut by_text: HashMap<String, Vec<usize>> = HashMap::with_capacity(old);
        for (i, text) in texts.iter().take(old).enumerate() {
            by_text.entry(text.clone()).or_default().push(i);
        }
        let mut used = HashSet::new();
        if !rich.is_empty() {
            for ws in &base.workbook.worksheets {
                for (_, col, cell) in ws.sheet_data.cells() {
                    if let Cell::SharedString { si, .. } = cell.as_ref() {
                        if rich.contains(&(*si as usize)) {
                            used.insert((*si as usize, col));
                        }
                    }
                }
            }
        }
        Strings { old, rich, by_text, used, added: Vec::new() }
    }

    /// Where a text is, for a cell of column `col`.
    fn index(&mut self, text: &str, col: i32) -> usize {
        if let Some(known) = self.by_text.get(text) {
            // A text that was moved keeps the formats inside it; one that was typed has none.
            let moved = known.iter().find(|i| self.rich.contains(i) && self.used.contains(&(**i, col)));
            if let Some(at) = moved.or_else(|| known.iter().find(|i| !self.rich.contains(i))) {
                return *at;
            }
        }
        let at = self.old + self.added.len();
        self.added.push(text.to_string());
        self.by_text.entry(text.to_string()).or_default().push(at);
        at
    }
}

struct Diff<'a> {
    doc: &'a WorkbookBackend,
    now: &'a Model<'a>,
    base: &'a Model<'a>,
    dates_1904: bool,
    /// Results written in the file, when its formulas moved.
    results: HashMap<(usize, i32, i32), Value>,
    /// Sizes that the file gives to its dynamic arrays, then: the engine works them out again.
    blocks: HashMap<(usize, i32, i32), (i32, i32)>,
    styles: StyleWriter<'a>,
    strings: Strings,
}

/// The results the file has for its formulas.
pub(super) fn file_results(workbook: &Workbook) -> HashMap<(usize, i32, i32), Value> {
    let mut out = HashMap::new();
    for (sheet, ws) in workbook.worksheets.iter().enumerate() {
        for (row, col, cell) in ws.sheet_data.cells().filter(|c| c.2.has_formula()) {
            let value = match raw_value(&cell, &workbook.shared_strings) {
                RawValue::Empty => Value::Empty,
                RawValue::Bool(b) => Value::Bool(b),
                RawValue::Number(n) => Value::Number(n),
                RawValue::Text(t) => Value::Inline(t.into_owned()),
                RawValue::Error(e) => Value::Error(e.to_string()),
            };
            out.insert((sheet, row, col), value);
        }
    }
    out
}

/// The sheet that the file opens on, by its place.
pub(super) fn active_tab(pkg: &Package) -> u32 {
    let text = pkg.view(&pkg.workbook_path());
    let elements = text.as_deref().map(xml::elements).unwrap_or_default();
    elements.iter().find(|e| e.local() == "workbookView").and_then(|v| v.attr("activeTab")?.parse().ok()).unwrap_or(0)
}

fn file_blocks(workbook: &Workbook) -> HashMap<(usize, i32, i32), (i32, i32)> {
    let sheets = workbook.worksheets.iter().enumerate();
    sheets
        .flat_map(|(sheet, ws)| {
            ws.sheet_data.cells().filter_map(move |(row, col, cell)| match cell.as_ref() {
                Cell::ArrayFormula { r, kind: ArrayKind::Dynamic, .. } => Some(((sheet, row, col), *r)),
                _ => None,
            })
        })
        .collect()
}

/// The formulas that give something else here than what the file says, which Excel worked out.
/// What depends on the time or on chance is not compared.
pub(super) fn different_results(in_file: &HashMap<(usize, i32, i32), Value>, model: &Model<'_>) -> Vec<Place> {
    let (mut sure, mut found) = (Vec::new(), Vec::new());
    for (index, ws) in model.workbook.worksheets.iter().enumerate() {
        for (row, col, cell) in ws.sheet_data.cells().filter(|c| c.2.has_formula()) {
            let place = (index, row, col);
            let differs = match (in_file.get(&place), raw_value(&cell, &model.workbook.shared_strings)) {
                (None | Some(Value::Empty), _) => false,
                // The file has no results: it was not made by a spreadsheet program.
                (Some(Value::Error(e)), _) if e == "#ERROR!" => false,
                (Some(Value::Error(_)), now) => !matches!(now, RawValue::Error(_)),
                (Some(_), RawValue::Error(_)) => {
                    sure.push(place);
                    false
                }
                (Some(Value::Number(a)), RawValue::Number(b)) => {
                    let gap = (a - b).abs();
                    gap > a.abs().max(b.abs()).max(1e-3) * 1e-7 && gap != DAYS_1904
                }
                (Some(written), now) => outdated(written, &now),
            };
            if differs {
                found.push(place);
            }
        }
    }
    let changing = volatile::changing(model, &found);
    sure.extend(found.into_iter().filter(|place| !changing.contains(place)));
    sure.sort_unstable();
    sure
}

/// Whether a result of the file is no longer true. The engine does not know every function
/// and rounds the last digits in its own way, so in doubt the one of the file stays: Excel works
/// it out when it opens.
fn outdated(written: &Value, now: &RawValue<'_>) -> bool {
    match (written, now) {
        (Value::Number(a), RawValue::Number(b)) => (a - b).abs() > a.abs().max(b.abs()) * 1e-12,
        (Value::Error(a), RawValue::Error(b)) => *a != b.to_string(),
        (_, RawValue::Error(e)) => e.to_string() == "#REF!",
        (Value::Inline(a), RawValue::Text(b)) => a != b,
        (Value::Bool(a), RawValue::Bool(b)) => a != b,
        (Value::Empty, RawValue::Empty) => false,
        _ => true,
    }
}

/// Width and height of the block of an array formula, and whether the formula chooses them.
type Block = ((i32, i32), bool);

/// The formula of a cell in the engine's own notation, with the size of its block.
fn formula_of(cell: &Cell) -> Option<(i32, Option<Block>)> {
    match cell {
        Cell::CellFormula { f, .. } => Some((*f, None)),
        Cell::ArrayFormula { f, r, kind, .. } => Some((*f, Some((*r, *kind == ArrayKind::Dynamic)))),
        _ => None,
    }
}

fn same_value(a: &RawValue<'_>, b: &RawValue<'_>) -> bool {
    match (a, b) {
        (RawValue::Empty, RawValue::Empty) => true,
        (RawValue::Number(a), RawValue::Number(b)) => a.to_bits() == b.to_bits() || a == b,
        (RawValue::Bool(a), RawValue::Bool(b)) => a == b,
        (RawValue::Error(a), RawValue::Error(b)) => a == b,
        (RawValue::Text(a), RawValue::Text(b)) => a == b,
        _ => false,
    }
}

impl Diff<'_> {
    fn style(&mut self, index: i32) -> u32 {
        self.styles.index(index, &self.now.workbook.styles)
    }

    /// Returns the rows with a cell that was edited, and not only calculated again.
    fn cells(&mut self, sheet: usize, ws: &Worksheet, base: &Worksheet, out: &mut SheetChanges) -> BTreeSet<u32> {
        let mut now = ws.sheet_data.cells().peekable();
        let mut old = base.sheet_data.cells().peekable();
        loop {
            let place = match (now.peek(), old.peek()) {
                (None, None) => break,
                (Some(n), None) => (n.0, n.1),
                (None, Some(o)) => (o.0, o.1),
                (Some(n), Some(o)) => (n.0, n.1).min((o.0, o.1)),
            };
            let cell = now.next_if(|c| (c.0, c.1) == place).map(|c| c.2);
            let was = old.next_if(|c| (c.0, c.1) == place).map(|c| c.2);
            let key = ((place.0 - 1) as u32, (place.1 - 1) as u32);
            match (cell, was) {
                (Some(cell), was) => {
                    if let Some(change) = self.cell(sheet, ws, base, place, &cell, was.as_deref()) {
                        out.cells.insert(key, change);
                    }
                }
                (None, _) => {
                    out.cells.insert(key, CellChange { remove: true, ..CellChange::default() });
                }
            }
        }
        let is_edited = |change: &CellChange| change.remove || change.style.is_some() || !matches!(change.content, None | Some(Content::Result(_)));
        let edited = out.cells.iter().filter(|(_, change)| is_edited(change)).map(|((row, _), _)| *row).collect();
        // The results of the dynamic arrays are in the file as they were before moving, and the
        // engine reads others.
        let blocks: Vec<_> = self.blocks.iter().filter(|(at, _)| at.0 == sheet).map(|(at, size)| (at.1, at.2, *size)).collect();
        for (row, col, (width, height)) in blocks {
            for at in (row..row + height).flat_map(|r| (col..col + width).map(move |c| (r, c))).filter(|at| *at != (row, col)) {
                let change = out.cells.entry(((at.0 - 1) as u32, (at.1 - 1) as u32)).or_default();
                match ws.sheet_data.cell(at.0, at.1) {
                    None => *change = CellChange { remove: true, ..CellChange::default() },
                    Some(cell) if change.content.is_none() && !cell.has_formula() => {
                        let spilled = matches!(cell.as_ref(), Cell::SpillCell { .. });
                        let value = raw_value(&cell, &self.now.workbook.shared_strings);
                        change.content = Some(Content::Constant(self.value(&value, cell.get_style(), (!spilled).then_some(at.1))));
                    }
                    Some(_) => {}
                }
            }
        }
        edited
    }

    fn cell(&mut self, sheet: usize, ws: &Worksheet, base: &Worksheet, at: (i32, i32), cell: &Cell, was: Option<&Cell>) -> Option<CellChange> {
        let style = match was {
            Some(was) if was.get_style() == cell.get_style() => None,
            _ => {
                let new = self.style(cell.get_style());
                (was.map(|w| w.get_style() as u32) != Some(new)).then_some(new)
            }
        };
        let content = self.content(sheet, ws, base, at, cell, was);
        (style.is_some() || content.is_some() || was.is_none()).then_some(CellChange { content, style, remove: false })
    }

    fn content(&mut self, sheet: usize, ws: &Worksheet, base: &Worksheet, at: (i32, i32), cell: &Cell, was: Option<&Cell>) -> Option<Content> {
        let value = raw_value(cell, &self.now.workbook.shared_strings);
        let old = was.map_or(RawValue::Empty, |w| raw_value(w, &self.base.workbook.shared_strings));
        let old_formula = was.and_then(formula_of);
        let Some((f, array)) = formula_of(cell) else {
            if old_formula.is_none() && same_value(&value, &old) {
                return None;
            }
            return Some(Content::Constant(self.value(&value, cell.get_style(), Some(at.1))));
        };
        let text = |ws: &Worksheet, f: i32| ws.shared_formulas.get(f as usize).cloned();
        let node = self.now.parsed_formulas.get(sheet).and_then(|p| p.get(f as usize)).map(|p| p.0.clone());
        let unreadable = matches!(node.as_deref(), Some(Node::ParseErrorKind(_)) | None);
        if let Some((old_f, old_array)) = old_formula {
            let same = text(ws, f) == text(base, old_f) || unreadable;
            // The size of the block counts only for the formulas that choose it.
            // A dynamic array of one cell is the same as no array: the engine cannot tell.
            let block = |a: Option<Block>| a.filter(|a| *a != ((1, 1), true));
            let old_array = old_array.map(|(size, dynamic)| (self.blocks.get(&(sheet, at.0, at.1)).copied().unwrap_or(size), dynamic));
            if same && block(old_array) == block(array) {
                let changed = match self.results.get(&(sheet, at.0, at.1)) {
                    Some(written) => outdated(written, &value),
                    None => !same_value(&value, &old),
                };
                return changed.then(|| Content::Result(self.value(&value, cell.get_style(), None)));
            }
        }
        let place = CellReferenceRC { sheet: ws.name.clone(), row: at.0, column: at.1 };
        let formula = match node.as_deref() {
            Some(Node::ParseErrorKind(error)) => error.formula.clone(),
            Some(node) if array.is_some() => to_excel_array_formula_string(node, &place),
            Some(node) => to_excel_string(node, &place),
            None => text(ws, f).as_ref().and_then(super::formulas::text).unwrap_or_default().to_string(),
        };
        let block = array.map(|((width, height), dynamic)| {
            let (row, col) = ((at.0 - 1) as u32, (at.1 - 1) as u32);
            (CellRange { r0: row, c0: col, r1: row + height.max(1) as u32 - 1, c1: col + width.max(1) as u32 - 1 }, dynamic)
        });
        let value = self.value(&value, cell.get_style(), None);
        let formula = self.doc.with_tables(ws.sheet_id, (at.0 - 1) as u32, (at.1 - 1) as u32, &formula).unwrap_or(formula);
        Some(Content::Formula(Formula { text: formula.trim_start_matches('=').to_string(), array: block }, value))
    }

    /// `col` for a constant: its text goes to the shared strings.
    fn value(&mut self, value: &RawValue<'_>, style: i32, col: Option<i32>) -> Value {
        match value {
            RawValue::Empty => Value::Empty,
            RawValue::Bool(b) => Value::Bool(*b),
            RawValue::Error(e) => Value::Error(e.to_string()),
            RawValue::Number(n) if self.dates_1904 && self.is_date(style) => Value::Number(n - DAYS_1904),
            RawValue::Number(n) => Value::Number(*n),
            RawValue::Text(t) => match col {
                Some(col) => Value::Shared(self.strings.index(t, col)),
                None => Value::Inline(t.to_string()),
            },
        }
    }

    fn is_date(&self, style: i32) -> bool {
        super::style_at(&self.now.workbook.styles, style).is_some_and(|s| is_date_format(&s.num_fmt))
    }

    /// `refit` are the rows with something changed, whose height the file no longer knows.
    fn rows(&mut self, ws: &Worksheet, base: &Worksheet, mut refit: BTreeSet<u32>, out: &mut SheetChanges) {
        let old: HashMap<i32, &Row> = base.rows.iter().map(|r| (r.r, r)).collect();
        let mut seen = HashSet::with_capacity(ws.rows.len());
        for row in &ws.rows {
            seen.insert(row.r);
            let mut change = RowChange::default();
            let was = old.get(&row.r).copied();
            if was == Some(row) {
                continue;
            }
            let height = |r: &Row| (r.height, r.custom_height);
            if was.map(height) != Some(height(row)) && (was.is_some() || row.custom_height) {
                change.height = Some(height(row));
            }
            if was.is_some_and(|w| w.hidden) != row.hidden {
                change.hidden = Some(row.hidden);
            }
            let style = |r: &Row| r.custom_format.then_some(r.s);
            if was.and_then(style) != style(row) {
                change.style = Some(style(row).map(|s| self.style(s)));
                refit.insert((row.r - 1) as u32);
            }
            if change != RowChange::default() {
                out.rows.insert((row.r - 1) as u32, change);
            }
        }
        for row in base.rows.iter().filter(|r| !seen.contains(&r.r)) {
            let change = RowChange { hidden: row.hidden.then_some(false), style: row.custom_format.then_some(None), ..RowChange::default() };
            if change != RowChange::default() {
                out.rows.insert((row.r - 1) as u32, change);
            }
        }
        for row in ws.rows.iter().filter(|r| r.custom_height) {
            refit.remove(&((row.r - 1) as u32));
        }
        for row in refit {
            let change = out.rows.entry(row).or_default();
            (change.height, change.refit) = (None, true);
        }
    }

    fn cols(&mut self, ws: &Worksheet, base: &Worksheet, out: &mut SheetChanges) {
        if ws.cols == base.cols {
            return;
        }
        let edges: BTreeSet<i32> = ws.cols.iter().chain(&base.cols).flat_map(|c| [c.min, c.max + 1]).collect();
        let edges: Vec<i32> = edges.into_iter().collect();
        let find = |cols: &[Col], at: i32| cols.iter().find(|c| c.min <= at && at <= c.max).cloned();
        let default = |at: i32| Col { min: at, max: at, width: DEFAULT_CHARS, custom_width: false, hidden: false, style: None };
        for pair in edges.windows(2) {
            let (first, last) = (pair[0], pair[1] - 1);
            let (now, was) = (find(&ws.cols, first), find(&base.cols, first));
            if now.is_none() && was.is_none() {
                continue;
            }
            let missing = was.is_none();
            let (now, was) = (now.unwrap_or_else(|| default(first)), was.unwrap_or_else(|| default(first)));
            let mut change = ColChange::default();
            if (now.width, now.custom_width) != (was.width, was.custom_width) && (!missing || now.custom_width) {
                change.width = Some((now.width, now.custom_width));
            }
            if now.hidden != was.hidden {
                change.hidden = Some(now.hidden);
            }
            if now.style.unwrap_or(0) != was.style.unwrap_or(0) {
                change.style = Some(self.style(now.style.unwrap_or(0)));
            }
            if change != ColChange::default() {
                out.cols.push(((first - 1) as u32, (last - 1) as u32, change));
            }
        }
    }

    /// The totals of a table that say something else now.
    fn totals(&self, ws: &Worksheet, table: &TableHeader, out: &mut SheetChanges) -> Vec<(usize, Total)> {
        let mut changed = Vec::new();
        let Some(row) = table.totals else { return changed };
        for (i, name) in table.columns.iter().enumerate() {
            let col = table.first_col + i as u32;
            let Some(change) = out.cells.get_mut(&(row, col)) else { continue };
            let total = match &change.content {
                None if change.remove => Total::Nothing,
                None | Some(Content::Result(_)) => continue,
                Some(Content::Constant(Value::Empty)) => Total::Nothing,
                Some(Content::Constant(value)) => {
                    let cell = ws.sheet_data.cell(ic_row(row), ic_col(col));
                    match cell.as_deref().map(|c| raw_value(c, &self.now.workbook.shared_strings)) {
                        Some(RawValue::Text(text)) => Total::Label(text.into_owned()),
                        // A total is a text or a formula. Excel would turn the number into text, and
                        // the formulas that add it up would leave it out.
                        _ => {
                            let text = match value {
                                Value::Number(n) => n.to_string(),
                                Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
                                Value::Error(e) => e.clone(),
                                _ => continue,
                            };
                            change.content = Some(Content::Formula(Formula { text: text.clone(), array: None }, value.clone()));
                            Total::Formula(text, false)
                        }
                    }
                }
                Some(Content::Formula(formula, _)) => match total_function(&formula.text, &table.name, name) {
                    Some(function) => Total::Function(function),
                    None => Total::Formula(formula.text.clone(), formula.array.is_some()),
                },
            };
            changed.push((i, total));
        }
        changed
    }

    /// Excel repairs a file where the headers of a table do not say the names of its columns.
    fn tables(&mut self, ws: &Worksheet, base: &Worksheet, headers: &[TableHeader], out: &mut SheetChanges, doc: &WorkbookBackend) {
        for table in headers {
            let totals = self.totals(ws, table, out);
            if !totals.is_empty() {
                out.tables.push(TableRename { part: table.part.clone(), table: table.name.clone(), columns: Vec::new(), totals });
            }
            let Some(header_row) = table.row else { continue };
            let row = ic_row(header_row);
            let mut names = table.columns.clone();
            let mut renamed = Vec::new();
            for (i, name) in table.columns.iter().enumerate() {
                let col = table.first_col + i as u32;
                let read = |ws: &Worksheet, model: &Model<'_>| {
                    ws.sheet_data.cell(row, ic_col(col)).map(|c| {
                        let text = matches!(c.as_ref(), Cell::SharedString { .. });
                        let empty = raw_value(&c, &model.workbook.shared_strings).is_empty();
                        (text, empty, if let RawValue::Text(t) = raw_value(&c, &model.workbook.shared_strings) { t.into_owned() } else { String::new() })
                    })
                };
                let (is_text, empty, text) = read(ws, self.now).unwrap_or((false, true, String::new()));
                if is_text && text == *name {
                    continue;
                }
                let (was_text, was_empty, old) = read(base, self.base).unwrap_or((false, true, String::new()));
                let agreed = was_text && old == *name;
                // It already disagreed in the file.
                if !agreed && !was_empty && (is_text, empty, &text) == (was_text, was_empty, &old) {
                    continue;
                }
                let wanted = if is_text && !empty { text.clone() } else if empty { name.clone() } else { doc.value_display(ws, row, ic_col(col)).1 };
                let taken = |candidate: &str| names.iter().enumerate().any(|(j, n)| j != i && n.to_lowercase() == candidate.to_lowercase());
                let new = if taken(&wanted) { (2..).map(|n| format!("{wanted}{n}")).find(|c| !taken(c)).unwrap_or_default() } else { wanted };
                if new != text || !is_text {
                    let value = Value::Shared(self.strings.index(&new, ic_col(col)));
                    let change = out.cells.entry((header_row, col)).or_default();
                    change.remove = false;
                    change.content = Some(Content::Constant(value));
                }
                if new != *name {
                    renamed.push((name.clone(), new.clone()));
                    names[i] = new;
                }
            }
            if !renamed.is_empty() {
                out.tables.push(TableRename { part: table.part.clone(), table: table.name.clone(), columns: renamed, totals: Vec::new() });
            }
        }
    }
}

/// The function of a total, when the formula is the one Excel writes for it.
fn total_function(formula: &str, table: &str, column: &str) -> Option<&'static str> {
    let rest = formula.strip_prefix("SUBTOTAL(")?.strip_suffix(')')?;
    let (code, cells) = rest.split_once(',')?;
    let mut group = None;
    let whole = rewrite_tables(cells, |name, columns| {
        group = name.eq_ignore_ascii_case(table).then(|| columns.to_string());
        Some((String::new(), String::new()))
    });
    let asked = group?;
    let name: String = asked.strip_prefix('[')?.strip_suffix(']')?.replace('\'', "");
    if whole.as_deref() != Some("") || name.to_lowercase() != column.replace('\'', "").to_lowercase() {
        return None;
    }
    Some(match code.trim() {
        "101" => "average",
        "102" => "countNums",
        "103" => "count",
        "104" => "max",
        "105" => "min",
        "107" => "stdDev",
        "109" => "sum",
        "110" => "var",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_of_serials() {
        assert_eq!(day_of(1.0), Some((1900, 1, 1)));
        assert_eq!(day_of(59.0), Some((1900, 2, 28)));
        assert_eq!(day_of(61.0), Some((1900, 3, 1)));
        assert_eq!(day_of(46_023.75), Some((2026, 1, 1)));
        assert_eq!(day_of(45_351.0), Some((2024, 2, 29)));
        assert_eq!(day_of(0.0), None);
    }
}
