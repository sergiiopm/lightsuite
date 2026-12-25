//! Which formulas may give something else each time they are worked out, because they depend on the
//! time, on chance or on a reference made from a text.

use std::collections::{HashMap, HashSet};

use ironcalc_base::expressions::parser::Node;
use ironcalc_base::types::Cell;
use ironcalc_base::Model;

use super::CellRange;
use crate::charts::refs::{split_areas, split_sheet};
use crate::xlsx_package::a1;

/// Sheet by index, row and column from 1.
pub(super) type Place = (usize, i32, i32);
/// Sheet, first row and column, last row and column.
type Area = (usize, i32, i32, i32, i32);

/// Cells and ranges looked at before giving up: then, all of them may change.
const PATIENCE: usize = 5_000_000;

/// They read cells that their text does not name.
const FROM_TEXT: [&str; 2] = ["INDIRECT(", "OFFSET("];
const NAMES: [&str; 5] = ["TODAY(", "NOW(", "RAND(", "RANDBETWEEN(", "RANDARRAY("];

/// Whether anything in the workbook depends on the time or on chance.
pub(super) fn any(model: &Model<'_>) -> bool {
    let volatile = |f: &str| NAMES.iter().any(|name| f.contains(name));
    let workbook = &model.workbook;
    workbook.worksheets.iter().flat_map(|ws| &ws.shared_formulas).filter_map(super::formulas::text).any(volatile) || workbook.defined_names.iter().any(|n| volatile(&n.formula))
}

/// What a formula reads.
#[derive(Default)]
struct Reads {
    areas: Vec<Area>,
    /// It changes by itself, or reads something that cannot be known.
    changes: bool,
}

struct Reader<'a> {
    model: &'a Model<'a>,
    at: Place,
}

impl Reader<'_> {
    fn read(&self, node: &Node, out: &mut Reads) {
        let row = |absolute: bool, value: i32| if absolute { value } else { value + self.at.1 };
        let col = |absolute: bool, value: i32| if absolute { value } else { value + self.at.2 };
        match node {
            Node::ReferenceKind { sheet_index, absolute_row, absolute_column, row: r, column: c, .. } => {
                let (r, c) = (row(*absolute_row, *r), col(*absolute_column, *c));
                out.areas.push((*sheet_index as usize, r, c, r, c));
            }
            Node::RangeKind { sheet_index, absolute_row1, absolute_column1, row1, column1, absolute_row2, absolute_column2, row2, column2, .. } => {
                let (r, c) = (row(*absolute_row1, *row1), col(*absolute_column1, *column1));
                out.areas.push((*sheet_index as usize, r, c, row(*absolute_row2, *row2), col(*absolute_column2, *column2)));
            }
            Node::OpConcatenateKind { left, right }
            | Node::OpSumKind { left, right, .. }
            | Node::OpProductKind { left, right, .. }
            | Node::OpPowerKind { left, right }
            | Node::CompareKind { left, right, .. } => {
                self.read(left, out);
                self.read(right, out);
            }
            Node::UnaryKind { right, .. } => self.read(right, out),
            Node::ImplicitIntersection { child, .. } | Node::SpillRangeOperator { child } => self.read(child, out),
            Node::LambdaDefKind { body, .. } => self.read(body, out),
            Node::LambdaCallKind { lambda, args } => {
                self.read(lambda, out);
                args.iter().for_each(|a| self.read(a, out));
            }
            Node::FunctionKind { args, .. } => args.iter().for_each(|a| self.read(a, out)),
            Node::DefinedNameKind { formula, .. } => match self.name(formula) {
                Some(areas) => out.areas.extend(areas),
                None => out.changes = true,
            },
            Node::BooleanKind(_)
            | Node::NumberKind(_)
            | Node::StringKind(_)
            | Node::ErrorKind(_)
            | Node::ArrayKind(_)
            | Node::EmptyArgKind
            | Node::NamedVariableKind { .. }
            | Node::WrongReferenceKind { .. }
            | Node::WrongRangeKind { .. } => {}
            _ => out.changes = true,
        }
    }

    /// The cells of a name, when it is only cells or a value.
    fn name(&self, formula: &str) -> Option<Vec<Area>> {
        let formula = formula.trim_start_matches('=');
        if formula.parse::<f64>().is_ok() || (formula.starts_with('"') && formula.ends_with('"') && !formula[1..].trim_end_matches('"').contains('"')) {
            return Some(Vec::new());
        }
        split_areas(formula)
            .into_iter()
            .map(|area| {
                let (sheet, cells) = split_sheet(area);
                let sheet = match sheet {
                    Some(name) => self.model.workbook.worksheets.iter().position(|ws| ws.name.eq_ignore_ascii_case(&name))?,
                    None => self.at.0,
                };
                let CellRange { r0, c0, r1, c1 } = a1::parse_range(cells)?;
                Some((sheet, r0 as i32 + 1, c0 as i32 + 1, r1 as i32 + 1, c1 as i32 + 1))
            })
            .collect()
    }
}

/// Of these cells, the ones that may change by themselves.
pub(super) fn changing(model: &Model<'_>, cells: &[Place]) -> HashSet<Place> {
    if cells.is_empty() || !any(model) {
        return HashSet::new();
    }
    reach(model, cells).unwrap_or_else(|| cells.iter().copied().collect())
}

fn reach(model: &Model<'_>, cells: &[Place]) -> Option<HashSet<Place>> {
    // From each cell or range, what reads it. Both are the same thing here: a range.
    let one = |(s, r, c): Place| (s, r, c, r, c);
    let mut readers: HashMap<Area, Vec<Area>> = HashMap::new();
    let mut seen: HashSet<Area> = cells.iter().map(|c| one(*c)).collect();
    let mut pending: Vec<Area> = seen.iter().copied().collect();
    let mut changes: Vec<Area> = Vec::new();
    let mut work = 0;
    let mut look = |from: Area, to: Area, pending: &mut Vec<Area>| {
        readers.entry(to).or_default().push(from);
        if seen.insert(to) {
            pending.push(to);
        }
    };
    while let Some(area) = pending.pop() {
        let (sheet, r0, c0, r1, c1) = area;
        let Some(ws) = model.workbook.worksheets.get(sheet) else { continue };
        if (r0, c0) != (r1, c1) {
            let last = ws.sheet_data.rows().last().copied().unwrap_or(0).min(r1.max(r0));
            for row in r0.min(r1)..=last {
                for (col, cell) in ws.sheet_data.cells_in_row_between(row, c0.min(c1), c0.max(c1)) {
                    work += 1;
                    if cell.has_formula() || matches!(cell.as_ref(), Cell::SpillCell { .. }) {
                        look(area, one((sheet, row, col)), &mut pending);
                    }
                }
                work += 1;
                if work > PATIENCE {
                    return None;
                }
            }
            continue;
        }
        let Some(cell) = ws.sheet_data.cell(r0, c0) else { continue };
        if let Cell::SpillCell { a, .. } = cell.as_ref() {
            look(area, one((sheet, a.0, a.1)), &mut pending);
            continue;
        }
        let Some(formula) = cell.get_formula() else { continue };
        let (node, _) = model.parsed_formulas.get(sheet).and_then(|p| p.get(formula as usize))?;
        let text = ws.shared_formulas.get(formula as usize).and_then(super::formulas::text);
        let volatile = text.is_none_or(|f| NAMES.iter().chain(&FROM_TEXT).any(|name| f.contains(name)));
        let mut reads = Reads { changes: volatile, ..Reads::default() };
        Reader { model, at: (sheet, r0, c0) }.read(node, &mut reads);
        if reads.changes {
            changes.push(area);
        }
        work += reads.areas.len();
        for to in reads.areas {
            look(area, to, &mut pending);
        }
    }
    let mut reached: HashSet<Area> = changes.iter().copied().collect();
    while let Some(area) = changes.pop() {
        for &reader in readers.get(&area).into_iter().flatten() {
            if reached.insert(reader) {
                changes.push(reader);
            }
        }
    }
    Some(cells.iter().copied().filter(|c| reached.contains(&one(*c))).collect())
}
