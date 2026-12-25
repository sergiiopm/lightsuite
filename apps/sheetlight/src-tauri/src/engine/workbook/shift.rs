//! Inserting and deleting rows and columns.
//!
//! IronCalc moves a cell by typing its text again in the new place, which turns the text `00123`
//! into a number, cuts numbers to 15 digits and adds links to texts that look like an address.
//! It also gives `#REF!` for a range that loses its first or last row, instead of shortening it, and
//! undoing a deletion does not bring the formulas back. This module knows what every one of
//! those cells must hold and puts it right after the operation, its undo and its redo.

use std::collections::{BTreeMap, HashMap};

use ironcalc_base::expressions::parser::Node;
use ironcalc_base::number_format::to_excel_precision;
use ironcalc_base::DefinedNameEntry;
use ironcalc_base::types::{ArrayKind, Cell, Link, Style};
use ironcalc_base::UserModel;

use super::history::Batch;
use super::{full_cols, ic_col, ic_error, ic_row, plain_number, WorkbookBackend, MODEL_LANGUAGE, MODEL_LOCALE};
use crate::engine::types::*;
use crate::xlsx_package::patch::refs::{shift_cell, Fate, Fates};
use crate::xlsx_package::patch::Shift;

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Held {
    Text(String),
    Number(f64),
    Formula(String),
    /// An array formula and the width and height of its block.
    Array(String, i32, i32),
}

/// What a cell (1-based) must hold.
#[derive(Debug, Clone)]
pub(super) struct Kept {
    pub sheet: SheetId,
    pub row: i32,
    pub col: i32,
    pub held: Held,
}

/// How things must be before and after a structural operation.
#[derive(Debug, Clone, Default)]
pub(crate) struct Repair {
    pub(super) sheet: SheetId,
    pub(super) before: Vec<Kept>,
    pub(super) after: Vec<Kept>,
    pub(super) links_before: HashMap<(i32, i32), Link>,
    pub(super) links_after: HashMap<(i32, i32), Link>,
    /// It says nothing of the links.
    pub(super) only_cells: bool,
}

/// Cells sent to the model at once.
const CHUNK: usize = 5_000;

/// Whether a formula at (`row`, `col`) refers to a cell that goes away, or to a range that starts
/// or ends in one.
fn touches(node: &Node, row: i32, col: i32, sheet: u32, shift: &Shift) -> bool {
    let gone = |(r, c): (i32, i32)| {
        let at = if shift.axis == Axis::Row { r } else { c } - 1;
        at >= shift.index as i32 && at < (shift.index + shift.count) as i32
    };
    any_reference(node, row, col, &|of, a, b| of == sheet && (gone(a) || gone(b)))
}

/// Whether some reference of a formula at (`row`, `col`) is of the wanted kind: `(sheet, one corner,
/// the other one)`, in 1-based rows and columns.
pub(super) fn any_reference(node: &Node, row: i32, col: i32, wanted: &dyn Fn(u32, (i32, i32), (i32, i32)) -> bool) -> bool {
    let any = |nodes: &[Node]| nodes.iter().any(|n| any_reference(n, row, col, wanted));
    let one = |n: &Node| any_reference(n, row, col, wanted);
    let place = |absolute: bool, at: i32, from: i32| if absolute { at } else { at + from };
    match node {
        Node::ReferenceKind { sheet_index, absolute_row, absolute_column, row: r, column: c, .. } => {
            let cell = (place(*absolute_row, *r, row), place(*absolute_column, *c, col));
            wanted(*sheet_index, cell, cell)
        }
        Node::RangeKind { sheet_index, absolute_row1, absolute_column1, row1, column1, absolute_row2, absolute_column2, row2, column2, .. } => wanted(
            *sheet_index,
            (place(*absolute_row1, *row1, row), place(*absolute_column1, *column1, col)),
            (place(*absolute_row2, *row2, row), place(*absolute_column2, *column2, col)),
        ),
        Node::OpRangeKind { left, right }
        | Node::OpConcatenateKind { left, right }
        | Node::OpSumKind { left, right, .. }
        | Node::OpProductKind { left, right, .. }
        | Node::OpPowerKind { left, right }
        | Node::CompareKind { left, right, .. } => one(left) || one(right),
        Node::UnaryKind { right, .. } => one(right),
        Node::ImplicitIntersection { child, .. } | Node::SpillRangeOperator { child } => one(child),
        Node::FunctionKind { args, .. } | Node::NamedFunctionKind { args, .. } => any(args),
        Node::LambdaDefKind { body, .. } => one(body),
        Node::LambdaCallKind { lambda, args } => one(lambda) || any(args),
        _ => false,
    }
}

impl WorkbookBackend {
    /// What has to be looked after in an operation that is about to happen.
    pub(crate) fn plan_repair(&self, sheet: SheetId, shift: Shift) -> EngineResult<Repair> {
        let target = self.sheet_index(sheet)?;
        let model = self.model();
        let log = [shift];
        let mut repair = Repair { sheet, ..Repair::default() };
        let moved = |row: i32, col: i32| shift_cell((row - 1) as u32, (col - 1) as u32, &log).map(|(r, c)| (ic_row(r), ic_col(c)));

        // Values of the cells that move. Texts are looked at once each.
        let mut unsafe_text: HashMap<i32, bool> = HashMap::new();
        let ws = &model.workbook.worksheets[target as usize];
        for (row, col, cell) in ws.sheet_data.cells() {
            let held = match cell.as_ref() {
                Cell::SharedString { si, .. } => {
                    let Some(text) = model.workbook.shared_strings.get(*si as usize) else { continue };
                    if !*unsafe_text.entry(*si).or_insert_with(|| text.starts_with('\'') || text.is_empty() || self.text_needs_quote(text)) {
                        continue;
                    }
                    Held::Text(text.clone())
                }
                Cell::NumberCell { v, .. } if to_excel_precision(*v, 15) != *v => Held::Number(*v),
                _ => continue,
            };
            let after = moved(row, col);
            if after == Some((row, col)) {
                continue;
            }
            if let Some((r, c)) = after {
                repair.after.push(Kept { sheet, row: r, col: c, held: held.clone() });
            }
            repair.before.push(Kept { sheet, row, col, held });
        }

        repair.links_before = ws.links.clone();
        repair.links_after = ws.links.iter().filter_map(|((r, c), link)| Some((moved(*r, *c)?, link.clone()))).collect();

        if shift.insert {
            return Ok(repair);
        }
        let mut fates = Fates::default();
        fates.insert(&ws.name, Fate { log: log.to_vec(), ..Fate::default() });
        for (index, ws) in model.workbook.worksheets.iter().enumerate() {
            let Some(parsed) = model.parsed_formulas.get(index).filter(|p| !p.is_empty()) else { continue };
            let own = index as u32 == target;
            for (row, col, cell) in ws.sheet_data.cells() {
                let Some(f) = cell.get_formula() else { continue };
                if !parsed.get(f as usize).is_some_and(|(node, _)| touches(node, row, col, target, &shift)) {
                    continue;
                }
                let Ok(Some(text)) = model.get_cell_formula(index as u32, row, col) else { continue };
                let new = fates.rewrite(&text, if own { &log } else { &[] }).unwrap_or_else(|| text.clone());
                let hold = |text: String| match cell.as_ref() {
                    Cell::ArrayFormula { r, kind: ArrayKind::Cse, .. } => Held::Array(text, r.0, r.1),
                    _ => Held::Formula(text),
                };
                if let Some((r, c)) = if own { moved(row, col) } else { Some((row, col)) } {
                    repair.after.push(Kept { sheet: ws.sheet_id, row: r, col: c, held: hold(new) });
                }
                repair.before.push(Kept { sheet: ws.sheet_id, row, col, held: hold(text) });
            }
        }
        Ok(repair)
    }

    /// The formulas of other sheets that refer to one that is going to be deleted. The engine leaves
    /// them with its name, which Excel would look for in another workbook.
    pub(crate) fn plan_delete_sheet(&self, sheet: SheetId) -> EngineResult<Option<Repair>> {
        let model = self.model();
        let mut fates = Fates::default();
        fates.insert(&self.worksheet(sheet)?.name, Fate { deleted: true, ..Fate::default() });
        let mut repair = Repair { only_cells: true, ..Repair::default() };
        for (index, ws) in model.workbook.worksheets.iter().enumerate().filter(|(_, ws)| ws.sheet_id != sheet) {
            repair.sheet = ws.sheet_id;
            for (row, col, cell) in ws.sheet_data.cells() {
                if cell.get_formula().is_none() {
                    continue;
                }
                let Ok(Some(text)) = model.get_cell_formula(index as u32, row, col) else { continue };
                let Some(new) = fates.rewrite(&text, &[]) else { continue };
                let kept = |text: String| Kept { sheet: ws.sheet_id, row, col, held: self.held_formula(index as u32, row, col, text) };
                repair.after.push(kept(new));
                repair.before.push(kept(text));
            }
        }
        Ok((!repair.after.is_empty()).then_some(repair))
    }

    /// Puts right what the engine got wrong. `undone` for the state before the operation.
    pub(crate) fn repair(&mut self, repair: &Repair, undone: bool) -> EngineResult<()> {
        let (cells, links) = if undone { (&repair.before, &repair.links_before) } else { (&repair.after, &repair.links_after) };
        let wrong: Vec<&Kept> = cells.iter().filter(|k| !self.holds(k)).collect();
        let index = self.sheet_index(repair.sheet)?;
        let current = &self.worksheet(repair.sheet)?.links;
        let mut link_changes: Vec<((i32, i32), Option<Link>)> = links.iter().filter(|(c, l)| current.get(*c) != Some(*l)).map(|(c, l)| (*c, Some(l.clone()))).collect();
        if repair.only_cells {
            link_changes.clear();
        } else {
            link_changes.extend(current.keys().filter(|c| !links.contains_key(*c)).map(|c| (*c, None)));
        }
        if wrong.is_empty() && link_changes.is_empty() {
            return Ok(());
        }

        // The changes are made on another model and sent to this one as those of a remote user:
        // they do not go into the history, because this one is not what the user did.
        let mut remote = UserModel::new_empty("remote", MODEL_LOCALE, "UTC", MODEL_LANGUAGE).map_err(ic_error)?;
        for _ in 1..self.model().workbook.worksheets.len() {
            remote.new_sheet().map_err(ic_error)?;
        }
        remote.pause_evaluation();
        let _ = remote.flush_send_queue();
        for chunk in wrong.chunks(CHUNK) {
            for kept in chunk {
                let sheet = self.sheet_index(kept.sheet)?;
                let style = self.model().get_style_for_cell(sheet, kept.row, kept.col).map_err(ic_error)?;
                Self::put(&mut remote, sheet, kept, &style).map_err(ic_error)?;
            }
            self.um.apply_external_diffs(&remote.flush_send_queue()).map_err(ic_error)?;
        }
        for ((row, col), link) in link_changes {
            match link {
                Some(link) => remote.set_cell_link(index, row, col, link, None),
                // The other model has to have it to take it away.
                None => remote
                    .set_cell_link(index, row, col, Link::Internal { location: "A1".into(), tooltip: None }, None)
                    .and_then(|()| remote.delete_cell_link(index, row, col)),
            }
            .map_err(ic_error)?;
        }
        self.um.apply_external_diffs(&remote.flush_send_queue()).map_err(ic_error)
    }

    fn holds(&self, kept: &Kept) -> bool {
        let Ok(index) = self.sheet_index(kept.sheet) else { return true };
        let model = self.model();
        let ws = &model.workbook.worksheets[index as usize];
        match (&kept.held, ws.cell(kept.row, kept.col).as_deref()) {
            (Held::Text(text), Some(Cell::SharedString { si, .. })) => model.workbook.shared_strings.get(*si as usize) == Some(text),
            (Held::Number(n), Some(Cell::NumberCell { v, .. })) => v == n,
            (Held::Array(_, width, height), Some(cell)) if !matches!(cell, Cell::ArrayFormula { r, .. } if *r == (*width, *height)) => false,
            (Held::Formula(text) | Held::Array(text, ..), Some(_)) => model.get_cell_formula(index, kept.row, kept.col).ok().flatten().as_ref() == Some(text),
            _ => false,
        }
    }

    fn put(remote: &mut UserModel<'static>, sheet: u32, kept: &Kept, style: &Style) -> Result<(), String> {
        let (row, col) = (kept.row, kept.col);
        match &kept.held {
            Held::Text(text) => {
                if text.contains('\n') {
                    // Several lines make the row taller, unless it already is.
                    let before = remote.flush_send_queue();
                    remote.set_rows_height(sheet, row, row, 10_000.0)?;
                    let _ = remote.flush_send_queue();
                    remote.apply_external_diffs(&before)?;
                }
                remote.set_user_input(sheet, row, col, &format!("'{text}"))?;
            }
            Held::Number(n) => remote.set_user_input(sheet, row, col, &plain_number(*n))?,
            Held::Formula(text) => remote.set_user_input(sheet, row, col, text)?,
            Held::Array(text, width, height) => remote.set_user_array_formula(sheet, row, col, *width, *height, text)?,
        }
        remote.set_selected_sheet(sheet)?;
        remote.set_selected_cell(row, col)?;
        remote.on_paste_styles(&[vec![style.clone()]])
    }

    /// Defined names follow the cells, which IronCalc does not do.
    pub(crate) fn shift_names(&mut self, b: &mut Batch, sheet: SheetId, shift: Shift) -> EngineResult<()> {
        let mut fates = Fates::default();
        fates.insert(&self.worksheet(sheet)?.name, Fate { log: vec![shift], ..Fate::default() });
        let names: Vec<DefinedNameEntry> = {
            let model = self.model();
            model
                .workbook
                .defined_names
                .iter()
                .filter_map(|n| {
                    let scope = n.sheet_id.map(|id| self.sheet_index(id)).transpose().ok()?;
                    Some(DefinedNameEntry { name: n.name.clone(), scope, formula: fates.rewrite(&n.formula, &[])?, hidden: n.hidden, comment: n.comment.clone() })
                })
                .collect()
        };
        for new in names {
            // The names of the file that the engine does not accept (print areas…) mean nothing to it.
            let _ = self.ic(b, |um| um.update_defined_name(&new.name.clone(), new.scope, new));
        }
        Ok(())
    }

    /// New rows and columns look like the ones before them, as in Excel.
    /// The first row of a table (`first_of`) looks like the one that was the first, not like the headers.
    pub(crate) fn inherit_format(&mut self, b: &mut Batch, sheet: SheetId, axis: Axis, index: u32, count: u32, first_of: Option<&(CellRange, BTreeMap<u32, i32>)>) -> EngineResult<()> {
        let Some(from) = index.checked_sub(1) else { return Ok(()) };
        let sheet_index = self.sheet_index(sheet)?;
        let ws = self.worksheet(sheet)?;
        let line = if axis == Axis::Row { ic_row(from) } else { ic_col(from) };
        // Runs of cells with a style along the line.
        let mut runs: Vec<(u32, Vec<i32>)> = Vec::new();
        let mut add = |at: u32, style: i32| {
            if style == 0 {
                return;
            }
            match runs.last_mut() {
                Some((start, styles)) if *start + styles.len() as u32 == at => styles.push(style),
                _ => runs.push((at, vec![style])),
            }
        };
        if axis == Axis::Row {
            let mut styles: BTreeMap<u32, i32> = ws.sheet_data.cells_in_row(line).into_iter().map(|(c, cell)| ((c - 1) as u32, cell.get_style())).collect();
            if let Some((table, first)) = first_of {
                styles.retain(|c, _| !(table.c0..=table.c1).contains(c));
                styles.extend(first);
            }
            styles.into_iter().for_each(|(c, style)| add(c, style));
        } else {
            for row in ws.sheet_data.rows() {
                if let Some(cell) = ws.sheet_data.cell(row, line) {
                    add((row - 1) as u32, cell.get_style());
                }
            }
        }
        let column = ws.cols.iter().find(|c| axis == Axis::Col && c.min <= line && line <= c.max).cloned();
        if let Some(column) = column.filter(|c| c.custom_width) {
            let width = column.width * ironcalc_base::COLUMN_WIDTH_FACTOR;
            self.ic(b, |um| um.set_columns_width(sheet_index, ic_col(index), ic_col(index + count - 1), width))?;
        }
        for (start, styles) in runs {
            let end = start + styles.len() as u32 - 1;
            let range = if axis == Axis::Row {
                CellRange { r0: index, c0: start, r1: index + count - 1, c1: end }
            } else {
                CellRange { r0: start, c0: index, r1: end, c1: index + count - 1 }
            };
            if full_cols(&range) {
                continue;
            }
            let known: HashMap<i32, Style> = styles.iter().filter_map(|s| Some((*s, super::style_at(&self.model().workbook.styles, *s)?))).collect();
            self.write_styles(b, sheet_index, range, |row, col, style| {
                // Over merged cells, more of them than the new ones come.
                let (line, along) = if axis == Axis::Row { (row, col) } else { (col, row) };
                let at = along.checked_sub(start).filter(|_| line >= index && line < index + count);
                if let Some(new) = at.and_then(|at| styles.get(at as usize)).and_then(|s| known.get(s)) {
                    *style = new.clone();
                }
                Ok(())
            })?;
        }
        Ok(())
    }
}
