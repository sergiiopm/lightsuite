//! What Alt+= writes: which cells are added, and where the totals go. Compared with Excel in
//! `tests/keys.rs`.

use super::types::*;
use crate::xlsx_package::a1::cell_name;

/// What a cell is for a sum.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Addend {
    /// Nothing or a text: it may be between the total and its numbers.
    Gap,
    Number,
    /// A `SUM` or a `SUBTOTAL`, which already has the numbers before it.
    Total,
    /// A date, an error or a logical value: nothing is added from here on.
    Other,
}

pub trait Addends {
    /// The last row and column with something, if there is anything.
    fn last(&self) -> Option<(u32, u32)>;
    fn has(&self, row: u32, col: u32) -> bool;
    fn addend(&self, row: u32, col: u32) -> Addend;
    /// Whether a filter is hiding rows: a total is then only of those that are seen.
    fn filtered(&self) -> bool;
}

/// The arguments that a function can have.
const MOST: usize = 255;

/// Of a line of cells that ends before the total, what is added.
#[derive(Debug, Clone, PartialEq)]
enum Found {
    /// From here to the end, and how far back it could go without adding a total of before again.
    From(u32, u32),
    Totals(Vec<u32>),
}

/// `at` gives the cells of the line, `from..to`. All of them, or only the numbers that go together.
fn found(from: u32, to: u32, whole: bool, at: impl Fn(u32) -> Addend) -> Option<Found> {
    let numeric = |i: &u32| matches!(at(*i), Addend::Number | Addend::Total);
    let last = if whole { (from..to).rev().find(numeric)? } else { (from..to).rev().find(|i| at(*i) != Addend::Gap).filter(numeric)? };
    if at(last) == Addend::Total {
        let totals: Vec<u32> = (from..=last).rev().take_while(|i| whole || numeric(i)).filter(|i| at(*i) == Addend::Total).take(MOST + 1).collect();
        return (totals.len() <= MOST).then_some(Found::Totals(totals));
    }
    let floor = (from..last).rev().find(|i| at(*i) == Addend::Total).map_or(from, |i| i + 1);
    let first = if whole { floor } else { (floor..last).rev().take_while(|i| at(*i) == Addend::Number).last().unwrap_or(last) };
    Some(Found::From(first, floor))
}

/// Totals of several lines side by side, each of `(line, what is added)`. All start at the same place: a
/// gap in one of them does not leave out what is before it.
fn together(lines: &mut [(u32, Found)]) {
    let first = lines.iter().filter_map(|(_, f)| if let Found::From(first, _) = f { Some(*first) } else { None }).min();
    for (_, one) in lines {
        if let (Found::From(from, floor), Some(first)) = (one, first) {
            *from = first.max(*floor);
        }
    }
}

struct Writer<'a, T: Addends> {
    cells: &'a T,
    out: Vec<CellInput>,
}

impl<T: Addends> Writer<'_, T> {
    fn write(&mut self, row: u32, col: u32, what: &Found, down: bool, end: u32) {
        let name = |i: u32| if down { cell_name(i, col) } else { cell_name(row, i) };
        let added = match what {
            Found::From(first, _) if *first == end => name(end),
            Found::From(first, _) => format!("{}:{}", name(*first), name(end)),
            Found::Totals(all) => all.iter().map(|i| name(*i)).collect::<Vec<_>>().join(","),
        };
        let input = if self.cells.filtered() { format!("=SUBTOTAL(9,{added})") } else { format!("=SUM({added})") };
        self.out.push(CellInput { row, col, input, num_fmt: None, typed: None });
    }

    fn above(&self, row: u32, col: u32) -> Option<Found> {
        found(0, row, false, |r| self.cells.addend(r, col))
    }

    fn left(&self, row: u32, col: u32) -> Option<Found> {
        found(0, col, false, |c| self.cells.addend(row, c))
    }

    /// The numbers just above, those just at the left, or the nearest ones above and then at the left.
    fn one(&mut self, row: u32, col: u32) {
        let numeric = |addend| matches!(addend, Addend::Number | Addend::Total);
        let above = self.above(row, col);
        let beside = !(row > 0 && numeric(self.cells.addend(row - 1, col))) && col > 0 && numeric(self.cells.addend(row, col - 1));
        if let (false, Some(what)) = (beside, &above) {
            self.write(row, col, what, true, row - 1);
        } else if let Some(what) = self.left(row, col) {
            self.write(row, col, &what, false, col - 1);
        }
    }

    /// Cells side by side without numbers: a total in each one, of what is above them or at their left.
    fn line(&mut self, range: &CellRange) {
        let down = range.r0 == range.r1;
        let (from, to) = if down { (range.c0, range.c1) } else { (range.r0, range.r1) };
        let mut lines: Vec<(u32, Found)> = (from..=to).filter_map(|i| Some((i, if down { self.above(range.r0, i) } else { self.left(i, range.c0) }?))).collect();
        together(&mut lines);
        for (i, what) in &lines {
            if down {
                self.write(range.r0, *i, what, true, range.r0 - 1);
            } else {
                self.write(*i, range.c0, what, false, range.c0 - 1);
            }
        }
    }
}

/// The last line of a block: empty, for its totals; with numbers; or with something else, and then the
/// totals go after it.
#[derive(Clone, Copy, PartialEq)]
enum Edge {
    Free,
    Numbers,
    Busy,
}

/// The totals for some cells. With one cell, or when there is nothing to add, it is a proposal to go on typing.
pub fn sums(cells: &impl Addends, range: CellRange) -> SumProposal {
    let mut w = Writer { cells, out: Vec::new() };
    let nothing = |w: Writer<_>| SumProposal { edit: true, cells: w.out, selected: range };
    if (range.r0, range.c0) == (range.r1, range.c1) {
        w.one(range.r0, range.c0);
        return nothing(w);
    }
    let Some((last_row, last_col)) = cells.last() else { return nothing(w) };
    // Whole columns and rows, as far as there is something.
    let mut block = range;
    if range.r1 == MAX_ROWS - 1 {
        block.r1 = last_row.max(range.r0);
    }
    if range.c1 == MAX_COLS - 1 {
        block.c1 = last_col.max(range.c0);
    }
    let (rows, cols) = (block.r0..=block.r1.min(last_row), block.c0..=block.c1.min(last_col));
    let numeric = |row, col| matches!(cells.addend(row, col), Addend::Number | Addend::Total);
    let mut in_cols = vec![false; cols.clone().count()];
    let mut in_rows = vec![false; rows.clone().count()];
    for (i, row) in rows.clone().enumerate() {
        for (j, col) in cols.clone().enumerate() {
            if numeric(row, col) {
                in_rows[i] = true;
                in_cols[j] = true;
            }
        }
    }
    let first = |all: &[bool], from: u32| all.iter().position(|yes| *yes).map(|i| from + i as u32);
    let (Some(r0), Some(c0)) = (first(&in_rows, block.r0), first(&in_cols, block.c0)) else {
        if range.r0 == range.r1 || range.c0 == range.c1 {
            w.line(&block);
        }
        return SumProposal { edit: w.out.is_empty(), cells: w.out, selected: range };
    };
    // Without the headers and names that go before the numbers.
    let CellRange { r1, c1, .. } = block;
    let has_number = |all: &[bool], from: u32, i: u32| all.get((i - from) as usize) == Some(&true);
    let edge = |numbers: bool, empty: bool| if numbers { Edge::Numbers } else if empty { Edge::Free } else { Edge::Busy };
    let mut bottom = edge(has_number(&in_rows, block.r0, r1), !(c0..=c1).any(|col| cells.has(r1, col)));
    let mut right = edge(has_number(&in_cols, block.c0, c1), !(r0..=r1).any(|row| cells.has(row, c1)));
    if (bottom, right) == (Edge::Numbers, Edge::Numbers) {
        *(if r1 > r0 { &mut bottom } else { &mut right }) = Edge::Busy;
    }
    let end_row = if bottom == Edge::Free { r1 - 1 } else { r1 };
    let end_col = if right == Edge::Free { c1 - 1 } else { c1 };
    let total_row = match bottom {
        Edge::Numbers => None,
        Edge::Free => Some(r1),
        Edge::Busy => (r1 + 1..MAX_ROWS).find(|row| !(c0..=end_col).any(|col| cells.has(*row, col))),
    };
    let total_col = match right {
        Edge::Numbers => None,
        Edge::Free => Some(c1),
        Edge::Busy => (c1 + 1..MAX_COLS).find(|col| !(r0..=end_row).any(|row| cells.has(row, *col))),
    };
    if let Some(row) = total_row {
        for col in c0..=end_col {
            if let Some(what) = found(r0, end_row + 1, true, |r| cells.addend(r, col)) {
                w.write(row, col, &what, true, end_row);
            }
        }
    }
    if let Some(col) = total_col {
        for row in r0..=end_row {
            if let Some(what) = found(c0, end_col + 1, true, |c| cells.addend(row, c)) {
                w.write(row, col, &what, false, end_col);
            }
        }
        if let Some(row) = total_row {
            w.write(row, col, &Found::From(c0, c0), false, end_col);
        }
    }
    let selected = CellRange { r0, c0, r1: total_row.unwrap_or(r1).max(end_row), c1: total_col.unwrap_or(c1).max(end_col) };
    SumProposal { edit: false, cells: w.out, selected }
}
