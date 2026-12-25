//! Autofilter model. IronCalc does not model `<autoFilter>`, so Sheetlight
//! keeps the range and per-column criteria in `SheetExtra` and implements the
//! filtering itself by hiding rows (an IronCalc mutation, so undo works).

use std::collections::HashMap;

use ironcalc_base::autofilters::types::{AutoFilter as EngineFilter, Filter, FilterColumn};
use ironcalc_base::types::Workbook;

use super::display::RawValue;
use super::history::Batch;
use super::ops::{invalid, runs};
use super::queries::{hidden_rows, used_bounds};
use super::{ic_col, ic_row, number_format, AutoFilter, WorkbookBackend};
use crate::engine::types::*;
use crate::engine::visible::Filtered;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::xml;

/// What the engine has as the filter of a sheet where some list is filtered: with it, the rows that
/// are hidden do not count in `SUBTOTAL`. Over one cell, it does not hide rows by itself.
fn filter_mark() -> EngineFilter {
    let nothing = Filter::Custom { and: true, conditions: Vec::new() };
    EngineFilter { range: "A1:A1".to_string(), sort: None, columns: vec![FilterColumn { column: 0, filter: nothing }] }
}

/// Marks the sheets of a file that have something filtered, in the sheet or in a table.
pub(super) fn say_filters(pkg: &Package, workbook: &mut Workbook) {
    let tables: Vec<String> = workbook.tables.values().filter(|t| t.has_filters).map(|t| t.sheet_name.clone()).collect();
    workbook.tables.values_mut().for_each(|t| t.has_filters = false);
    let paths = pkg.worksheets();
    for (index, ws) in workbook.worksheets.iter_mut().enumerate() {
        let filtered = ws.auto_filter.take().is_some_and(|filter| {
            // The engine does not know every kind of criterion.
            !filter.columns.is_empty() || paths.get(index).and_then(|(_, path)| pkg.view(path)).is_some_and(|text| has_criteria(&text))
        });
        if filtered || tables.contains(&ws.name) {
            ws.auto_filter = Some(filter_mark());
        }
    }
}

fn has_criteria(sheet: &str) -> bool {
    let elems = xml::elements_upto(sheet, 1);
    let Some(filter) = elems.iter().find(|e| e.depth == 1 && e.local() == "autoFilter") else { return false };
    let text = filter.text(sheet);
    let inside = xml::elements(text);
    inside.iter().any(|e| e.local() == "filterColumn" && xml::children(&inside, e).next().is_some())
}

impl WorkbookBackend {
    /// Marks the sheets that have something filtered, and only them.
    pub(super) fn tell_filters(&mut self, b: &mut Batch) -> EngineResult<()> {
        let sheets = self.model().workbook.worksheets.iter().enumerate();
        let wrong: Vec<(u32, SheetId, bool)> = sheets
            .map(|(index, ws)| (index as u32, ws.sheet_id, ws.auto_filter.is_some(), self.extra(ws.sheet_id).is_some_and(|e| e.filters().any(AutoFilter::active))))
            .filter(|(_, _, marked, filtered)| marked != filtered)
            .map(|(index, sheet, _, filtered)| (index, sheet, filtered))
            .collect();
        for (index, sheet, filtered) in wrong {
            self.ic(b, |um| if filtered { um.set_auto_filter(index, filter_mark()) } else { um.delete_auto_filter(index) })?;
            b.data(sheet);
        }
        Ok(())
    }

    /// Whether a cell (0-based) holds a non-empty value.
    pub(crate) fn has_value(&self, sheet_index: u32, row: u32, col: u32) -> bool {
        let ws = &self.model().workbook.worksheets[sheet_index as usize];
        match ws.sheet_data.cell(ic_row(row), ic_col(col)) {
            None => false,
            Some(cell) => {
                cell.has_formula()
                    || !super::display::raw_value(&cell, &self.model().workbook.shared_strings).is_empty()
            }
        }
    }

    fn segment_has_value(&self, sheet_index: u32, row: u32, c0: u32, c1: u32) -> bool {
        let ws = &self.model().workbook.worksheets[sheet_index as usize];
        let shared = &self.model().workbook.shared_strings;
        ws.sheet_data
            .cells_in_row_between(ic_row(row), ic_col(c0), ic_col(c1))
            .any(|(_, cell)| cell.has_formula() || !super::display::raw_value(&cell, shared).is_empty())
    }

    /// Excel's "current region": the block of non-empty cells around `range`
    /// bounded by empty rows and columns. Whole rows/columns are clamped to
    /// the used area.
    pub(crate) fn current_region(&self, sheet: SheetId, range: CellRange) -> EngineResult<CellRange> {
        let sheet_index = self.sheet_index(sheet)?;
        let ws = self.worksheet(sheet)?;
        let Some(bounds) = used_bounds(ws) else { return Ok(range) };
        let (last_row, last_col) = ((bounds.r1 - 1) as u32, (bounds.c1 - 1) as u32);
        let mut r = CellRange { r0: range.r0, c0: range.c0, r1: range.r1.min(last_row.max(range.r0)), c1: range.c1.min(last_col.max(range.c0)) };
        if r.r0 != r.r1 || r.c0 != r.c1 {
            return Ok(r);
        }
        // Grow while a bordering row/column segment holds data.
        for _ in 0..100_000 {
            let mut grown = false;
            if r.r0 > 0 && self.segment_has_value(sheet_index, r.r0 - 1, r.c0.saturating_sub(1), (r.c1 + 1).min(last_col.max(r.c1))) {
                r.r0 -= 1;
                grown = true;
            }
            if r.r1 < last_row && self.segment_has_value(sheet_index, r.r1 + 1, r.c0.saturating_sub(1), (r.c1 + 1).min(last_col.max(r.c1))) {
                r.r1 += 1;
                grown = true;
            }
            let rows = r.r0.saturating_sub(1)..=(r.r1 + 1).min(last_row.max(r.r1));
            if r.c0 > 0 && rows.clone().any(|row| self.has_value(sheet_index, row, r.c0 - 1)) {
                r.c0 -= 1;
                grown = true;
            }
            if r.c1 < last_col && rows.clone().any(|row| self.has_value(sheet_index, row, r.c1 + 1)) {
                r.c1 += 1;
                grown = true;
            }
            if !grown {
                break;
            }
        }
        Ok(r)
    }

    pub(crate) fn op_set_auto_filter(&mut self, b: &mut Batch, sheet: SheetId, range: Option<CellRange>) -> EngineResult<()> {
        let sheet_index = self.sheet_index(sheet)?;
        // Removing (or replacing) a filter shows the rows it hid.
        if let Some(old) = self.extra(sheet).and_then(|e| e.filter.clone()) {
            if old.active() {
                self.apply_filter(b, sheet, &old, &AutoFilter::new(old.range))?;
                b.data(sheet);
            }
        }
        let filter = match range {
            None => None,
            Some(range) => {
                let mut region = self.current_region(sheet, range)?;
                if region.r1 == region.r0 {
                    // Header only: include the data below it.
                    while region.r1 + 1 < MAX_ROWS && self.segment_has_value(sheet_index, region.r1 + 1, region.c0, region.c1) {
                        region.r1 += 1;
                    }
                }
                Some(AutoFilter::new(region))
            }
        };
        if let Some(f) = &filter {
            b.select(sheet, vec![f.range]);
        }
        self.extra_mut(sheet).filter = filter;
        b.scope.info.insert(sheet);
        Ok(())
    }

    pub(crate) fn op_filter_column(&mut self, b: &mut Batch, sheet: SheetId, col: u32, criteria: Option<&FilterCriteria>) -> EngineResult<()> {
        let sheet_index = self.sheet_index(sheet)?;
        let Some(mut filter) = self.extra(sheet).and_then(|e| e.filter.clone()) else {
            return Err(invalid("La hoja no tiene filtro."));
        };
        if col < filter.range.c0 || col > filter.range.c1 {
            return Err(invalid("La columna está fuera del filtro."));
        }
        // Data added right below the range joins the filter (Excel reapplies over the region).
        while filter.range.r1 + 1 < MAX_ROWS
            && self.segment_has_value(sheet_index, filter.range.r1 + 1, filter.range.c0, filter.range.c1)
        {
            filter.range.r1 += 1;
        }
        let old = filter.clone();
        set_criteria(&mut filter, col, criteria);
        self.apply_filter(b, sheet, &old, &filter)?;
        self.extra_mut(sheet).filter = Some(filter);
        b.data(sheet);
        b.scope.info.insert(sheet);
        Ok(())
    }

    /// Filters by a column of the table that has its header in `row`.
    pub(crate) fn op_filter_table(&mut self, b: &mut Batch, sheet: SheetId, row: u32, col: u32, criteria: Option<&FilterCriteria>) -> EngineResult<()> {
        let at = self.extra(sheet).and_then(|e| e.table_filters.iter().position(|f| f.has_button(row, col)));
        let Some(at) = at else { return Err(invalid("La tabla no tiene filtro.")) };
        let old = self.extra_mut(sheet).table_filters.remove(at);
        let mut filter = old.clone();
        set_criteria(&mut filter, col, criteria);
        let done = self.apply_filter(b, sheet, &old, &filter);
        self.extra_mut(sheet).table_filters.insert(at, if done.is_ok() { filter } else { old });
        b.data(sheet);
        b.scope.info.insert(sheet);
        done
    }

    /// Puts or removes the filter buttons of the table that a cell is in.
    pub(crate) fn op_set_table_filter(&mut self, b: &mut Batch, sheet: SheetId, row: u32, col: u32, on: bool) -> EngineResult<()> {
        let range = self.table_lists(sheet).into_iter().find(|r| (r.c0..=r.c1).contains(&col) && (r.r0..=r.r1).contains(&row));
        let Some(range) = range else { return Err(invalid("La celda no está en una tabla con encabezados.")) };
        let at = self.extra(sheet).and_then(|e| e.table_filters.iter().position(|f| (f.range.r0, f.range.c0) == (range.r0, range.c0)));
        match (at, on) {
            (None, true) => {
                let data = self.data_of_table(sheet, range);
                self.extra_mut(sheet).table_filters.push(AutoFilter::new(data));
            }
            (Some(at), false) => {
                let old = self.extra_mut(sheet).table_filters.remove(at);
                if old.active() {
                    self.apply_filter(b, sheet, &old, &AutoFilter::new(old.range))?;
                    b.data(sheet);
                }
            }
            _ => {}
        }
        b.scope.info.insert(sheet);
        Ok(())
    }

    /// The tables with a header, whole. Those of a copied sheet are known by their filter only.
    pub(crate) fn table_lists(&self, sheet: SheetId) -> Vec<CellRange> {
        let mut out: Vec<CellRange> = self.meta.tables.iter().filter(|t| t.sheet == sheet && t.header).map(|t| t.range).collect();
        for filter in self.extra(sheet).into_iter().flat_map(|e| &e.table_filters) {
            if !out.iter().any(|r| (r.r0, r.c0) == (filter.range.r0, filter.range.c0)) {
                out.push(filter.range);
            }
        }
        out
    }

    /// From the header to the last row of data.
    fn data_of_table(&self, sheet: SheetId, range: CellRange) -> CellRange {
        let totals = self.meta.tables.iter().any(|t| t.sheet == sheet && t.range == range && t.totals);
        CellRange { r1: range.r1 - u32::from(totals), ..range }
    }

    /// The rows that the filters hide now.
    pub(crate) fn filtered(&self, sheet: SheetId) -> Option<Filtered> {
        let lists: Vec<(u32, u32)> = self.extra(sheet)?.filters().filter(|f| f.active()).map(|f| (f.range.r0, f.range.r1)).collect();
        if lists.is_empty() {
            return None;
        }
        let hidden = hidden_rows(self.worksheet(sheet).ok()?).into_iter().map(|r| (r - 1) as u32);
        let hidden = hidden.filter(|r| lists.iter().any(|(r0, r1)| (r0..=r1).contains(&r))).collect();
        Filtered::new(lists, hidden)
    }

    /// Hides the data rows that fail any criterion and shows the rest, except those a criterion
    /// of a kind Sheetlight does not have was hiding. Of two lists side by side, the
    /// last one filtered decides, as in Excel.
    fn apply_filter(&mut self, b: &mut Batch, sheet: SheetId, old: &AutoFilter, filter: &AutoFilter) -> EngineResult<()> {
        let sheet_index = self.sheet_index(sheet)?;
        if filter.range.r1 <= filter.range.r0 {
            return Ok(());
        }
        let mut hide = Vec::new();
        let mut show = Vec::new();
        {
            let ws = &self.model().workbook.worksheets[sheet_index as usize];
            let currently_hidden = hidden_rows(ws);
            let unknown = filter.unknown();
            for row in filter.range.r0 + 1..=filter.range.r1 {
                let hidden_now = currently_hidden.contains(&ic_row(row));
                let by_others = unknown && hidden_now && self.row_passes(ws, row, old, None);
                let visible = !by_others && self.row_passes(ws, row, filter, None);
                if visible && hidden_now {
                    show.push(row);
                } else if !visible && !hidden_now {
                    hide.push(row);
                }
            }
        }
        for (indices, hidden) in [(hide, true), (show, false)] {
            for (start, end) in runs(&indices) {
                let (s, e) = (ic_row(start), ic_row(end));
                self.ic(b, |um| um.set_rows_hidden(sheet_index, s, e, hidden))?;
            }
        }
        Ok(())
    }

    /// The filters say their values as they are shown: here in the texts of another region, also for
    /// the states that can come back.
    pub(crate) fn change_filter_texts(&mut self, new: number_format::Regional) {
        let mut texts: HashMap<String, String> = HashMap::new();
        for ws in &self.model().workbook.worksheets {
            for filter in self.extra(ws.sheet_id).into_iter().flat_map(|e| e.filters()) {
                for (row, col) in filter.criteria.keys().flat_map(|c| (filter.range.r0 + 1..=filter.range.r1).map(move |r| (r, *c))) {
                    let Some(cell) = ws.sheet_data.cell(ic_row(row), ic_col(col)) else { continue };
                    let value = super::display::raw_value(&cell, &[]);
                    let (old, now) = if let RawValue::Number(n) = value {
                        let code = self.xf_info(cell.get_style()).num_fmt;
                        (super::display::format_number(n, &code).0, number_format::Format::parse(&code, new).number(n, new).0)
                    } else {
                        let shown = |language| super::display::shown_word(&value, language).map(std::borrow::Cow::into_owned);
                        let (Some(old), Some(now)) = (shown(number_format::region().words), shown(new.words)) else { continue };
                        (old, now)
                    };
                    if old != now {
                        texts.insert(old, now);
                    }
                }
            }
        }
        if texts.is_empty() {
            return;
        }
        let change = |meta: &mut super::Meta| {
            let filters = meta.sheets.values_mut().flat_map(|e| e.filter.iter_mut().chain(&mut e.table_filters));
            for value in filters.flat_map(|f| f.criteria.values_mut().flatten()) {
                if let Some(new) = texts.get(value) {
                    value.clone_from(new);
                }
            }
        };
        change(&mut self.meta);
        self.history.metas().for_each(change);
    }

    /// Whether a data row passes every criterion (except `skip_col`).
    fn row_passes(&self, ws: &ironcalc_base::types::Worksheet, row: u32, filter: &AutoFilter, skip_col: Option<u32>) -> bool {
        filter.criteria.iter().all(|(col, values)| {
            if Some(*col) == skip_col {
                return true;
            }
            let (_, text) = self.value_display(ws, ic_row(row), ic_col(*col));
            values.iter().any(|v| v == &text)
        })
    }

    pub(crate) fn filter_values_impl(&self, sheet: SheetId, row: Option<u32>, col: u32, limit: u32) -> EngineResult<Vec<FilterValue>> {
        let ws = self.worksheet(sheet)?;
        // Without a row, the filter of the sheet.
        let filter = self.extra(sheet).and_then(|e| match row {
            Some(row) => e.filters().find(|f| f.has_button(row, col)),
            None => e.filter.as_ref(),
        });
        let Some(filter) = filter else {
            return Ok(Vec::new());
        };
        if col < filter.range.c0 || col > filter.range.c1 {
            return Ok(Vec::new());
        }
        // Distinct values of the rows visible under the *other* columns' criteria.
        let mut counts: HashMap<String, (u64, SortKey)> = HashMap::new();
        for row in filter.range.r0 + 1..=filter.range.r1 {
            if !self.row_passes(ws, row, filter, Some(col)) {
                continue;
            }
            let (raw, text) = self.value_display(ws, ic_row(row), ic_col(col));
            let entry = counts.entry(text).or_insert_with_key(|t| (0, sort_key(&raw, t)));
            entry.0 += 1;
        }
        let criteria = filter.criteria.get(&col);
        let mut out: Vec<(SortKey, FilterValue)> = counts
            .into_iter()
            .map(|(value, (count, key))| {
                let selected = criteria.is_none_or(|values| values.contains(&value));
                (key, FilterValue { value, count, selected })
            })
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(out.into_iter().take(limit as usize).map(|(_, v)| v).collect())
    }
}

fn set_criteria(filter: &mut AutoFilter, col: u32, criteria: Option<&FilterCriteria>) {
    filter.kept.remove(&col);
    match criteria {
        Some(c) => filter.criteria.insert(col, c.values.clone()),
        None => filter.criteria.remove(&col),
    };
}

/// Excel ascending order: numbers, text (case-insensitive), booleans, errors, blanks.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum SortKey {
    Number(f64),
    Text(String),
    Bool(bool),
    Error(String),
    Blank,
}

impl Eq for SortKey {}

impl SortKey {
    fn rank(&self) -> u8 {
        match self {
            SortKey::Number(_) => 0,
            SortKey::Text(_) => 1,
            SortKey::Bool(_) => 2,
            SortKey::Error(_) => 3,
            SortKey::Blank => 4,
        }
    }
}

impl Ord for SortKey {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        match (self, other) {
            (SortKey::Number(a), SortKey::Number(b)) => a.total_cmp(b),
            (SortKey::Text(a), SortKey::Text(b)) | (SortKey::Error(a), SortKey::Error(b)) => a.cmp(b),
            (SortKey::Bool(a), SortKey::Bool(b)) => a.cmp(b),
            _ => self.rank().cmp(&other.rank()),
        }
    }
}

impl PartialOrd for SortKey {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

pub(crate) fn sort_key(raw: &RawValue<'_>, display: &str) -> SortKey {
    match raw {
        RawValue::Empty => SortKey::Blank,
        RawValue::Number(n) => SortKey::Number(*n),
        RawValue::Text(t) if t.is_empty() => SortKey::Blank,
        RawValue::Text(t) => SortKey::Text(fold(t)),
        RawValue::Bool(v) => SortKey::Bool(*v),
        RawValue::Error(_) => SortKey::Error(display.to_string()),
    }
}

/// Case- and accent-insensitive comparison key (Spanish collation, roughly).
pub(crate) fn fold(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            other => other,
        })
        .collect()
}
