//! The lists of a sheet, with the rules of `engine::list`. A table is always a list of its own: what
//! is beside it is not part of it, nor the other way round. Excel does mix them when sorting.

use ironcalc_base::types::{Cell, Style, Worksheet};

use super::display::{raw_value, RawValue};
use super::queries::used_bounds;
use super::{ic_col, ic_row, styles, WorkbookBackend};
use super::fill::is_date_format;
use crate::engine::list::{self, Cells, Kind};
use crate::engine::sums::{self, Addend, Addends};
use crate::engine::types::*;
use crate::xlsx_package::patch::styles::unmark;

struct Sheet<'a> {
    backend: &'a WorkbookBackend,
    ws: &'a Worksheet,
    /// Merged cells with something: all of them count, though only the first one has it.
    merged: Vec<CellRange>,
    tables: Vec<CellRange>,
}

fn holds(r: &CellRange, row: u32, col: u32) -> bool {
    (r.r0..=r.r1).contains(&row) && (r.c0..=r.c1).contains(&col)
}

fn meet(a: &CellRange, b: &CellRange) -> bool {
    a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1
}

impl Cells for Sheet<'_> {
    fn last(&self) -> Option<(u32, u32)> {
        let used = used_bounds(self.ws)?;
        let last = ((used.r1 - 1) as u32, (used.c1 - 1) as u32);
        Some(self.merged.iter().fold(last, |(row, col), m| (row.max(m.r1), col.max(m.c1))))
    }

    fn row_has(&self, row: u32, c0: u32, c1: u32) -> bool {
        let free = |col: u32| !self.tables.iter().any(|t| holds(t, row, col));
        // A formula that gives nothing, or a lone apostrophe, is something.
        self.ws.sheet_data.cells_in_row_between(ic_row(row), ic_col(c0), ic_col(c1)).any(|(col, cell)| !matches!(&*cell, Cell::EmptyCell { .. }) && free((col - 1) as u32))
            || self.merged.iter().any(|m| (m.r0..=m.r1).contains(&row) && m.c0 <= c1 && c0 <= m.c1 && free(m.c0))
    }

    fn kind(&self, row: u32, col: u32) -> Kind {
        let Some(cell) = self.ws.sheet_data.cell(ic_row(row), ic_col(col)) else { return Kind::Blank };
        match raw_value(&cell, &self.backend.model().workbook.shared_strings) {
            _ if matches!(&*cell, Cell::EmptyCell { .. }) => Kind::Blank,
            RawValue::Number(_) => Kind::Number,
            RawValue::Bool(_) => Kind::Bool,
            RawValue::Error(_) => Kind::Error,
            RawValue::Text(text) => Kind::of_text(&text),
            RawValue::Empty => Kind::Text,
        }
    }

    fn same_look(&self, one: CellAddress, other: CellAddress) -> bool {
        let look = |at: CellAddress| -> Option<Style> {
            let index = self.ws.sheet_data.cell(ic_row(at.row), ic_col(at.col)).map_or(0, |cell| cell.get_style());
            let mut style = styles::style_at(&self.backend.model().workbook.styles, index)?;
            unmark(&mut style);
            style.quote_prefix = false;
            Some(style)
        };
        look(one) == look(other)
    }
}

impl Addends for Sheet<'_> {
    fn last(&self) -> Option<(u32, u32)> {
        Cells::last(self)
    }

    fn has(&self, row: u32, col: u32) -> bool {
        Cells::has(self, row, col)
    }

    fn addend(&self, row: u32, col: u32) -> Addend {
        match self.kind(row, col) {
            Kind::Blank | Kind::Text | Kind::Capitals => return Addend::Gap,
            Kind::Bool | Kind::Error => return Addend::Other,
            Kind::Number => {}
        }
        let Some(cell) = self.ws.sheet_data.cell(ic_row(row), ic_col(col)) else { return Addend::Gap };
        if is_date_format(&self.backend.xf_info(cell.get_style()).num_fmt) {
            return Addend::Other;
        }
        let formula = cell.has_formula().then(|| self.backend.sheet_index(self.ws.sheet_id).map(|i| self.backend.cell_input(i, self.ws, ic_row(row), ic_col(col))));
        match formula {
            Some(Ok(text)) if text.starts_with("=SUM(") || text.starts_with("=SUBTOTAL(") => Addend::Total,
            _ => Addend::Number,
        }
    }

    fn filtered(&self) -> bool {
        self.backend.extra(self.ws.sheet_id).is_some_and(|e| e.filter.iter().chain(&e.table_filters).any(|f| !f.filtered_cols().is_empty()))
    }
}

impl WorkbookBackend {
    pub(crate) fn sums_of(&self, sheet: SheetId, range: CellRange) -> EngineResult<SumProposal> {
        let cells = self.cells_of(sheet, Vec::new())?;
        // Merged cells are one.
        let merged = cells.ws.merged_cell_containing(ic_row(range.r0), ic_col(range.c0));
        let one = merged.is_some_and(|m| (m.last_row(), m.last_column()) == (ic_row(range.r1), ic_col(range.c1)));
        Ok(sums::sums(&cells, if one { CellRange { r1: range.r0, c1: range.c0, ..range } } else { range }))
    }

    fn cells_of(&self, sheet: SheetId, tables: Vec<CellRange>) -> EngineResult<Sheet<'_>> {
        let ws = self.worksheet(sheet)?;
        let has = |row: i32, col: i32| ws.sheet_data.cell(row, col).is_some_and(|cell| !matches!(&*cell, Cell::EmptyCell { .. }));
        let merged = ws.merged_cells.iter().filter(|m| has(m.row, m.column)).map(|m| CellRange {
            r0: (m.row - 1) as u32,
            c0: (m.column - 1) as u32,
            r1: (m.last_row() - 1) as u32,
            c1: (m.last_column() - 1) as u32,
        });
        Ok(Sheet { backend: self, ws, merged: merged.collect(), tables })
    }

    /// The tables of a sheet, whole, and whether they have a header.
    fn all_tables(&self, sheet: SheetId) -> Vec<(CellRange, bool, bool)> {
        let mut out: Vec<_> = self.meta.tables.iter().filter(|t| t.sheet == sheet).map(|t| (t.range, t.header, t.totals)).collect();
        for range in self.table_lists(sheet) {
            if !out.iter().any(|(r, ..)| (r.r0, r.c0) == (range.r0, range.c0)) {
                out.push((range, true, false));
            }
        }
        out
    }

    /// The table that has all of a range.
    fn table_of(&self, sheet: SheetId, range: CellRange) -> Option<ListInfo> {
        let tables = self.all_tables(sheet);
        let (table, header, totals) = tables.into_iter().find(|(t, ..)| holds(t, range.r0, range.c0) && holds(t, range.r1, range.c1))?;
        let range = CellRange { r1: table.r1 - u32::from(totals), ..table };
        Some(ListInfo { range, header_rows: u32::from(header), sure: true, table: true, wider: None })
    }

    pub(crate) fn list_of(&self, sheet: SheetId, range: CellRange) -> EngineResult<Option<ListInfo>> {
        if let Some(table) = self.table_of(sheet, range) {
            return Ok(Some(table));
        }
        let tables: Vec<CellRange> = self.all_tables(sheet).into_iter().map(|(range, ..)| range).collect();
        if (range.r0, range.c0) == (range.r1, range.c1) {
            let cells = self.cells_of(sheet, tables)?;
            return Ok(list::around(&cells, range).map(|range| list::info(&cells, list::trimmed(&cells, range))));
        }
        let Some(mut found) = list::several(&self.cells_of(sheet, Vec::new())?, range) else { return Ok(None) };
        // Beside the cells, a table is a list of its own. Those that they take a part of come whole.
        let cells = self.cells_of(sheet, tables.clone())?;
        let mut whole = found.range;
        loop {
            let grown = tables.iter().filter(|t| meet(t, &whole)).fold(list::around(&cells, whole).unwrap_or(whole), |w, t| CellRange {
                r0: w.r0.min(t.r0),
                c0: w.c0.min(t.c0),
                r1: w.r1.max(t.r1),
                c1: w.c1.max(t.c1),
            });
            if grown == whole {
                break;
            }
            whole = grown;
        }
        found.wider = (whole.c0 < found.range.c0 || whole.c1 > found.range.c1).then_some(whole);
        Ok(Some(found))
    }

    /// The cells to sort: a cell stands for the list around it, from its last header.
    pub(crate) fn sort_range(&self, sheet: SheetId, range: CellRange) -> EngineResult<CellRange> {
        let one = (range.r0, range.c0) == (range.r1, range.c1);
        Ok(match self.list_of(sheet, range)? {
            Some(list) if one => CellRange { r0: list.range.r0 + list.header_rows.max(1) - 1, ..list.range },
            Some(list) if !list.table => list.range,
            _ => range,
        })
    }

    /// Whether moving these cells by rows would take a part of the rows of a table away from the rest.
    pub(crate) fn splits_table(&self, sheet: SheetId, range: CellRange) -> bool {
        self.all_tables(sheet).iter().any(|(t, ..)| meet(t, &range) && (range.c0 > t.c0 || range.c1 < t.c1))
    }

    /// The cells that a filter takes, from the row of its buttons.
    pub(crate) fn filter_range(&self, sheet: SheetId, range: CellRange) -> EngineResult<CellRange> {
        let Some(list) = self.list_of(sheet, range)? else { return Ok(range) };
        if (range.r0, range.c0) != (range.r1, range.c1) || list.table {
            return Ok(list.range);
        }
        Ok(list::for_filter(&list))
    }
}
