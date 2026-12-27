//! `EngineOp` dispatch and the write primitives shared by the ops.

use ironcalc_base::expressions::parser::Node;
use ironcalc_base::types::{Cell, Link, Style};

use super::copied_rules::{From, How};
use super::display::{parse_canonical, Parsed, RawValue};
use super::history::Batch;
use super::queries::used_bounds;
use super::styles::{self, apply_patch, patch_to_paths};
use super::units::{px_to_ic_col, px_to_ic_row, DEFAULT_ROW_PX};
use super::{area, full_cols, full_rows, ic_col, ic_row, norm, AutoFilter, WorkbookBackend};
use crate::engine::types::*;
use crate::engine::visible::only_visible;
use crate::xlsx_package::patch::refs::Part;
use crate::xlsx_package::patch::Shift;

pub(crate) fn invalid(message: &str) -> EngineError {
    EngineError::new(EngineErrorCode::InvalidOp, message)
}

/// Contiguous runs of sorted, deduplicated indices.
pub(crate) fn runs(indices: &[u32]) -> Vec<(u32, u32)> {
    let mut sorted: Vec<u32> = indices.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let mut out: Vec<(u32, u32)> = Vec::new();
    for i in sorted {
        match out.last_mut() {
            Some((_, end)) if *end + 1 == i => *end = i,
            _ => out.push((i, i)),
        }
    }
    out
}

/// As the file will have it, see `Rewriter::move_anchor`.
fn move_picture(picture: &mut PictureSpec, shift: &Shift) {
    if picture.follows == Follows::Nothing {
        return;
    }
    let edge = |at: u32| {
        if at < shift.index {
            (at, true)
        } else if shift.insert {
            (at + shift.count, true)
        } else if at < shift.index + shift.count {
            (shift.index, false)
        } else {
            (at - shift.count, true)
        }
    };
    let ChartAnchor { from, to } = &mut picture.anchor;
    let sides = if shift.axis == Axis::Row { [(&mut from.row, &mut from.dy), (&mut to.row, &mut to.dy)] } else { [(&mut from.col, &mut from.dx), (&mut to.col, &mut to.dx)] };
    let [(first, first_gap), (last, last_gap)] = sides;
    let (start, alive) = edge(*first);
    let (end, end_alive) = if picture.follows == Follows::Both { edge(*last) } else { ((*last + start).saturating_sub(*first), true) };
    if !alive {
        *first_gap = 0.0;
    }
    if !end_alive {
        *last_gap = 0.0;
    }
    (*first, *last) = (start, end);
}

fn grow(bounds: &mut Option<CellRange>, cell: &CellInput) {
    let r = bounds.unwrap_or(CellRange { r0: cell.row, c0: cell.col, r1: cell.row, c1: cell.col });
    *bounds = Some(CellRange { r0: r.r0.min(cell.row), c0: r.c0.min(cell.col), r1: r.r1.max(cell.row), c1: r.c1.max(cell.col) });
}

impl WorkbookBackend {
    /// An operation on the rows that a filter leaves in sight.
    pub(crate) fn apply_visible(&mut self, op: &EngineOp, b: &mut Batch) -> EngineResult<()> {
        let Some(ops) = only_visible(op, |sheet| self.filtered(sheet))? else { return self.apply_op(op, b) };
        ops.iter().try_for_each(|op| self.apply_op(op, b))
    }

    pub(crate) fn apply_op(&mut self, op: &EngineOp, b: &mut Batch) -> EngineResult<()> {
        match op {
            EngineOp::SetCells { sheet, cells } => {
                self.op_set_cells(b, *sheet, cells)?;
                let mut bounds = None;
                cells.iter().for_each(|c| grow(&mut bounds, c));
                bounds.map_or(Ok(()), |range| self.grow_tables(b, *sheet, range, false))
            }
            EngineOp::Clear { sheet, ranges, what } => self.op_clear(b, *sheet, ranges, *what),
            EngineOp::Fill { sheet, source, target, copy } => {
                self.op_fill(b, *sheet, norm(*source), norm(*target), *copy)?;
                self.grow_tables(b, *sheet, norm(*target), true)
            }
            EngineOp::Paste { sheet, target, source, mode } => {
                self.op_paste(b, *sheet, norm(*target), source, *mode)?;
                let written = b.selection.as_ref().filter(|s| s.sheet == *sheet).and_then(|s| s.ranges.first().copied());
                written.map_or(Ok(()), |range| self.grow_tables(b, *sheet, range, true))
            }
            EngineOp::Sort { sheet, range, keys, has_header } => self.op_sort(b, *sheet, norm(*range), keys, *has_header),
            EngineOp::Replace { query, replacement, all, at } => self.op_replace(b, query, replacement, *all, at.as_ref()),
            EngineOp::SetComment { sheet, row, col, text } => self.op_set_comment(b, *sheet, *row, *col, text.as_deref()),
            EngineOp::SetHyperlink { sheet, row, col, url } => self.op_set_hyperlink(b, *sheet, *row, *col, url.as_deref()),
            EngineOp::SetStyle { sheet, ranges, patch } => self.op_set_style(b, *sheet, ranges, patch),
            EngineOp::SetBorders { sheet, ranges, preset, style, color } => {
                self.op_set_borders(b, *sheet, ranges, *preset, *style, color)
            }
            EngineOp::CopyFormat { sheet, source, targets } => self.op_copy_format(b, *sheet, norm(*source), targets),
            EngineOp::Merge { sheet, range, mode } => self.op_merge(b, *sheet, norm(*range), *mode),
            EngineOp::Unmerge { sheet, ranges } => self.op_unmerge(b, *sheet, ranges),
            EngineOp::InsertRows { sheet, index, count } => self.op_insert_delete(b, *sheet, Axis::Row, true, *index, *count),
            EngineOp::DeleteRows { sheet, index, count } => self.op_insert_delete(b, *sheet, Axis::Row, false, *index, *count),
            EngineOp::InsertCols { sheet, index, count } => self.op_insert_delete(b, *sheet, Axis::Col, true, *index, *count),
            EngineOp::DeleteCols { sheet, index, count } => self.op_insert_delete(b, *sheet, Axis::Col, false, *index, *count),
            EngineOp::InsertCells { sheet, range, shift } => self.op_shift_cells(b, *sheet, norm(*range), *shift, true),
            EngineOp::DeleteCells { sheet, range, shift } => self.op_shift_cells(b, *sheet, norm(*range), *shift, false),
            EngineOp::SetRowHeights { sheet, rows, size } => self.op_sizes(b, *sheet, Axis::Row, rows, *size),
            EngineOp::FitColumn { sheet, col, size } => self.op_sizes(b, *sheet, Axis::Col, &[*col], Some(*size)),
            EngineOp::SetColWidths { sheet, cols, size } => self.op_sizes(b, *sheet, Axis::Col, cols, *size),
            EngineOp::SetHidden { sheet, axis, indices, hidden } => self.op_hidden(b, *sheet, *axis, indices, *hidden),
            EngineOp::SetFrozen { sheet, rows, cols } => self.op_frozen(b, *sheet, *rows, *cols),
            EngineOp::SetShowGridLines { sheet, show } => {
                let index = self.sheet_index(*sheet)?;
                self.ic(b, |um| um.set_show_grid_lines(index, *show))?;
                b.scope.info.insert(*sheet);
                Ok(())
            }
            EngineOp::AddSheet { name, index } => self.op_add_sheet(b, name.as_deref(), *index),
            EngineOp::DeleteSheet { sheet } => self.op_delete_sheet(b, *sheet),
            EngineOp::RenameSheet { sheet, name } => self.op_rename_sheet(b, *sheet, name),
            EngineOp::MoveSheet { sheet, index } => self.op_move_sheet(b, *sheet, *index),
            EngineOp::DuplicateSheet { sheet } => self.op_duplicate_sheet(b, *sheet),
            EngineOp::SetSheetHidden { sheet, hidden } => self.op_sheet_hidden(b, *sheet, *hidden),
            EngineOp::SetSheetColor { sheet, color } => self.op_sheet_color(b, *sheet, color.as_deref()),
            EngineOp::SetActiveSheet { sheet } => {
                self.sheet_index(*sheet)?;
                b.active = Some(*sheet);
                Ok(())
            }
            EngineOp::SetAutoFilter { sheet, range } => self.op_set_auto_filter(b, *sheet, range.map(norm)),
            EngineOp::FilterColumn { sheet, col, criteria } => self.op_filter_column(b, *sheet, *col, criteria.as_ref()),
            EngineOp::SetTableFilter { sheet, row, col, on } => self.op_set_table_filter(b, *sheet, *row, *col, *on),
            EngineOp::FilterTable { sheet, row, col, criteria } => self.op_filter_table(b, *sheet, *row, *col, criteria.as_ref()),
            EngineOp::AddChart { chart } => self.op_add_chart(b, chart),
            EngineOp::UpdateChart { chart } => self.op_update_chart(b, chart),
            EngineOp::AddFormatRule { sheet, .. } | EngineOp::ChangeFormatRule { sheet, .. } | EngineOp::DeleteFormatRules { sheet, .. } | EngineOp::MoveFormatRule { sheet, .. } => {
                self.op_format_rules(b, *sheet, op)
            }
            EngineOp::DeleteChart { sheet, id } => self.op_delete_chart(b, *sheet, *id),
        }
    }

    // ----- primitives --------------------------------------------------------

    /// Whether IronCalc would read `text` as something other than plain text
    /// (number, date, percent, currency, boolean, error, formula).
    pub(crate) fn text_needs_quote(&self, text: &str) -> bool {
        // No number or date is that long, and the engine reads some texts as formulas.
        if text.len() > 8192 {
            return true;
        }
        let trimmed = text.trim_start();
        let Some(first) = trimmed.chars().next() else { return false };
        let suspicious = first.is_ascii_digit()
            || "+-=.,$€(#%".contains(first)
            || trimmed.eq_ignore_ascii_case("true")
            || trimmed.eq_ignore_ascii_case("false")
            || trimmed.ends_with('%')
            || trimmed.ends_with('€')
            || trimmed.ends_with('$');
        if !suspicious {
            return false;
        }
        let mut scratch = self.scratch.borrow_mut();
        if scratch.set_user_input(0, 1, 1, text.to_string()).is_err() {
            return true;
        }
        let plain = match scratch.workbook.worksheets[0].cell(1, 1).as_deref() {
            Some(Cell::SharedString { s, .. }) => super::styles::style_at(&scratch.workbook.styles, *s).map(|st| !st.quote_prefix).unwrap_or(false),
            _ => false,
        };
        let _ = scratch.set_user_input(0, 1, 1, String::new());
        !plain
    }

    /// Canonical contract input → what to pass to IronCalc's `set_user_input`.
    pub(crate) fn ic_input(&self, input: &str) -> String {
        match parse_canonical(input) {
            Parsed::Empty => String::new(),
            Parsed::Formula(f) => f.to_string(),
            Parsed::Number(n) => plain_number(n),
            Parsed::Bool(true) => "TRUE".to_string(),
            Parsed::Bool(false) => "FALSE".to_string(),
            Parsed::Error(e) => e.to_ascii_uppercase(),
            Parsed::Text { text, forced } => {
                if forced || self.text_needs_quote(text) {
                    format!("'{text}")
                } else {
                    text.to_string()
                }
            }
        }
    }

    /// What to type in IronCalc to have a value again exactly as it is.
    pub(crate) fn retype(&self, value: &RawValue<'_>) -> String {
        match value {
            RawValue::Empty => String::new(),
            RawValue::Number(n) => plain_number(*n),
            RawValue::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
            RawValue::Error(e) => e.to_string(),
            RawValue::Text(t) if t.is_empty() || t.starts_with('\'') || self.text_needs_quote(t) => format!("'{t}"),
            RawValue::Text(t) => t.to_string(),
        }
    }

    /// Writes one cell (1-based) from a canonical input; rejects broken formulas.
    pub(crate) fn write_input(&mut self, b: &mut Batch, sheet_index: u32, row: i32, col: i32, input: &str) -> EngineResult<()> {
        if !input.is_empty() && !input.starts_with('\'') {
            let style = self.model().get_style_for_cell(sheet_index, row, col).map_err(super::ic_error)?;
            if style.num_fmt == "@" {
                // Everything typed in a cell with the format of texts is a text.
                self.ic(b, |um| um.set_user_input(sheet_index, row, col, &format!("'{input}")))?;
                let one = CellRange { r0: (row - 1) as u32, c0: (col - 1) as u32, r1: (row - 1) as u32, c1: (col - 1) as u32 };
                return self.write_styles(b, sheet_index, one, |_, _, s| {
                    s.quote_prefix = style.quote_prefix;
                    Ok(())
                }).map(|_| ());
            }
        }
        let mut value = self.ic_input(input);
        let is_formula = value.starts_with('=');
        let before = if is_formula { self.xf_info(self.model().get_cell_style_index(sheet_index, row, col).map_err(super::ic_error)?).num_fmt } else { String::new() };
        let mut names_tables = false;
        if is_formula {
            crate::xlsx_package::limits::check_typed(&value)?;
            let sheet = self.sheet_id_at(sheet_index).unwrap_or(0);
            if let Some(new) = super::formulas::Constants::of(&self.model().workbook, sheet).put_in(&value) {
                value = new;
            }
            if let Some(new) = super::tables::canonical(&value, &self.meta.tables, self.table_at(sheet, row, col).as_deref()) {
                value = new;
            }
            // The engine knows the tables only as they were in the file.
            let (r, c) = ((row - 1) as u32, (col - 1) as u32);
            if let Some(cells) = self.without_tables(&value, &self.meta.tables, sheet, r) {
                self.set_named(sheet, r, c, std::mem::replace(&mut value, cells).into());
                names_tables = true;
            }
        }
        self.ic(b, |um| um.set_user_input(sheet_index, row, col, &value))?;
        if is_formula && value.to_lowercase().contains("[#this row]") {
            let written = self.model().get_cell_formula(sheet_index, row, col).ok().flatten();
            if let Some(relative) = written.and_then(|f| super::formulas::relative_a1(&f, row)) {
                self.ic(b, |um| um.set_user_input(sheet_index, row, col, &relative))?;
            }
        }
        if is_formula && self.has_parse_error(sheet_index, row, col) {
            return Err(EngineError::new(EngineErrorCode::InvalidFormula, "Hay un problema con esta fórmula."));
        }
        if is_formula {
            // The engine gives formats of its own, also to a cell that has one.
            let format = if !before.eq_ignore_ascii_case("general") {
                before
            } else if names_tables {
                "general".to_string()
            } else {
                super::auto_format::of(self.model(), sheet_index, row, col).unwrap_or(before)
            };
            let now = self.xf_info(self.model().get_cell_style_index(sheet_index, row, col).map_err(super::ic_error)?).num_fmt;
            if now != format {
                let one = CellRange { r0: (row - 1) as u32, c0: (col - 1) as u32, r1: (row - 1) as u32, c1: (col - 1) as u32 };
                self.ic(b, |um| um.update_range_style(&area(sheet_index, &one), "num_fmt", &format))?;
            }
        }
        Ok(())
    }

    /// The table a cell is in.
    pub(super) fn table_at(&self, sheet: SheetId, row: i32, col: i32) -> Option<String> {
        let (row, col) = ((row - 1) as u32, (col - 1) as u32);
        let holds = |r: &CellRange| (r.r0..=r.r1).contains(&row) && (r.c0..=r.c1).contains(&col);
        self.meta.tables.iter().find(|t| t.sheet == sheet && holds(&t.range)).map(|t| t.name.clone())
    }

    /// Writes an IronCalc-ready input (already shifted / quoted).
    pub(crate) fn write_raw(&mut self, b: &mut Batch, sheet_index: u32, row: i32, col: i32, value: &str) -> EngineResult<()> {
        self.ic(b, |um| um.set_user_input(sheet_index, row, col, value))
    }

    fn has_parse_error(&self, sheet_index: u32, row: i32, col: i32) -> bool {
        let model = self.model();
        let Some(index) = model.workbook.worksheets[sheet_index as usize].cell(row, col).and_then(|c| c.get_formula()) else {
            return false;
        };
        model
            .parsed_formulas
            .get(sheet_index as usize)
            .and_then(|f| f.get(index as usize))
            .is_some_and(|(node, _)| matches!(**node, Node::ParseErrorKind { .. }))
    }

    /// Selects a range on a sheet (IronCalc paste/style APIs act on the selection).
    pub(crate) fn select(&mut self, sheet_index: u32, range: CellRange) -> EngineResult<()> {
        let um = &mut self.um;
        um.set_selected_sheet(sheet_index).map_err(super::ic_error)?;
        um.set_selected_cell(ic_row(range.r0), ic_col(range.c0)).map_err(super::ic_error)?;
        // From a cell covered by a merged one, the engine goes to the corner of that one.
        let [row, col, ..] = um.get_selected_view().range;
        um.set_selected_range(ic_row(range.r0).min(row), ic_col(range.c0).min(col), ic_row(range.r1), ic_col(range.c1))
            .map_err(super::ic_error)
    }

    /// Rewrites the full style of every cell of `range` (grown over merged
    /// cells) as one IronCalc step. `f(row, col, style)` gets 0-based coords.
    pub(crate) fn write_styles(
        &mut self,
        b: &mut Batch,
        sheet_index: u32,
        range: CellRange,
        mut f: impl FnMut(u32, u32, &mut Style) -> EngineResult<()>,
    ) -> EngineResult<CellRange> {
        self.select(sheet_index, range)?;
        let [r0, c0, r1, c1] = self.um.get_selected_view().range;
        let mut matrix = Vec::with_capacity((r1 - r0 + 1) as usize);
        {
            let model = self.model();
            for row in r0..=r1 {
                let mut line = Vec::with_capacity((c1 - c0 + 1) as usize);
                for col in c0..=c1 {
                    let mut style = model.get_style_for_cell(sheet_index, row, col).map_err(super::ic_error)?;
                    f((row - 1) as u32, (col - 1) as u32, &mut style)?;
                    line.push(style);
                }
                matrix.push(line);
            }
        }
        self.ic(b, |um| um.on_paste_styles(&matrix))?;
        Ok(CellRange { r0: (r0 - 1) as u32, c0: (c0 - 1) as u32, r1: (r1 - 1) as u32, c1: (c1 - 1) as u32 })
    }

    /// Clamps a range to the used area of a sheet (for content operations on
    /// whole rows/columns). `None` when nothing is used there.
    pub(crate) fn clamp_to_used(&self, sheet: SheetId, range: CellRange) -> EngineResult<Option<CellRange>> {
        let ws = self.worksheet(sheet)?;
        let Some(bounds) = used_bounds(ws) else { return Ok(None) };
        let r1 = range.r1.min((bounds.r1 - 1) as u32);
        let c1 = range.c1.min((bounds.c1 - 1) as u32);
        if r1 < range.r0 || c1 < range.c0 {
            return Ok(None);
        }
        Ok(Some(CellRange { r0: range.r0, c0: range.c0, r1, c1 }))
    }

    // ----- cells ---------------------------------------------------------------

    /// A plain number typed as a date in a file that counts from 1904, as the engine counts. A date
    /// typed comes already so, and is always from 1904 on.
    fn number_as_date(&self, index: u32, cell: &CellInput) -> Option<String> {
        if !self.meta.dates_1904 {
            return None;
        }
        let Parsed::Number(n) = parse_canonical(&cell.input) else { return None };
        let own = || self.model().get_style_for_cell(index, ic_row(cell.row), ic_col(cell.col)).map(|s| s.num_fmt).unwrap_or_default();
        let format = cell.num_fmt.clone().unwrap_or_else(own);
        let days = super::save::DAYS_1904;
        (n < days && super::fill::is_date_format(&format)).then(|| plain_number(n + days))
    }

    fn op_set_cells(&mut self, b: &mut Batch, sheet: SheetId, cells: &[CellInput]) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let mut bounds: Option<CellRange> = None;
        for cell in cells {
            if cell.row >= MAX_ROWS || cell.col >= MAX_COLS {
                return Err(invalid("La celda está fuera de la hoja."));
            }
            let (row, col) = (ic_row(cell.row), ic_col(cell.col));
            if let Some(typed) = cell.typed.as_deref().filter(|t| !t.is_empty()) {
                if self.model().get_style_for_cell(index, row, col).is_ok_and(|s| s.num_fmt == "@") {
                    self.write_input(b, index, row, col, typed)?;
                    grow(&mut bounds, cell);
                    b.affected += 1;
                    continue;
                }
            }
            let moved = self.number_as_date(index, cell);
            self.write_input(b, index, row, col, moved.as_deref().unwrap_or(&cell.input))?;
            if cell.input.starts_with('=') {
                for name in super::doubtful::functions(&cell.input) {
                    if !b.doubtful.contains(&name) {
                        b.doubtful.push(name);
                    }
                }
            }
            if let Some(fmt) = &cell.num_fmt {
                let one = CellRange { r0: cell.row, c0: cell.col, r1: cell.row, c1: cell.col };
                let fmt = styles::normalize_num_fmt(fmt);
                self.ic(b, |um| um.update_range_style(&area(index, &one), "num_fmt", &fmt))?;
            }
            grow(&mut bounds, cell);
            b.affected += 1;
        }
        if let Some(range) = bounds {
            b.cells(sheet, range);
            b.select(sheet, vec![range]);
        }
        Ok(())
    }

    fn op_clear(&mut self, b: &mut Batch, sheet: SheetId, ranges: &[CellRange], what: ClearWhat) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        for range in ranges {
            let range = norm(*range);
            let whole = full_cols(&range) || full_rows(&range);
            match what {
                ClearWhat::Contents | ClearWhat::All => {
                    if let Some(used) = self.clamp_to_used(sheet, range)? {
                        if what == ClearWhat::All && !whole {
                            self.ic(b, |um| um.range_clear_all(&area(index, &used)))?;
                        } else {
                            self.ic(b, |um| um.range_clear_contents(&area(index, &used)))?;
                        }
                        b.affected += u64::from(used.r1 - used.r0 + 1) * u64::from(used.c1 - used.c0 + 1);
                    }
                    if what == ClearWhat::All {
                        if whole {
                            self.ic(b, |um| um.range_clear_formatting(&area(index, &range)))?;
                        }
                        self.extra_mut(sheet).comments.retain(|(r, c), _| !range.contains(*r, *c));
                        b.data(sheet);
                    }
                }
                ClearWhat::Formats => {
                    let target = if whole { range } else { self.clamp_styles(sheet, range)? };
                    self.ic(b, |um| um.range_clear_formatting(&area(index, &target)))?;
                }
                ClearWhat::Comments => {
                    self.extra_mut(sheet).comments.retain(|(r, c), _| !range.contains(*r, *c));
                }
                ClearWhat::Hyperlinks => {
                    let links: Vec<(i32, i32)> = self
                        .worksheet(sheet)?
                        .links
                        .keys()
                        .copied()
                        .filter(|(r, c)| range.contains((*r - 1) as u32, (*c - 1) as u32))
                        .collect();
                    for (r, c) in links {
                        self.ic(b, |um| um.delete_cell_link(index, r, c))?;
                    }
                }
            }
            if matches!(what, ClearWhat::Formats | ClearWhat::All) {
                self.copy_rules(b, sheet, &[range], &From::Nowhere, How { all: what == ClearWhat::All, ..How::default() })?;
            }
            match (what, whole) {
                (ClearWhat::Contents | ClearWhat::All, true) => b.data(sheet),
                (ClearWhat::Contents | ClearWhat::All, false) => b.cells(sheet, range),
                (_, true) => {
                    b.scope.data.insert(sheet);
                }
                (_, false) => b.style(sheet, range),
            }
        }
        b.select(sheet, ranges.iter().map(|r| norm(*r)).collect());
        Ok(())
    }

    /// For format clearing on large non-whole ranges, only styled cells matter.
    fn clamp_styles(&self, sheet: SheetId, range: CellRange) -> EngineResult<CellRange> {
        let cells = u64::from(range.r1 - range.r0 + 1) * u64::from(range.c1 - range.c0 + 1);
        if cells <= 200_000 {
            return Ok(range);
        }
        Ok(self.clamp_to_used(sheet, range)?.unwrap_or(CellRange { r1: range.r0, c1: range.c0, ..range }))
    }

    fn op_set_comment(&mut self, b: &mut Batch, sheet: SheetId, row: u32, col: u32, text: Option<&str>) -> EngineResult<()> {
        self.sheet_index(sheet)?;
        let extra = self.extra_mut(sheet);
        match text {
            Some(text) if !text.is_empty() => {
                extra.comments.insert((row, col), text.to_string());
            }
            _ => {
                extra.comments.remove(&(row, col));
            }
        }
        let one = CellRange { r0: row, c0: col, r1: row, c1: col };
        b.style(sheet, one);
        b.select(sheet, vec![one]);
        Ok(())
    }

    fn op_set_hyperlink(&mut self, b: &mut Batch, sheet: SheetId, row: u32, col: u32, url: Option<&str>) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let (r, c) = (ic_row(row), ic_col(col));
        match url.map(str::trim).filter(|u| !u.is_empty()) {
            Some(url) => {
                let link = match url.strip_prefix('#') {
                    Some(location) => Link::Internal { location: location.to_string(), tooltip: None },
                    None => Link::External { target: url.to_string(), tooltip: None },
                };
                let empty = self.worksheet(sheet)?.cell(r, c).is_none();
                let label = empty.then(|| url.to_string());
                self.ic(b, |um| um.set_cell_link(index, r, c, link, label.as_deref()))?;
            }
            None => {
                self.ic(b, |um| um.delete_cell_link(index, r, c))?;
            }
        }
        let one = CellRange { r0: row, c0: col, r1: row, c1: col };
        b.cells(sheet, one);
        b.select(sheet, vec![one]);
        Ok(())
    }

    // ----- formatting ----------------------------------------------------------

    fn op_set_style(&mut self, b: &mut Batch, sheet: SheetId, ranges: &[CellRange], patch: &StylePatch) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let base = self.base_style.clone();
        for range in ranges {
            let range = norm(*range);
            match patch_to_paths(patch, &base) {
                Some(paths) => {
                    let target = area(index, &range);
                    for (path, value) in paths {
                        self.ic(b, |um| um.update_range_style(&target, path, &value))?;
                    }
                }
                None => {
                    let target = if full_cols(&range) || full_rows(&range) {
                        match self.clamp_to_used(sheet, range)? {
                            Some(r) => r,
                            None => continue,
                        }
                    } else {
                        range
                    };
                    let mut error = None;
                    self.write_styles(b, index, target, |_, _, style| {
                        if let Err(e) = apply_patch(style, patch, &base) {
                            error = Some(e);
                        }
                        Ok(())
                    })?;
                    if let Some(e) = error {
                        return Err(invalid(&e));
                    }
                }
            }
            if full_cols(&range) || full_rows(&range) {
                b.scope.data.insert(sheet);
            } else {
                b.style(sheet, range);
            }
        }
        b.select(sheet, ranges.iter().map(|r| norm(*r)).collect());
        Ok(())
    }

    fn op_set_borders(
        &mut self,
        b: &mut Batch,
        sheet: SheetId,
        ranges: &[CellRange],
        preset: BorderPreset,
        style: BorderStyle,
        color: &str,
    ) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let color = styles::color_in(color).map_err(|e| invalid(&e))?;
        let (kind, style) = match preset {
            BorderPreset::All => ("All", style),
            BorderPreset::Outer => ("Outer", style),
            BorderPreset::Inner => ("Inner", style),
            BorderPreset::InnerHorizontal => ("CenterH", style),
            BorderPreset::InnerVertical => ("CenterV", style),
            BorderPreset::Top => ("Top", style),
            BorderPreset::Bottom => ("Bottom", style),
            BorderPreset::Left => ("Left", style),
            BorderPreset::Right => ("Right", style),
            BorderPreset::ThickOuter => ("Outer", BorderStyle::Thick),
            BorderPreset::DoubleBottom => ("Bottom", BorderStyle::Double),
            BorderPreset::None => ("None", style),
        };
        let item = ironcalc_base::types::BorderItem { style: styles::border_style_in(style), color };
        let border_area: ironcalc_base::BorderArea = serde_json::from_value(serde_json::json!({
            "item": item,
            "type": kind,
        }))
        .map_err(|e| EngineError::internal(format!("Borde no válido: {e}")))?;
        for range in ranges {
            let range = norm(*range);
            self.ic(b, |um| um.set_area_with_border(&area(index, &range), &border_area))?;
            // Borders also change the neighbours' adjacent edges.
            let grown = CellRange {
                r0: range.r0.saturating_sub(1),
                c0: range.c0.saturating_sub(1),
                r1: (range.r1 + 1).min(MAX_ROWS - 1),
                c1: (range.c1 + 1).min(MAX_COLS - 1),
            };
            if full_cols(&range) || full_rows(&range) {
                b.scope.data.insert(sheet);
            } else {
                b.style(sheet, grown);
            }
        }
        b.select(sheet, ranges.iter().map(|r| norm(*r)).collect());
        Ok(())
    }

    /// Format painter: the source styles tile each target (a single-cell
    /// target takes the size of the source).
    fn op_copy_format(&mut self, b: &mut Batch, sheet: SheetId, source: CellRange, targets: &[CellRange]) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let (h, w) = (source.r1 - source.r0 + 1, source.c1 - source.c0 + 1);
        let mut pattern = Vec::with_capacity((h * w) as usize);
        {
            let model = self.model();
            for row in source.r0..=source.r1 {
                for col in source.c0..=source.c1 {
                    pattern.push(model.get_style_for_cell(index, ic_row(row), ic_col(col)).map_err(super::ic_error)?);
                }
            }
        }
        let mut done = Vec::new();
        for target in targets {
            let mut target = norm(*target);
            if target.r0 == target.r1 && target.c0 == target.c1 {
                target.r1 = (target.r0 + h - 1).min(MAX_ROWS - 1);
                target.c1 = (target.c0 + w - 1).min(MAX_COLS - 1);
            }
            self.copy_rules(b, sheet, &[target], &From::Here(source), How::default())?;
            if full_cols(&target) || full_rows(&target) {
                target = match self.clamp_to_used(sheet, target)? {
                    Some(t) => t,
                    None => continue,
                };
            }
            let (t0, tc0) = (target.r0, target.c0);
            let written = self.write_styles(b, index, target, |row, col, style| {
                let dr = (row.wrapping_sub(t0)) % h;
                let dc = (col.wrapping_sub(tc0)) % w;
                *style = pattern[(dr * w + dc) as usize].clone();
                Ok(())
            })?;
            b.style(sheet, written);
            done.push(written);
        }
        b.select(sheet, done);
        Ok(())
    }

    fn op_merge(&mut self, b: &mut Batch, sheet: SheetId, range: CellRange, mode: MergeMode) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        if range.r0 == range.r1 && range.c0 == range.c1 {
            return Ok(());
        }
        // A file with more than that could not be opened again.
        if u64::from(range.r1 - range.r0 + 1) * u64::from(range.c1 - range.c0 + 1) > crate::xlsx_package::limits::MAX_MERGED {
            return Err(EngineError::new(EngineErrorCode::TooLarge, "El rango es demasiado grande para combinarlo."));
        }
        // Like Excel, merging keeps only the first value (per row for "across").
        let groups: Vec<CellRange> = if mode == MergeMode::MergeAcross {
            (range.r0..=range.r1).map(|r| CellRange { r0: r, r1: r, ..range }).collect()
        } else {
            vec![range]
        };
        for group in &groups {
            let mut first = true;
            let mut extra = Vec::new();
            {
                let ws = self.worksheet(sheet)?;
                let shared = &self.model().workbook.shared_strings;
                for row in group.r0..=group.r1 {
                    for (col, cell) in ws.sheet_data.cells_in_row_between(ic_row(row), ic_col(group.c0), ic_col(group.c1)) {
                        if super::display::raw_value(&cell, shared).is_empty() && !cell.has_formula() {
                            continue;
                        }
                        if first {
                            first = false;
                        } else {
                            extra.push(CellRange { r0: row, c0: (col - 1) as u32, r1: row, c1: (col - 1) as u32 });
                        }
                    }
                }
            }
            for cell in extra {
                self.ic(b, |um| um.range_clear_contents(&area(index, &cell)))?;
            }
        }
        self.ic(b, |um| um.unmerge_cells(&area(index, &range)))?;
        let target = area(index, &range);
        match mode {
            MergeMode::Merge => self.ic(b, |um| um.merge_cells(&target))?,
            MergeMode::MergeCenter => self.ic(b, |um| um.merge_cells_center(&target))?,
            MergeMode::MergeAcross => {
                if range.c0 == range.c1 {
                    return Ok(());
                }
                self.ic(b, |um| um.merge_cells_across(&target))?
            }
        }
        b.cells(sheet, range);
        b.scope.info.insert(sheet);
        b.select(sheet, vec![range]);
        Ok(())
    }

    fn op_unmerge(&mut self, b: &mut Batch, sheet: SheetId, ranges: &[CellRange]) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        for range in ranges {
            let range = norm(*range);
            self.ic(b, |um| um.unmerge_cells(&area(index, &range)))?;
            b.style(sheet, range);
        }
        b.scope.info.insert(sheet);
        b.select(sheet, ranges.iter().map(|r| norm(*r)).collect());
        Ok(())
    }

    // ----- structure & geometry ------------------------------------------------

    fn op_insert_delete(&mut self, b: &mut Batch, sheet: SheetId, axis: Axis, insert: bool, index: u32, count: u32) -> EngineResult<()> {
        let sheet_index = self.sheet_index(sheet)?;
        let limit = if axis == Axis::Row { MAX_ROWS } else { MAX_COLS };
        if count == 0 || index >= limit {
            return Ok(());
        }
        let count = count.min(limit - index);
        let (at, n) = (index as i32 + 1, count as i32);
        if insert {
            // Excel refuses to push data off the sheet.
            if let Some(bounds) = used_bounds(self.worksheet(sheet)?) {
                let last = if axis == Axis::Row { bounds.r1 } else { bounds.c1 } as u32;
                if last > index && last + count > limit {
                    return Err(invalid("No se pueden insertar celdas porque se perderían datos al final de la hoja."));
                }
            }
        }
        let table = if insert && axis == Axis::Row { self.growing_table(sheet, index) } else { None };
        let first_row = table.filter(|t| t.r0 == index).map(|t| {
            let cells = self.worksheet(sheet).map(|ws| ws.sheet_data.cells_in_row(at)).unwrap_or_default();
            let styles = cells.into_iter().map(|(c, cell)| ((c - 1) as u32, cell.get_style())).filter(|(c, _)| (t.c0..=t.c1).contains(c));
            (t, styles.collect())
        });
        let shift = Shift { table, ..Shift::new(axis, insert, index, count) };
        let (table_cells, tables, named) = self.plan_tables(sheet, shift)?;
        let moved = self.take_out(b, sheet, shift)?;
        let repair = self.plan_repair(sheet, shift)?;
        match (axis, insert) {
            (Axis::Row, true) => self.ic(b, |um| um.insert_rows(sheet_index, at, n))?,
            (Axis::Row, false) => self.ic(b, |um| um.delete_rows(sheet_index, at, n))?,
            (Axis::Col, true) => self.ic(b, |um| um.insert_columns(sheet_index, at, n))?,
            (Axis::Col, false) => self.ic(b, |um| um.delete_columns(sheet_index, at, n))?,
        }
        self.repair(&repair, false)?;
        b.repairs.push(repair);
        self.shift_names(b, sheet, shift)?;
        if insert {
            self.inherit_format(b, sheet, axis, index, count, first_row.as_ref())?;
        }
        if let Some(moved) = moved {
            self.put_back(b, sheet, moved)?;
        }
        if let Some(repair) = table_cells {
            self.repair(&repair, false)?;
            b.repairs.push(repair);
        }
        self.shift_meta(sheet, shift);
        self.meta.tables = tables;
        for (id, formulas) in named {
            self.extra_mut(id).named = formulas;
        }
        if insert && axis == Axis::Row {
            self.fill_calculated(b, sheet, index, count)?;
        }
        self.shift_chart_refs(b, sheet, shift);
        let op = if insert { StructureOp::Insert } else { StructureOp::Delete };
        b.scope.structure.push((sheet, axis, op, index, count));
        b.data(sheet);
        b.scope.info.insert(sheet);
        b.scope.charts.insert(sheet);
        let range = if axis == Axis::Row {
            CellRange { r0: index, c0: 0, r1: index + count - 1, c1: MAX_COLS - 1 }
        } else {
            CellRange { r0: 0, c0: index, r1: MAX_ROWS - 1, c1: index + count - 1 }
        };
        b.select(sheet, vec![range]);
        Ok(())
    }

    /// Moves comments, the autofilter and chart anchors with inserted/deleted rows or columns.
    pub(crate) fn shift_meta(&mut self, sheet: SheetId, whole: Shift) {
        let Shift { axis, insert, index, count, .. } = whole;
        let shift = |pos: u32| -> Option<u32> {
            if pos < index {
                Some(pos)
            } else if insert {
                Some(pos + count)
            } else if pos < index + count {
                None
            } else {
                Some(pos - count)
            }
        };
        self.meta.clock += 1;
        let time = self.meta.clock;
        let extra = self.extra_mut(sheet);
        extra.log.push(Shift { time, ..whole });
        if let Some(csv) = extra.csv.as_mut() {
            csv.shift(axis, insert, index, count);
        }
        if axis == Axis::Row {
            extra.refitted = super::heights::moved(&extra.refitted, &whole);
        }
        let comments = std::mem::take(&mut extra.comments);
        for ((row, col), text) in comments {
            let moved = if axis == Axis::Row { shift(row).map(|r| (r, col)) } else { shift(col).map(|c| (row, c)) };
            if let Some(key) = moved {
                extra.comments.insert(key, text);
            }
        }
        let moved = |filter: &mut AutoFilter| -> bool {
            let (a, z) = if axis == Axis::Row { (filter.range.r0, filter.range.r1) } else { (filter.range.c0, filter.range.c1) };
            let new_a = shift(a);
            let new_z = if insert { shift(z) } else { shift(z).or_else(|| index.checked_sub(1)) };
            match (new_a, new_z) {
                (Some(a2), Some(z2)) if z2 >= a2 => {
                    if axis == Axis::Row {
                        filter.range.r0 = a2;
                        filter.range.r1 = z2;
                    } else {
                        filter.range.c0 = a2;
                        filter.range.c1 = z2;
                        let criteria = std::mem::take(&mut filter.criteria);
                        for (col, values) in criteria {
                            if let Some(c) = shift(col) {
                                filter.criteria.insert(c, values);
                            }
                        }
                        filter.kept = filter.kept.iter().filter_map(|c| shift(*c)).collect();
                        filter.no_button = filter.no_button.iter().filter_map(|c| shift(*c)).collect();
                    }
                    true
                }
                _ => false,
            }
        };
        extra.filter = extra.filter.take().and_then(|mut filter| moved(&mut filter).then_some(filter));
        extra.table_filters.retain_mut(|filter| {
            let data = CellRange { r0: filter.range.r0 + 1, ..filter.range };
            // New rows between the data and the totals are of the table.
            let grows = axis == Axis::Row && index == data.r1 + 1 && whole.table == Some(data);
            let stays = moved(filter);
            if let Some(Part::Grown { table, rows, cols, .. }) = whole.part {
                if (table.r0, table.c0) == (filter.range.r0, filter.range.c0) {
                    filter.range.r1 += rows;
                    filter.range.c1 += cols;
                }
            }
            if grows {
                filter.range.r1 += count;
            }
            // A table has at least one row of data.
            filter.range.r1 = filter.range.r1.max(filter.range.r0 + 1);
            stays
        });
        for picture in &mut extra.pictures {
            move_picture(picture, &whole);
        }
        for chart in &mut extra.charts {
            let anchor = &mut chart.draft.anchor;
            if axis == Axis::Row {
                anchor.from.row = shift(anchor.from.row).unwrap_or(index.min(anchor.from.row));
                anchor.to.row = shift(anchor.to.row).unwrap_or(index).max(anchor.from.row);
            } else {
                anchor.from.col = shift(anchor.from.col).unwrap_or(index.min(anchor.from.col));
                anchor.to.col = shift(anchor.to.col).unwrap_or(index).max(anchor.from.col);
            }
        }
    }

    fn op_sizes(&mut self, b: &mut Batch, sheet: SheetId, axis: Axis, indices: &[u32], size: Option<f64>) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let size = size.map(|s| s.clamp(0.0, 2000.0));
        for (start, end) in runs(indices) {
            let (s, e) = (start as i32 + 1, end as i32 + 1);
            match axis {
                Axis::Row => {
                    let value = px_to_ic_row(size.unwrap_or(DEFAULT_ROW_PX));
                    self.ic(b, |um| um.set_rows_height(index, s, e, value))?;
                }
                Axis::Col => {
                    let value = px_to_ic_col(size.unwrap_or_else(|| self.default_col_px(sheet)));
                    self.ic(b, |um| um.set_columns_width(index, s, e, value))?;
                }
            }
        }
        b.scope.info.insert(sheet);
        Ok(())
    }

    fn op_hidden(&mut self, b: &mut Batch, sheet: SheetId, axis: Axis, indices: &[u32], hidden: bool) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        for (start, end) in runs(indices) {
            let (s, e) = (start as i32 + 1, end as i32 + 1);
            match axis {
                Axis::Row => self.ic(b, |um| um.set_rows_hidden(index, s, e, hidden))?,
                Axis::Col => {
                    self.ic(b, |um| um.set_columns_hidden(index, s, e, hidden))?;
                    if !hidden && self.hides_the_rest(sheet) {
                        // They were hidden by having no width.
                        let width = px_to_ic_col(self.default_col_px(sheet));
                        let has = |c: &i32| self.worksheet(sheet).is_ok_and(|ws| ws.cols.iter().any(|col| col.custom_width && (col.min..=col.max).contains(c)));
                        let bare: Vec<u32> = (s..=e).filter(|c| !has(c)).map(|c| c as u32).collect();
                        for (first, last) in runs(&bare) {
                            self.ic(b, |um| um.set_columns_width(index, first as i32, last as i32, width))?;
                        }
                    }
                }
            }
        }
        if axis == Axis::Row {
            // `SUBTOTAL(109, …)` leaves out what is not seen.
            b.data(sheet);
        }
        b.scope.info.insert(sheet);
        Ok(())
    }

    fn op_frozen(&mut self, b: &mut Batch, sheet: SheetId, rows: u32, cols: u32) -> EngineResult<()> {
        let index = self.sheet_index(sheet)?;
        let rows = rows.min(MAX_ROWS - 1) as i32;
        let cols = cols.min(MAX_COLS - 1) as i32;
        if self.um.get_frozen_rows_count(index).unwrap_or(0) != rows {
            self.ic(b, |um| um.set_frozen_rows_count(index, rows))?;
        }
        if self.um.get_frozen_columns_count(index).unwrap_or(0) != cols {
            self.ic(b, |um| um.set_frozen_columns_count(index, cols))?;
        }
        b.scope.info.insert(sheet);
        Ok(())
    }

    // ----- charts --------------------------------------------------------------

    /// Rewrites chart series references (on every sheet) that point into rows or
    /// columns inserted/deleted on `sheet`; IronCalc only rewrites cell formulas.
    fn shift_chart_refs(&mut self, b: &mut Batch, sheet: SheetId, shift: Shift) {
        let Shift { axis, insert, index, count, table, .. } = shift;
        let names: std::collections::HashMap<SheetId, String> =
            self.model().workbook.worksheets.iter().map(|ws| (ws.sheet_id, ws.name.clone())).collect();
        let Some(target) = names.get(&sheet) else { return };
        let shift = crate::charts::RefShift { rows: axis == Axis::Row, insert, index, count, table: table.map(|t| (t.r0, t.r1)) };
        for (id, extra) in self.meta.sheets.iter_mut() {
            let Some(own) = names.get(id) else { continue };
            for chart in &mut extra.charts {
                if crate::charts::shift_chart_refs(&mut chart.draft, own, target, &shift) {
                    chart.from_file = false;
                    b.scope.charts.insert(*id);
                }
            }
        }
    }

    fn op_add_chart(&mut self, b: &mut Batch, chart: &ChartDraft) -> EngineResult<()> {
        self.sheet_index(chart.sheet)?;
        let id = self.next_chart_id;
        self.next_chart_id += 1;
        self.extra_mut(chart.sheet).charts.push(ChartSpec { id, draft: chart.clone(), from_file: false });
        b.created.push(id);
        b.scope.charts.insert(chart.sheet);
        Ok(())
    }

    fn op_update_chart(&mut self, b: &mut Batch, chart: &ChartUpdate) -> EngineResult<()> {
        self.sheet_index(chart.draft.sheet)?;
        // The chart may move to another sheet.
        let mut old_sheet = None;
        for (sheet, extra) in self.meta.sheets.iter_mut() {
            if let Some(pos) = extra.charts.iter().position(|c| c.id == chart.id) {
                extra.charts.remove(pos);
                old_sheet = Some(*sheet);
                break;
            }
        }
        let Some(old_sheet) = old_sheet else {
            return Err(EngineError::not_found("El gráfico no existe."));
        };
        self.extra_mut(chart.draft.sheet)
            .charts
            .push(ChartSpec { id: chart.id, draft: chart.draft.clone(), from_file: false });
        self.extra_mut(chart.draft.sheet).edited_charts.insert(chart.id);
        b.scope.charts.insert(old_sheet);
        b.scope.charts.insert(chart.draft.sheet);
        Ok(())
    }

    fn op_delete_chart(&mut self, b: &mut Batch, sheet: SheetId, id: ChartId) -> EngineResult<()> {
        let extra = self.extra_mut(sheet);
        let before = extra.charts.len();
        extra.charts.retain(|c| c.id != id);
        if extra.charts.len() == before {
            return Err(EngineError::not_found("El gráfico no existe."));
        }
        b.scope.charts.insert(sheet);
        Ok(())
    }
}

/// Plain decimal text of a number for IronCalc (no exponent, so no
/// scientific number format gets applied).
pub(crate) fn plain_number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        let s = format!("{n}");
        if s.contains('e') {
            format!("{n:E}")
        } else {
            s
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_group_contiguous_indices() {
        assert_eq!(runs(&[5, 1, 2, 3, 9, 10]), vec![(1, 3), (5, 5), (9, 10)]);
    }

    #[test]
    fn plain_numbers() {
        assert_eq!(plain_number(1234.5), "1234.5");
        assert_eq!(plain_number(-3.0), "-3");
        assert_eq!(plain_number(1e-7), "0.0000001");
        assert_eq!(plain_number(0.1), "0.1");
    }
}
