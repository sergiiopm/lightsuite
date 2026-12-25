//! Cells that move without the rest of their rows and columns: cut and pasted, or pushed by others
//! that are inserted or deleted.
//!
//! The engine types them again in their new place and changes only the references to what is wholly
//! among them. This module works out, before that, what Excel does with everything that refers to the
//! cells (formulas, names, conditional formats, charts) and puts it right afterwards.

use std::collections::HashMap;
use std::sync::Arc;

use ironcalc_base::DefinedNameEntry;
use ironcalc_base::cf_types::{CfRule, CfRuleInput};
use ironcalc_base::types::{ArrayKind, Cell};

use super::bulk::array_error;
use super::history::Batch;
use super::ops::invalid;
use super::shift::{any_reference, Held, Kept, Repair};
use super::{ic_col, ic_row, tables::Named, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::patch::copied::Brought;
use crate::xlsx_package::patch::refs::{self, Copied, shift_cell, shift_cells, shift_rule_cells, Fate, Fates, Part, Shift};
use crate::xlsx_package::package::{resolve_target, Package};
use crate::xlsx_package::patch::rewrite::Rewriter;
use crate::xlsx_package::{a1, xml};

/// Cells that are going to move.
#[derive(Debug, Clone, Copy)]
pub(super) struct Going {
    pub sheet: SheetId,
    pub shift: Shift,
    /// The other sheet, when they go to one, and the cells they will cover there.
    pub to: Option<(SheetId, CellRange)>,
}

/// A conditional format and what it must say. `None` when it has no cells left.
pub(super) struct Format {
    pub sheet: SheetId,
    pub index: usize,
    pub now: Option<(String, CfRule)>,
}

/// How everything must be after the cells move.
pub(super) struct Plan {
    going: Going,
    /// The cells in use in the sheet before.
    used: Option<CellRange>,
    fates: Fates,
    repair: Repair,
    names: Vec<(String, Option<SheetId>, String)>,
    formats: Vec<Format>,
    /// Formats that the cells take to the other sheet.
    taken: Vec<(String, CfRuleInput)>,
    /// The same, and the validations, as they are written.
    brought: Option<Brought>,
    named: HashMap<SheetId, Arc<Named>>,
    /// Where the formulas without a format of number will be, in 1-based rows and columns.
    plain: Vec<(SheetId, i32, i32)>,
}

pub(super) fn overlap(a: &CellRange, b: &CellRange) -> bool {
    a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1
}

fn inside(a: &CellRange, b: &CellRange) -> bool {
    b.contains(a.r0, a.c0) && b.contains(a.r1, a.c1)
}

fn moved_by(range: &CellRange, rows: i32, cols: i32) -> CellRange {
    let step = |v: u32, by: i32| (v as i32 + by) as u32;
    CellRange { r0: step(range.r0, rows), c0: step(range.c0, cols), r1: step(range.r1, rows), c1: step(range.c1, cols) }
}

impl Going {
    /// The cells that move, or go away, in their sheet.
    fn from(&self) -> CellRange {
        match self.shift.part {
            Some(Part::Moved(from, ..) | Part::Left(from, ..) | Part::Covered(from)) => from,
            Some(Part::Band(a, b)) if self.shift.axis == Axis::Row => CellRange { r0: self.shift.index, c0: a, r1: MAX_ROWS - 1, c1: b },
            Some(Part::Band(a, b)) => CellRange { r0: a, c0: self.shift.index, r1: b, c1: MAX_COLS - 1 },
            Some(Part::Grown { table, .. }) => table,
            Some(Part::Copied(Copied { under, .. }) | Part::Cleared(under, _)) => under,
            None => CellRange { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 },
        }
    }

    /// Where a cell is afterwards. `None` when it goes away or another one takes its place.
    fn place(&self, sheet: SheetId, row: u32, col: u32) -> Option<(SheetId, u32, u32)> {
        if sheet == self.sheet {
            if let (Some(Part::Left(from, _, rows, cols)), Some((to, _))) = (self.shift.part, self.to) {
                if from.contains(row, col) {
                    return Some((to, (row as i32 + rows) as u32, (col as i32 + cols) as u32));
                }
            }
            return shift_cell(row, col, &[self.shift]).map(|(r, c)| (sheet, r, c));
        }
        let covered = self.to.is_some_and(|(to, under)| to == sheet && under.contains(row, col));
        (!covered).then_some((sheet, row, col))
    }

    /// The cell that goes to this one.
    fn origin(&self, row: u32, col: u32) -> Option<(u32, u32)> {
        let from = self.from();
        let back = |rows: i64, cols: i64| Some((u32::try_from(i64::from(row) - rows).ok()?, u32::try_from(i64::from(col) - cols).ok()?));
        let Shift { axis, insert, index, count, .. } = self.shift;
        let by = if insert { i64::from(count) } else { -i64::from(count) };
        let (r, c) = match self.shift.part? {
            Part::Moved(_, rows, cols) | Part::Left(_, _, rows, cols) => back(i64::from(rows), i64::from(cols)),
            Part::Band(..) if axis == Axis::Row => back(by, 0),
            Part::Band(..) => back(0, by),
            Part::Covered(_) | Part::Grown { .. } | Part::Copied(_) | Part::Cleared(..) => None,
        }?;
        let gone = matches!(self.shift.part, Some(Part::Band(..))) && !insert && (if axis == Axis::Row { r } else { c }) < index + count;
        (from.contains(r, c) && !gone).then_some((r, c))
    }

    fn log(&self, sheet: SheetId) -> Vec<Shift> {
        if sheet == self.sheet {
            return vec![self.shift];
        }
        self.to.filter(|(to, _)| *to == sheet).map(|(_, under)| Shift { time: self.shift.time, ..Shift::of(Part::Covered(under)) }).into_iter().collect()
    }
}

impl WorkbookBackend {
    /// What has to be so after the cells move. An error when they cannot, because something would be
    /// left in two halves.
    pub(super) fn plan_move(&self, going: Going) -> EngineResult<Plan> {
        self.check_move(&going)?;
        let model = self.model();
        let from = going.from();
        let mut fates = Fates::default();
        for ws in &model.workbook.worksheets {
            let log = going.log(ws.sheet_id);
            fates.home(ws.sheet_id, &ws.name, &log);
            fates.insert(&ws.name, Fate { log, ..Fate::default() });
        }
        let source = self.sheet_index(going.sheet)?;
        let mut regions = vec![(source, from)];
        match (going.shift.part, going.to) {
            (_, Some((to, under))) => regions.push((self.sheet_index(to)?, under)),
            (Some(Part::Moved(_, rows, cols)), _) => regions.push((source, moved_by(&from, rows, cols))),
            _ => {}
        }
        let touched = |sheet: u32, a: (i32, i32), b: (i32, i32)| {
            regions.iter().any(|(s, r)| {
                *s == sheet
                    && a.0.min(b.0) <= ic_row(r.r1)
                    && a.0.max(b.0) >= ic_row(r.r0)
                    && a.1.min(b.1) <= ic_col(r.c1)
                    && a.1.max(b.1) >= ic_col(r.c0)
            })
        };

        let mut repair = Repair { sheet: going.sheet, only_cells: true, ..Repair::default() };
        let mut plain = Vec::new();
        for (index, ws) in model.workbook.worksheets.iter().enumerate() {
            let Some(parsed) = model.parsed_formulas.get(index).filter(|p| !p.is_empty()) else { continue };
            let id = ws.sheet_id;
            let log = going.log(id);
            for (row, col, cell) in ws.sheet_data.cells() {
                let Some(f) = cell.get_formula() else { continue };
                let (r, c) = ((row - 1) as u32, (col - 1) as u32);
                let Some((sheet, new_row, new_col)) = going.place(id, r, c) else { continue };
                let stays = (sheet, new_row, new_col) == (id, r, c);
                if self.xf_info(cell.get_style()).num_fmt.eq_ignore_ascii_case("general") {
                    plain.push((sheet, ic_row(new_row), ic_col(new_col)));
                }
                if stays && !parsed.get(f as usize).is_some_and(|(node, _)| any_reference(node, row, col, &touched)) {
                    continue;
                }
                let Ok(Some(text)) = model.get_cell_formula(index as u32, row, col) else { continue };
                let change = |text: &str| if sheet == id { fates.rewrite(text, &log) } else { self.taken_formula(&fates, text, &ws.name, sheet) };
                // The tables do not move with their cells, so what names them stays.
                let tables = self.named_formula(id, r, c).and_then(|named| {
                    let new = change(&named);
                    self.without_tables(new.as_deref().unwrap_or(&named), &self.meta.tables, sheet, new_row)
                });
                let new = tables.or_else(|| change(&text));
                let hold = |text: String| self.held_formula(index as u32, row, col, text);
                repair.after.push(Kept { sheet, row: ic_row(new_row), col: ic_col(new_col), held: hold(new.unwrap_or_else(|| text.clone())) });
                repair.before.push(Kept { sheet: id, row, col, held: hold(text) });
            }
        }

        // The engine loses what lands on the results of a formula, which it works out again.
        let results = self.sheet_index(going.to.map_or(going.sheet, |t| t.0))?;
        let results: Vec<(i32, i32)> = model.workbook.worksheets[results as usize].sheet_data.cells().filter(|c| matches!(c.2.as_ref(), Cell::SpillCell { .. })).map(|c| (c.0, c.1)).collect();
        for at in &results {
            let (row, col) = ((at.0 - 1) as u32, (at.1 - 1) as u32);
            let Some((r, c)) = going.origin(row, col) else { continue };
            let held = match model.workbook.worksheets[source as usize].cell(ic_row(r), ic_col(c)).as_deref() {
                Some(Cell::NumberCell { v, .. }) => Held::Number(*v),
                Some(Cell::SharedString { si, .. }) => Held::Text(model.workbook.shared_strings.get(*si as usize).cloned().unwrap_or_default()),
                _ => continue,
            };
            repair.after.push(Kept { sheet: going.to.map_or(going.sheet, |t| t.0), row: at.0, col: at.1, held });
        }

        let names = model.workbook.defined_names.iter().map(|n| (n.name.clone(), n.sheet_id, fates.rewrite(&n.formula, &[]).unwrap_or_else(|| n.formula.clone()))).collect();

        let (mut formats, mut taken) = (Vec::new(), Vec::new());
        for (sheet_index, ws) in model.workbook.worksheets.iter().enumerate() {
            let log = going.log(ws.sheet_id);
            let rewriter = Rewriter { own: &log, fates: &fates, tables: &[] };
            for (index, format) in ws.conditional_formatting.iter().enumerate() {
                let range = shift_rule_cells(&format.range, &log, false);
                let rule = |f: &dyn Fn(&str) -> Option<String>| with_formulas(&format.cf_rule, f);
                let now = range.map(|range| (range, rule(&|f| rewriter.rule_formula(f, &format.range, false))));
                formats.push(Format { sheet: ws.sheet_id, index, now });
                if let (Some(Part::Left(from, _, rows, cols)), true, Some((to, _))) = (going.shift.part, ws.sheet_id == going.sheet, going.to) {
                    let cells: Vec<String> = format
                        .range
                        .split_ascii_whitespace()
                        .filter_map(a1::parse_range)
                        .filter(|r| overlap(r, &from))
                        .map(|r| CellRange { r0: r.r0.max(from.r0), c0: r.c0.max(from.c0), r1: r.r1.min(from.r1), c1: r.c1.min(from.c1) })
                        .map(|r| a1::format_range(moved_by(&r, rows, cols)))
                        .collect();
                    if cells.is_empty() {
                        continue;
                    }
                    let base = format.range.split_ascii_whitespace().next().and_then(a1::parse_range);
                    let first = a1::parse_range(&cells[0]).map(|r| moved_by(&r, -rows, -cols));
                    let (Some(base), Some(first)) = (base, first) else { continue };
                    let there = |f: &str| {
                        let seen = refs::translate(f, i64::from(first.r0) - i64::from(base.r0), i64::from(first.c0) - i64::from(base.c0));
                        self.taken_formula(&fates, &seen, &ws.name, to).or(Some(seen))
                    };
                    let dxf = self.model().get_dxf_for_conditional_formatting(sheet_index as u32, index).ok().flatten();
                    if let Some(input) = rule_input(&rule(&there), dxf) {
                        taken.push((cells.join(" "), input));
                    }
                }
            }
        }

        let brought = match (going.shift.part, going.to) {
            (Some(Part::Left(_, _, rows, cols)), Some((to, _))) => {
                let (rules, formats) = self.written_rules(going.sheet, &[from])?;
                let old = &self.worksheet(going.sheet)?.name;
                let rules = rules.iter().filter_map(|rule| {
                    let cells: Vec<CellRange> = rule.cells.iter().filter_map(|r| refs::common(*r, from)).collect();
                    let first = *cells.first()?;
                    let base = rule.cells.first()?;
                    let there = |f: &str| {
                        let seen = refs::translate(f, i64::from(first.r0) - i64::from(base.r0), i64::from(first.c0) - i64::from(base.c0));
                        self.taken_formula(&fates, &seen, old, to).unwrap_or(seen)
                    };
                    Some(rule.placed(cells.iter().map(|r| moved_by(r, rows, cols)).collect(), there))
                });
                Some(Brought { time: 0, rules: rules.collect(), formats, names: self.sheet_ids() }).filter(|b| !b.rules.is_empty())
            }
            _ => None,
        };

        let mut named: HashMap<SheetId, Named> = HashMap::new();
        for ws in &model.workbook.worksheets {
            let id = ws.sheet_id;
            let log = going.log(id);
            for ((row, col), text) in self.extra(id).map(|e| e.named.iter()).into_iter().flatten() {
                let Some((sheet, r, c)) = going.place(id, *row, *col) else { continue };
                let new = if sheet == id { fates.rewrite(text, &log) } else { self.taken_formula(&fates, text, &ws.name, sheet) };
                named.entry(sheet).or_default().insert((r, c), new.map_or_else(|| text.clone(), Arc::from));
            }
        }
        let named = named.into_iter().map(|(id, n)| (id, Arc::new(n))).collect();
        let used = super::queries::used_bounds(self.worksheet(going.sheet)?).map(|u| CellRange { r0: 0, c0: 0, r1: (u.r1 - 1) as u32, c1: (u.c1 - 1) as u32 });
        Ok(Plan { going, used, fates, repair, names, formats, taken, brought, named, plain })
    }

    /// The sheets and their names.
    pub(super) fn sheet_ids(&self) -> Vec<(SheetId, String)> {
        self.model().workbook.worksheets.iter().map(|ws| (ws.sheet_id, ws.name.clone())).collect()
    }

    /// The formula of a cell that goes to another sheet.
    fn taken_formula(&self, fates: &Fates, text: &str, old: &str, to: SheetId) -> Option<String> {
        Some(fates.taken(text, old, &self.worksheet(to).ok()?.name))
    }

    fn check_move(&self, going: &Going) -> EngineResult<()> {
        let from = going.from();
        let band = matches!(going.shift.part, Some(Part::Band(..)));
        for table in self.meta.tables.iter().filter(|t| t.sheet == going.sheet) {
            if band && overlap(&table.range, &from) {
                return Err(invalid("No se pueden desplazar las celdas de una tabla. Inserta o elimina filas o columnas enteras."));
            }
            if !band && inside(&table.range, &from) {
                return Err(invalid("No se puede mover una tabla entera. Mueve sus filas o columnas insertando y eliminando."));
            }
        }
        if self.pivots(going.sheet).iter().any(|p| overlap(p, &from)) {
            return Err(invalid("No se pueden mover las celdas de una tabla dinámica."));
        }
        let halved = |sheet: SheetId, region: &CellRange| -> EngineResult<()> {
            for (row, col, cell) in self.worksheet(sheet)?.sheet_data.cells() {
                let Cell::ArrayFormula { r, kind: ArrayKind::Cse, .. } = cell.as_ref() else { continue };
                let block = CellRange { r0: (row - 1) as u32, c0: (col - 1) as u32, r1: (row + r.1 - 2) as u32, c1: (col + r.0 - 2) as u32 };
                if overlap(&block, region) && !inside(&block, region) {
                    return Err(array_error());
                }
            }
            Ok(())
        };
        halved(going.sheet, &from)?;
        match (going.shift.part, going.to) {
            (_, Some((to, under))) => halved(to, &under)?,
            (Some(Part::Moved(_, rows, cols)), _) => halved(going.sheet, &moved_by(&from, rows, cols))?,
            _ => {}
        }
        if band {
            for m in &self.worksheet(going.sheet)?.merged_cells {
                let merge = CellRange { r0: (m.row - 1) as u32, c0: (m.column - 1) as u32, r1: (m.last_row() - 1) as u32, c1: (m.last_column() - 1) as u32 };
                if overlap(&merge, &from) && !inside(&merge, &from) {
                    return Err(invalid("No se puede desplazar parte de una celda combinada."));
                }
            }
        }
        Ok(())
    }

    /// Where the conditional formats of a sheet must be after inserting whole rows or columns.
    pub(super) fn spread_formats(&self, sheet: SheetId, shift: Shift) -> EngineResult<Vec<(usize, String)>> {
        let formats = self.worksheet(sheet)?.conditional_formatting.iter().enumerate();
        Ok(formats.filter_map(|(index, f)| shift_rule_cells(&f.range, &[shift], false).map(|range| (index, range))).collect())
    }

    pub(super) fn set_format_cells(&mut self, b: &mut Batch, sheet: SheetId, cells: Vec<(usize, String)>) -> EngineResult<()> {
        let formats = cells.into_iter().filter_map(|(index, range)| {
            let rule = self.worksheet(sheet).ok()?.conditional_formatting.get(index)?.cf_rule.clone();
            Some(Format { sheet, index, now: Some((range, rule)) })
        });
        let formats = formats.collect();
        self.write_formats(b, formats)
    }

    pub(super) fn write_formats(&mut self, b: &mut Batch, formats: Vec<Format>) -> EngineResult<()> {
        for Format { sheet, index, now } in formats.into_iter().rev() {
            let at = self.sheet_index(sheet)?;
            let Some((range, rule)) = now else {
                self.ic(b, |um| um.delete_conditional_formatting(at, index as u32))?;
                continue;
            };
            let is = self.worksheet(sheet)?.conditional_formatting.get(index).map(|f| (f.range.clone(), f.cf_rule.clone()));
            if is == Some((range.clone(), rule.clone())) {
                continue;
            }
            let dxf = self.model().get_dxf_for_conditional_formatting(at, index).ok().flatten();
            if let Some(input) = rule_input(&rule, dxf) {
                self.ic(b, |um| um.update_conditional_formatting(at, index as u32, &range, input))?;
            }
        }
        Ok(())
    }

    /// The conditional formats and the charts of every sheet, when all that changed is what
    /// references mean.
    pub(super) fn follow_references(&mut self, b: &mut Batch, sheet: SheetId, shift: Shift, fates: &Fates) -> EngineResult<()> {
        let mut formats = Vec::new();
        for ws in &self.model().workbook.worksheets {
            let log = if ws.sheet_id == sheet { vec![shift] } else { Vec::new() };
            let rewriter = Rewriter { own: &log, fates, tables: &[] };
            for (index, format) in ws.conditional_formatting.iter().enumerate() {
                let rule = with_formulas(&format.cf_rule, &|f| rewriter.rule_formula(f, &format.range, false));
                formats.push(Format { sheet: ws.sheet_id, index, now: shift_rule_cells(&format.range, &log, false).map(|range| (range, rule)) });
            }
        }
        self.write_formats(b, formats)?;
        for (id, extra) in &mut self.meta.sheets {
            let log = if *id == sheet { vec![shift] } else { Vec::new() };
            for chart in &mut extra.charts {
                if crate::charts::rewrite_chart_refs(&mut chart.draft, |r| fates.rewrite(r, &log)) {
                    chart.from_file = false;
                    b.scope.charts.insert(*id);
                }
            }
        }
        Ok(())
    }

    /// Puts everything as it was planned, once the engine has moved the cells.
    pub(super) fn finish_move(&mut self, b: &mut Batch, plan: Plan) -> EngineResult<()> {
        let Plan { going, used, fates, repair, names, formats, taken, brought, named, plain } = plan;
        self.repair(&repair, false)?;
        b.repairs.push(repair);
        // The engine gives a format to some of the formulas that it writes again.
        for (sheet, row, col) in plain {
            let index = self.sheet_index(sheet)?;
            let xf = self.model().get_cell_style_index(index, row, col).map_err(super::ic_error)?;
            if !self.xf_info(xf).num_fmt.eq_ignore_ascii_case("general") {
                let one = CellRange { r0: (row - 1) as u32, c0: (col - 1) as u32, r1: (row - 1) as u32, c1: (col - 1) as u32 };
                self.ic(b, |um| um.update_range_style(&super::area(index, &one), "num_fmt", "general"))?;
            }
        }

        for (name, scope, formula) in names {
            let same = |n: &ironcalc_base::types::DefinedName| n.name == name && n.sheet_id == scope && n.formula != formula;
            let Some(old) = self.model().workbook.defined_names.iter().find(|n| same(n)).cloned() else { continue };
            let Ok(scope) = scope.map(|id| self.sheet_index(id)).transpose() else { continue };
            let new = DefinedNameEntry { name: name.clone(), scope, formula, hidden: old.hidden, comment: old.comment };
            // The names of the file that the engine does not accept mean nothing to it.
            let _ = self.ic(b, |um| um.update_defined_name(&name, scope, new));
        }

        self.write_formats(b, formats)?;
        if let Some((to, _)) = going.to {
            let at = self.sheet_index(to)?;
            for (range, input) in taken {
                self.ic(b, |um| um.add_conditional_formatting(at, &range, input))?;
            }
        }

        self.empty_places(b, &going, used.unwrap_or(CellRange { r0: 0, c0: 0, r1: 0, c1: 0 }))?;
        let sheets = self.sheet_ids();
        self.meta.clock += 1;
        let time = self.meta.clock;
        let mut notes: Vec<(SheetId, (u32, u32), String)> = Vec::new();
        for (id, _) in &sheets {
            let mut log = going.log(*id);
            log.iter_mut().for_each(|s| s.time = time);
            let named = named.get(id).cloned().unwrap_or_default();
            if log.is_empty() && self.extra(*id).is_none_or(|e| e.charts.is_empty() && e.named == named) {
                continue;
            }
            let extra = self.extra_mut(*id);
            extra.named = named;
            if let (Some(filter), Some(shift)) = (extra.filter.as_mut().filter(|f| f.criteria.is_empty() && f.kept.is_empty()), log.first()) {
                if let (Some(range), false) = (refs::shift_range(filter.range, &[*shift]), matches!(shift.part, Some(Part::Left(..) | Part::Covered(_)))) {
                    filter.range = range;
                }
            }
            for chart in &mut extra.charts {
                if crate::charts::rewrite_chart_refs(&mut chart.draft, |r| fates.rewrite(r, &log)) {
                    chart.from_file = false;
                    b.scope.charts.insert(*id);
                }
            }
            if !log.is_empty() {
                extra.log.extend(log);
                for ((row, col), text) in std::mem::take(&mut extra.comments) {
                    notes.extend(going.place(*id, row, col).map(|(sheet, r, c)| (sheet, (r, c), text)));
                }
            }
        }
        if let (Some(brought), Some((to, _))) = (brought, going.to) {
            self.extra_mut(to).brought.push(Arc::new(Brought { time, ..brought }));
        }
        for (sheet, cell, text) in notes {
            self.extra_mut(sheet).comments.insert(cell, text);
        }
        b.data(going.sheet);
        b.scope.info.insert(going.sheet);
        if let Some((to, _)) = going.to {
            b.data(to);
            b.scope.info.insert(to);
        }
        Ok(())
    }
}

impl WorkbookBackend {
    /// The cells that were left without contents: as new, or like the ones before them when they have
    /// just been inserted. The engine gives them a font of its own.
    fn empty_places(&mut self, b: &mut Batch, going: &Going, used: CellRange) -> EngineResult<()> {
        let index = self.sheet_index(going.sheet)?;
        let Shift { axis, insert, index: at, count, .. } = going.shift;
        let by_row = axis == Axis::Row;
        let places: Vec<CellRange> = match going.shift.part {
            Some(Part::Moved(from, rows, cols)) => refs::left_over(from, moved_by(&from, rows, cols)),
            Some(Part::Left(from, ..)) => vec![from],
            Some(Part::Band(a, z)) => {
                let first = if insert { at } else { (if by_row { used.r1 } else { used.c1 } + 1).saturating_sub(count).max(at) };
                vec![if by_row { CellRange { r0: first, c0: a, r1: first + count - 1, c1: z } } else { CellRange { r0: a, c0: first, r1: z, c1: first + count - 1 } }]
            }
            _ => Vec::new(),
        };
        let before = |this: &Self, row: u32, col: u32| {
            let from = if by_row { (at.checked_sub(1)?, col) } else { (row, at.checked_sub(1)?) };
            this.model().get_style_for_cell(index, ic_row(from.0), ic_col(from.1)).ok()
        };
        for place in places {
            let new = insert && matches!(going.shift.part, Some(Part::Band(..)));
            let like: Vec<Vec<_>> = (place.r0..=place.r1)
                .map(|row| {
                    (place.c0..=place.c1)
                        .map(|col| if new { before(self, row, col) } else { None }.unwrap_or_else(|| self.base_style.clone()))
                        .collect()
                })
                .collect();
            self.write_styles(b, index, place, |row, col, style| {
                if let Some(new) = row.checked_sub(place.r0).and_then(|r| like.get(r as usize)).and_then(|l| l.get(col.checked_sub(place.c0)? as usize)) {
                    *style = new.clone();
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    /// Where the pivot tables of a sheet are.
    pub(super) fn pivots(&self, sheet: SheetId) -> Vec<CellRange> {
        let Some(extra) = self.extra(sheet) else { return Vec::new() };
        let lines: Vec<Shift> = extra.log.iter().filter(|s| s.part.is_none()).copied().collect();
        extra.pivots.iter().flat_map(|p| shift_cells(*p, &lines)).collect()
    }

    /// Reads where they are in the file.
    pub(super) fn read_pivots(&mut self, pkg: &Package) {
        let ids: Vec<SheetId> = self.model().workbook.worksheets.iter().map(|ws| ws.sheet_id).collect();
        for (id, (_, path)) in ids.into_iter().zip(pkg.worksheets()) {
            let mut found = Vec::new();
            for rel in pkg.rels(&path).iter().filter(|r| !r.external && r.rel_type.ends_with("/pivotTable")) {
                let Some(text) = pkg.text(&resolve_target(&path, &rel.target)) else { continue };
                found.extend(xml::elements_upto(&text, 1).iter().find(|e| e.local() == "location").and_then(|e| a1::parse_range(&e.attr("ref")?)));
            }
            if !found.is_empty() {
                self.extra_mut(id).pivots = found.into();
            }
        }
    }
}

/// The rule with its formulas changed.
pub(super) fn with_formulas(rule: &CfRule, change: &dyn Fn(&str) -> Option<String>) -> CfRule {
    let mut rule = rule.clone();
    let apply = |f: &mut String| {
        if let Some(new) = change(f) {
            *f = new;
        }
    };
    match &mut rule {
        CfRule::Formula { formula, .. } => apply(formula),
        CfRule::CellIs { formula, formula2, .. } => {
            apply(formula);
            formula2.iter_mut().for_each(apply);
        }
        _ => {}
    }
    rule
}

/// The rule as the engine takes it, with its format instead of the number of it.
pub(super) fn rule_input(rule: &CfRule, dxf: Option<ironcalc_base::types::Dxf>) -> Option<CfRuleInput> {
    let mut value = serde_json::to_value(rule).ok()?;
    let map = value.as_object_mut()?;
    if map.remove("dxf_id").is_some() {
        map.insert("format".into(), serde_json::to_value(dxf.unwrap_or_default()).ok()?);
    }
    serde_json::from_value(value).ok()
}
