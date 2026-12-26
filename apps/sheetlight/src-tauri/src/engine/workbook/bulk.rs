//! Moving many cells at once.
//!
//! IronCalc moves a cell by typing its contents again, and remembers each change to undo it: with
//! two million cells, sorting took a minute and several gigabytes. Here the cells are moved in a
//! copy of the workbook, a model is made from it, and undoing is going back to the model there
//! was (`Segment`).
//!
//! When rows or columns are inserted or deleted, IronCalc still does it (formulas, merged cells,
//! conditional formats…), but in a workbook without the cells that only have to change place.

use std::collections::HashMap;

use ironcalc_base::expressions::parser::Node;
use ironcalc_base::types::{Cell, SheetData, Workbook, Worksheet};
use ironcalc_base::{Model, UserModel};

use super::history::{Batch, Repair, Segment};
use super::{ic_col, ic_error, ic_row, WorkbookBackend, MODEL_LANGUAGE};
use crate::engine::types::*;
use crate::xlsx_package::patch::refs::translate;
use crate::xlsx_package::patch::Shift;

/// In a workbook with more cells than `BIG`, copying it to move this many or fewer does not pay off.
pub(super) const MANY: usize = 1_000;
const BIG: usize = 100_000;

type Moved = HashMap<i32, Vec<(i32, Cell)>>;

/// Whether `ok(sheet, row, col)` holds for each corner of every reference, where a coordinate is
/// `(is absolute, value)`. `false` for what is not known.
fn references(node: &Node, ok: &impl Fn(u32, (bool, i32), (bool, i32)) -> bool) -> bool {
    let one = |n: &Node| references(n, ok);
    let all = |nodes: &[Node]| nodes.iter().all(one);
    match node {
        Node::BooleanKind(_) | Node::NumberKind(_) | Node::StringKind(_) | Node::ErrorKind(_) | Node::ArrayKind(_) | Node::EmptyArgKind | Node::DefinedNameKind { .. } => true,
        Node::ReferenceKind { sheet_index, absolute_row, absolute_column, row, column, .. } => ok(*sheet_index, (*absolute_row, *row), (*absolute_column, *column)),
        Node::RangeKind { sheet_index, absolute_row1, absolute_column1, row1, column1, absolute_row2, absolute_column2, row2, column2, .. } => {
            ok(*sheet_index, (*absolute_row1, *row1), (*absolute_column1, *column1)) && ok(*sheet_index, (*absolute_row2, *row2), (*absolute_column2, *column2))
        }
        Node::OpRangeKind { left, right }
        | Node::OpConcatenateKind { left, right }
        | Node::OpSumKind { left, right, .. }
        | Node::OpProductKind { left, right, .. }
        | Node::OpPowerKind { left, right }
        | Node::CompareKind { left, right, .. } => one(left) && one(right),
        Node::UnaryKind { right, .. } => one(right),
        Node::ImplicitIntersection { child, .. } => one(child),
        Node::FunctionKind { args, .. } => all(args),
        _ => false,
    }
}

/// Whether a formula says the same in another workbook: it names only cells of its own sheet, and
/// without the name of the sheet.
pub(super) fn stands_alone(node: &Node) -> bool {
    alone_with(node, &[])
}

/// `known` are the names that a `LET` around it defines. One that nobody defined is a
/// variable too for the engine.
fn alone_with(node: &Node, known: &[String]) -> bool {
    let stands_alone = |node: &Node| alone_with(node, known);
    let all = |nodes: &[Node]| nodes.iter().all(stands_alone);
    match node {
        Node::BooleanKind(_) | Node::NumberKind(_) | Node::StringKind(_) | Node::ErrorKind(_) | Node::ArrayKind(_) | Node::EmptyArgKind => true,
        Node::ReferenceKind { sheet_name, .. } | Node::RangeKind { sheet_name, .. } => sheet_name.is_none(),
        Node::OpRangeKind { left, right }
        | Node::OpIntersectKind { left, right }
        | Node::OpConcatenateKind { left, right }
        | Node::OpSumKind { left, right, .. }
        | Node::OpProductKind { left, right, .. }
        | Node::OpPowerKind { left, right }
        | Node::CompareKind { left, right, .. } => stands_alone(left) && stands_alone(right),
        Node::UnaryKind { right, .. } => stands_alone(right),
        Node::ImplicitIntersection { child, .. } | Node::SpillRangeOperator { child } => stands_alone(child),
        Node::OpUnionKind(nodes) => all(nodes),
        // The engine does not say which function it is in any other way.
        Node::FunctionKind { kind, args } if format!("{kind:?}") == "Let" => {
            let mut known = known.to_vec();
            args.chunks(2).all(|pair| match pair {
                [Node::NamedVariableKind { name, .. }, value] => {
                    let alone = alone_with(value, &known);
                    known.push(name.to_lowercase());
                    alone
                }
                other => other.iter().all(|node| alone_with(node, &known)),
            })
        }
        Node::FunctionKind { args, .. } => all(args),
        Node::NamedVariableKind { name, .. } => known.contains(&name.to_lowercase()),
        Node::LambdaCallKind { lambda, args } => stands_alone(lambda) && all(args),
        _ => false,
    }
}

/// The sheet with other cells.
fn with_cells(ws: &Worksheet, sheet_data: SheetData) -> Worksheet {
    Worksheet {
        dimension: ws.dimension.clone(),
        cols: ws.cols.clone(),
        rows: ws.rows.clone(),
        name: ws.name.clone(),
        sheet_data,
        shared_formulas: ws.shared_formulas.clone(),
        sheet_id: ws.sheet_id,
        state: ws.state.clone(),
        color: ws.color.clone(),
        merged_cells: ws.merged_cells.clone(),
        comments: ws.comments.clone(),
        frozen_rows: ws.frozen_rows,
        frozen_columns: ws.frozen_columns,
        show_grid_lines: ws.show_grid_lines,
        conditional_formatting: ws.conditional_formatting.clone(),
        links: ws.links.clone(),
        auto_filter: ws.auto_filter.clone(),
    }
}

/// The workbook with another sheet in the place of one, which is not copied.
fn with_sheet(workbook: &Workbook, index: usize, sheet: Worksheet) -> Workbook {
    let mut sheet = Some(sheet);
    Workbook {
        shared_strings: workbook.shared_strings.clone(),
        defined_names: workbook.defined_names.clone(),
        named_functions: workbook.named_functions.clone(),
        worksheets: workbook.worksheets.iter().enumerate().map(|(i, ws)| if i == index { sheet.take().unwrap_or_else(|| ws.clone()) } else { ws.clone() }).collect(),
        styles: workbook.styles.clone(),
        name: workbook.name.clone(),
        settings: workbook.settings.clone(),
        metadata: workbook.metadata.clone(),
        tables: workbook.tables.clone(),
        theme: workbook.theme.clone(),
    }
}

pub(super) fn array_error() -> EngineError {
    EngineError::new(EngineErrorCode::InvalidOp, "No se puede cambiar parte de una matriz.")
}

impl WorkbookBackend {
    fn model_of(workbook: Workbook) -> EngineResult<UserModel<'static>> {
        let mut um = UserModel::from_model(Model::from_workbook(workbook, MODEL_LANGUAGE).map_err(ic_error)?);
        um.pause_evaluation();
        let _ = um.flush_send_queue();
        Ok(um)
    }

    /// Goes on with another workbook. The model there was stays in the batch, to undo.
    fn go_on_with(&mut self, b: &mut Batch, workbook: Workbook) -> EngineResult<()> {
        let mut other = Self::model_of(workbook)?;
        self.exchange(&mut other);
        b.done.push(Segment { iron: std::mem::take(&mut b.iron), repairs: std::mem::take(&mut b.repairs), other: Box::new(other) });
        Ok(())
    }

    /// Changes the model for another one, with what was known by its style numbers.
    pub(super) fn exchange(&mut self, other: &mut UserModel<'static>) {
        std::mem::swap(&mut self.um, other);
        // The sheet on show is of the view, not of the workbook. It may be gone: then it is the first one.
        let _ = self.um.set_selected_sheet(other.get_selected_sheet());
        self.xf_cache.borrow_mut().clear();
        self.styles.borrow_mut().forget_xf();
    }

    /// Moves whole rows of a range: `(to, from)`, 0-based. As in Excel, an array formula of several
    /// cells cannot be broken up.
    pub(super) fn permute_rows(&mut self, b: &mut Batch, sheet: SheetId, range: CellRange, moves: &[(u32, u32)]) -> EngineResult<()> {
        let index = self.sheet_index(sheet)? as usize;
        let model = self.model();
        let ws = &model.workbook.worksheets[index];
        let parsed = model.parsed_formulas.get(index);
        let (c0, c1) = (ic_col(range.c0), ic_col(range.c1));
        let from_of: HashMap<i32, i32> = moves.iter().map(|(to, from)| (ic_row(*to), ic_row(*from))).collect();

        let mut data = ws.sheet_data.clone();
        // Copies of formulas that would reach out of the sheet.
        let mut broken: Vec<((i32, i32), i32)> = Vec::new();
        for (&to, &from) in &from_of {
            let mut cells: Vec<(i32, Cell)> = ws.sheet_data.cells_in_row(to).into_iter().filter(|(col, _)| !(c0..=c1).contains(col)).map(|(col, cell)| (col, cell.into_owned())).collect();
            for (col, cell) in ws.sheet_data.cells_in_row_between(from, c0, c1) {
                match cell.as_ref() {
                    Cell::SpillCell { .. } => return Err(array_error()),
                    Cell::ArrayFormula { r, .. } if *r != (1, 1) => return Err(array_error()),
                    // The formula of a cell is written from the cell, so it is the same in another
                    // row, unless it reaches above the first or below the last.
                    Cell::CellFormula { f, .. } | Cell::ArrayFormula { f, .. } => {
                        let inside = |_, row: (bool, i32), _| row.0 || (1..=MAX_ROWS as i32).contains(&(row.1 + to));
                        if !parsed.and_then(|p| p.get(*f as usize)).is_some_and(|(node, _)| references(node, &inside)) {
                            if matches!(cell.as_ref(), Cell::ArrayFormula { .. }) {
                                return Err(array_error());
                            }
                            broken.push(((to, col), from));
                        }
                    }
                    _ => {}
                }
                cells.push((col, cell.into_owned()));
            }
            data.set_row(to, cells);
        }
        let mut named = Vec::new();
        for (to, from) in moves {
            for (row, col) in self.extra(sheet).map(|e| &e.named).into_iter().flat_map(|n| n.range((*from, range.c0)..=(*from, range.c1)).map(|(at, _)| *at)) {
                if let Some(text) = self.named_formula(sheet, row, col) {
                    named.push(((*to, col), translate(&text, i64::from(*to) - i64::from(row), 0)));
                }
            }
        }
        let to_of: HashMap<i32, i32> = from_of.iter().map(|(to, from)| (*from, *to)).collect();
        let mut new = with_cells(ws, data);
        new.links = ws
            .links
            .iter()
            .map(|((row, col), link)| {
                let row = if (c0..=c1).contains(col) { *to_of.get(row).unwrap_or(row) } else { *row };
                ((row, *col), link.clone())
            })
            .collect();
        let workbook = with_sheet(&model.workbook, index, new);
        let mut copies = Vec::new();
        for (to, from) in broken {
            copies.push((to, (from, to.1), self.read_cells(index as u32, (from, to.1, from, to.1))?));
        }
        self.go_on_with(b, workbook)?;
        for (to, (row, col), cell) in copies {
            self.paste_cells(b, index as u32, to, index as u32, (row, col, row, col), &cell, false)?;
        }
        self.follow_tables(b, sheet, named)?;
        Ok(())
    }

    /// Takes out of the sheet the cells that an insertion or a deletion only moves, or takes away.
    /// `None` when they are few.
    pub(super) fn take_out(&mut self, b: &mut Batch, sheet: SheetId, shift: Shift) -> EngineResult<Option<Moved>> {
        let index = self.sheet_index(sheet)? as usize;
        let model = self.model();
        let ws = &model.workbook.worksheets[index];
        let parsed = model.parsed_formulas.get(index);
        let by_row = shift.axis == Axis::Row;
        let first = shift.index as i32 + 1;
        let by = shift.count as i32;
        // From here on they move, and by this much.
        let (rest, by) = if shift.insert { (first, by) } else { (first + by, -by) };

        let cells: usize = model.workbook.worksheets.iter().map(|ws| ws.sheet_data.rows().into_iter().map(|r| ws.sheet_data.columns_in_row(r).len()).sum::<usize>()).sum();
        // IronCalc does not undo well what it does to array formulas.
        let arrays = || {
            ws.sheet_data.cells().into_iter().any(|(_, _, c)| matches!(c.as_ref(), Cell::SpillCell { .. }) || matches!(c.as_ref(), Cell::ArrayFormula { r, .. } if *r != (1, 1)))
        };
        let few = if self.many == MANY && (cells <= BIG || arrays()) { 0 } else { self.many };
        let mut many = 0;
        for row in ws.sheet_data.rows() {
            if !by_row {
                many += ws.sheet_data.columns_in_row(row).iter().filter(|c| **c >= first).count();
            } else if row >= first {
                many += ws.sheet_data.columns_in_row(row).len();
            }
            if many > few {
                break;
            }
        }
        if many <= few {
            return Ok(None);
        }

        let mut moved = Moved::new();
        let mut kept = SheetData::new();
        for row in ws.sheet_data.rows() {
            if by_row && row < first {
                kept.set_row(row, ws.sheet_data.cells_in_row(row).into_iter().map(|(col, cell)| (col, cell.into_owned())));
                continue;
            }
            let mut stay = Vec::new();
            let mut go = Vec::new();
            for (col, cell) in ws.sheet_data.cells_in_row(row) {
                let at = if by_row { row } else { col };
                if at < first {
                    stay.push((col, cell.into_owned()));
                    continue;
                }
                let only_moves = match cell.as_ref() {
                    Cell::SpillCell { .. } => false,
                    Cell::ArrayFormula { r, .. } if *r != (1, 1) => false,
                    Cell::CellFormula { f, .. } | Cell::ArrayFormula { f, .. } if at >= rest => {
                        // References have to go with the cell, or be to a fixed place that stays.
                        let follows = |target: u32, r: (bool, i32), c: (bool, i32)| {
                            let (absolute, value) = if by_row { r } else { c };
                            if target as usize != index {
                                absolute
                            } else if absolute {
                                value < first
                            } else {
                                value + at >= rest
                            }
                        };
                        parsed.and_then(|p| p.get(*f as usize)).is_some_and(|(node, _)| references(node, &follows))
                    }
                    _ => true,
                };
                if !only_moves {
                    stay.push((col, cell.into_owned()));
                } else {
                    // The deleted ones are not needed again.
                    go.extend((at >= rest).then(|| (if by_row { col } else { col + by }, cell.into_owned())));
                }
            }
            if !stay.is_empty() || !by_row || go.is_empty() {
                kept.set_row(row, stay);
            }
            if !go.is_empty() {
                moved.insert(if by_row { row + by } else { row }, go);
            }
        }
        let workbook = with_sheet(&model.workbook, index, with_cells(ws, kept));
        self.go_on_with(b, workbook)?;
        Ok(Some(moved))
    }

    /// Puts back in their new place the cells of `take_out`.
    pub(super) fn put_back(&mut self, b: &mut Batch, sheet: SheetId, moved: Moved) -> EngineResult<()> {
        let index = self.sheet_index(sheet)? as usize;
        let ws = &self.model().workbook.worksheets[index];
        let mut data = ws.sheet_data.clone();
        for (row, cells) in moved {
            // Of two in the same place the last one stays. The other one can only be a format written
            // over a whole merged cell.
            let there: Vec<(i32, Cell)> = data.cells_in_row(row).into_iter().map(|(col, cell)| (col, cell.into_owned())).collect();
            data.set_row(row, there.into_iter().chain(cells));
        }
        let workbook = with_sheet(&self.model().workbook, index, with_cells(ws, data));
        let mut other = Self::model_of(workbook)?;
        self.exchange(&mut other);
        // Nothing that was done to the workbook without the cells is of use to undo.
        b.iron = 0;
        b.repairs = Vec::<Repair>::new();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::engine::backend::DocumentBackend;

    /// Everything there is in the workbook, in words, except the format of what is empty.
    fn all(doc: &WorkbookBackend) -> BTreeMap<String, String> {
        let model = doc.model();
        let mut out = BTreeMap::new();
        for (index, ws) in model.workbook.worksheets.iter().enumerate() {
            for (row, col, cell) in ws.sheet_data.cells() {
                let style = super::super::style_at(&model.workbook.styles, cell.get_style());
                if matches!(cell.as_ref(), Cell::EmptyCell { .. }) && (cell.get_style() == 0 || ws.cols.iter().any(|c| (c.min..=c.max).contains(&col) && c.style == Some(cell.get_style()))) {
                    continue;
                }
                let formula = model.get_cell_formula(index as u32, row, col).unwrap();
                let value = super::super::display::raw_value(&cell, &model.workbook.shared_strings);
                // Typing an address again makes it look like a link.
                let address = matches!(&value, super::super::display::RawValue::Text(t) if t.contains('@') || t.contains("://") || t.starts_with("www."));
                let style = style.filter(|_| !address);
                out.insert(format!("{} {row} {col}", ws.name), format!("{value:?} {formula:?} {style:?}"));
            }
            let mut links: Vec<_> = ws.links.iter().map(|l| format!("{l:?}")).collect();
            links.sort();
            let mut merged: Vec<_> = ws.merged_cells.iter().map(|m| (m.row, m.column, m.width, m.height)).collect();
            merged.sort_unstable();
            out.insert(ws.name.clone(), format!("{links:?} {merged:?} {:?} {:?} {:?} {:?}", ws.rows, ws.cols, ws.conditional_formatting, doc.extra(ws.sheet_id)));
        }
        out.insert("names".into(), format!("{:?}", model.workbook.defined_names));
        out
    }

    /// What typing cells again does and moving them does not: a place where there was an address
    /// keeps the look of a link, and sorting repeats the conditional formats of the rows.
    fn forgive(typed: &mut BTreeMap<String, String>, moved: &BTreeMap<String, String>, sorts: bool) {
        for (key, value) in typed.iter_mut() {
            let same = |sep: &str| moved.get(key).is_some_and(|m| m.split(sep).next() == value.split(sep).next());
            let link = value.contains("u: true") && value.contains("color: Theme(10");
            if (link && same(" Some(Style")) || (sorts && value.contains("ConditionalFormatting {") && same("[ConditionalFormatting")) {
                value.clone_from(&moved[key]);
            }
        }
        typed.retain(|key, value| moved.contains_key(key) || !(value.starts_with("Empty") && value.contains("color: Theme(10")));
    }

    fn differences(a: &BTreeMap<String, String>, b: &BTreeMap<String, String>) -> Vec<String> {
        let keys: std::collections::BTreeSet<&String> = a.keys().chain(b.keys()).collect();
        keys.into_iter().filter(|k| a.get(*k) != b.get(*k)).map(|k| format!("{k}\n    {:?}\n    {:?}", a.get(k), b.get(k))).collect()
    }

    /// The same edits cell by cell and at once, undone and redone, on every workbook of the corpus
    /// (and of the folder `SHEETLIGHT_WORKBOOKS`).
    #[test]
    fn moving_at_once_is_the_same() {
        let mut folders = vec![std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests"))];
        folders.extend(std::env::var_os("SHEETLIGHT_WORKBOOKS").map(Into::into));
        let (mut done, mut wrong) = (0, Vec::new());
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    folders.push(path);
                    continue;
                }
                if !path.extension().is_some_and(|e| e == "xlsx" || e == "xlsm") || std::fs::metadata(&path).unwrap().len() > 300_000 {
                    continue;
                }
                let Ok(original) = crate::xlsx_package::inspect(&std::fs::read(&path).unwrap()) else { continue };
                let open = |many| WorkbookBackend::open(&original, "x").map(|mut doc| {
                    doc.many = many;
                    doc
                });
                let Ok(first) = open(0) else { continue };
                let arrays = first.model().workbook.worksheets.iter().any(|ws| ws.sheet_data.cells().into_iter().any(|(_, _, c)| matches!(c.as_ref(), Cell::SpillCell { .. })));
                if super::super::volatile::any(first.model()) {
                    continue;
                }
                for sheet in first.model().workbook.worksheets.iter().map(|ws| ws.sheet_id).take(3) {
                    let range = CellRange { r0: 1, c0: 0, r1: 11, c1: 6 };
                    let ops = [
                        vec![EngineOp::InsertRows { sheet, index: 2, count: 2 }],
                        vec![EngineOp::DeleteRows { sheet, index: 3, count: 1 }],
                        vec![EngineOp::InsertCols { sheet, index: 1, count: 1 }],
                        vec![EngineOp::DeleteCols { sheet, index: 1, count: 2 }],
                        vec![EngineOp::Sort { sheet, range, keys: vec![SortKey { col: 1, ascending: false }], has_header: false }],
                        vec![
                            EngineOp::SetCells { sheet, cells: vec![CellInput { row: 60, col: 2, input: "7.5".into(), num_fmt: None, typed: None }] },
                            EngineOp::InsertRows { sheet, index: 0, count: 1 },
                            EngineOp::Sort { sheet, range, keys: vec![SortKey { col: 0, ascending: true }], has_header: true },
                            EngineOp::DeleteCols { sheet, index: 0, count: 1 },
                        ],
                    ];
                    for ops in ops {
                        let (mut one_by_one, mut at_once) = (open(usize::MAX).unwrap(), open(0).unwrap());
                        let before = all(&at_once);
                        let (a, b) = (one_by_one.apply(&ops), at_once.apply(&ops));
                        let mut note = |what: &str, found: Vec<String>| {
                            if !found.is_empty() {
                                wrong.push(format!("{} {:?}: {what} {}\n  {}", path.display(), ops[0], found.len(), found.iter().take(3).cloned().collect::<Vec<_>>().join("\n  ")));
                            }
                        };
                        // Undoing is still looked at.
                        if a.is_ok() != b.is_ok() && !arrays {
                            note("result", vec![format!("{a:?} {b:?}")]);
                        }
                        let after = all(&at_once);
                        let mut typed = all(&one_by_one);
                        forgive(&mut typed, &after, ops.iter().any(|op| matches!(op, EngineOp::Sort { .. })));
                        if !arrays {
                            note("after", differences(&typed, &after));
                        }
                        if b.is_ok() {
                            note("undo", at_once.undo().err().map(|e| format!("{e:?}")).into_iter().collect());
                            note("undone", differences(&before, &all(&at_once)));
                            note("redo", at_once.redo().err().map(|e| format!("{e:?}")).into_iter().collect());
                            note("redone", differences(&after, &all(&at_once)));
                        } else {
                            note("refused", differences(&before, &after));
                        }
                        done += 1;
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{} of {done}\n{}", wrong.len(), wrong.join("\n"));
        println!("{done} edits");
    }
}
