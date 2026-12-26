//! The list around a cell: which cells go together, and which of its rows are headers. One rule for
//! whoever needs it: sorting, filters, charts. Compared with Excel in `tests/lists.rs`.

use super::types::*;

/// What tells a header from what is under it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Blank,
    Number,
    Text,
    /// Without any small letter.
    Capitals,
    Bool,
    Error,
}

impl Kind {
    pub fn of_text(text: &str) -> Kind {
        if text.chars().any(char::is_lowercase) || text.trim().is_empty() {
            Kind::Text
        } else {
            Kind::Capitals
        }
    }

    fn is_text(self) -> bool {
        matches!(self, Kind::Text | Kind::Capitals)
    }

    /// Whether it can be the header of what is under it.
    fn heads(self, under: Kind) -> bool {
        match (self, under) {
            (Kind::Text, Kind::Capitals) => false,
            _ => self != under,
        }
    }
}

/// The cells of a sheet, for these rules.
pub trait Cells {
    /// The last row and column with something, if there is anything.
    fn last(&self) -> Option<(u32, u32)>;
    /// Whether any cell of a piece of a row belongs to a list.
    fn row_has(&self, row: u32, c0: u32, c1: u32) -> bool;
    fn has(&self, row: u32, col: u32) -> bool {
        self.row_has(row, col, col)
    }
    fn kind(&self, row: u32, col: u32) -> Kind;
    fn same_look(&self, one: CellAddress, other: CellAddress) -> bool;
}

/// The rectangle around a cell that has an empty border: what Excel calls the current region. Several
/// cells grow in the same way. None when there is nothing in the cell nor beside it.
pub fn around(cells: &impl Cells, seed: CellRange) -> Option<CellRange> {
    let (last_row, last_col) = cells.last()?;
    let mut r = seed;
    // The rows in which the columns beside the rectangle are already known to be empty.
    let (mut left, mut right): (Option<(u32, u32)>, Option<(u32, u32)>) = (None, None);
    loop {
        let before = r;
        while r.r0 > 0 && cells.row_has(r.r0 - 1, r.c0.saturating_sub(1), r.c1 + 1) {
            r.r0 -= 1;
        }
        while r.r1 < last_row && cells.row_has(r.r1 + 1, r.c0.saturating_sub(1), r.c1 + 1) {
            r.r1 += 1;
        }
        let rows = (r.r0.saturating_sub(1), r.r1 + 1);
        let filled = |col: u32, known: Option<(u32, u32)>| {
            (rows.0..=rows.1).any(|row| known.is_none_or(|(from, to)| row < from || row > to) && cells.has(row, col))
        };
        if r.c0 > 0 && filled(r.c0 - 1, left) {
            r.c0 -= 1;
            left = None;
        } else {
            left = Some(rows);
        }
        if r.c1 < last_col && filled(r.c1 + 1, right) {
            r.c1 += 1;
            right = None;
        } else {
            right = Some(rows);
        }
        if r == before {
            break;
        }
    }
    let alone = r.r0 == r.r1 && r.c0 == r.c1;
    (!alone || cells.has(r.r0, r.c0)).then_some(r)
}

/// How many rows at the top of a list Excel takes for headers: none, one or two. The first one is
/// when it is of another kind or looks otherwise than the second, and both when that happens
/// between the second and the third. Its first cell may be empty, as in a table of two ways. The second value is whether it leaves no doubt.
/// Without headers there is no doubt when the first row has something that is not text.
pub fn header_rows(cells: &impl Cells, range: CellRange) -> (u32, bool) {
    // From left to right. A hole in the upper row ends it: that is not a row of headers.
    let change = |row: u32| {
        for col in range.c0..=range.c1 {
            let (up, down) = (cells.kind(row, col), cells.kind(row + 1, col));
            if up == Kind::Blank {
                if col > range.c0 {
                    return None;
                }
                continue;
            }
            if down != Kind::Blank && (up.heads(down) || !cells.same_look(CellAddress { row, col }, CellAddress { row: row + 1, col })) {
                return Some(up.is_text() && !down.is_text());
            }
        }
        None
    };
    let texts = || (range.c0..=range.c1).all(|col| cells.kind(range.r0, col).is_text());
    if range.r0 < range.r1 {
        if let Some(clear) = change(range.r0) {
            return (1, clear && texts());
        }
    }
    if range.r0 + 1 < range.r1 && change(range.r0 + 1).is_some() {
        return (2, false);
    }
    (0, (range.c0..=range.c1).any(|col| matches!(cells.kind(range.r0, col), Kind::Number | Kind::Bool | Kind::Error)))
}

/// Without the empty columns at its sides, which a cell beside a list brings.
pub fn trimmed(cells: &impl Cells, mut range: CellRange) -> CellRange {
    let empty = |col: u32, r: &CellRange| (r.r0..=r.r1).all(|row| !cells.has(row, col));
    while range.c0 < range.c1 && empty(range.c0, &range) {
        range.c0 += 1;
    }
    while range.c1 > range.c0 && empty(range.c1, &range) {
        range.c1 -= 1;
    }
    while range.r0 < range.r1 && !cells.row_has(range.r0, range.c0, range.c1) {
        range.r0 += 1;
    }
    while range.r1 > range.r0 && !cells.row_has(range.r1, range.c0, range.c1) {
        range.r1 -= 1;
    }
    range
}

/// Mirrors `ListInfo` in `contract.ts`.
pub fn info(cells: &impl Cells, range: CellRange) -> ListInfo {
    let (header_rows, sure) = header_rows(cells, range);
    ListInfo { range, header_rows, sure, table: false, wider: None }
}

/// Whole columns can have several lists, a title and a total. When there is something beside them,
/// they stand for the longest list: with all of them, the total would be sorted as one more row.
fn longest(cells: &impl Cells, cut: CellRange) -> CellRange {
    let (mut best, mut beside, mut row) = (cut, false, cut.r0);
    let mut most = 0;
    while row <= cut.r1 {
        if let Some(list) = cells.row_has(row, cut.c0, cut.c1).then(|| around(cells, CellRange { r0: row, r1: row, ..cut })).flatten() {
            beside |= list.c0 < cut.c0 || list.c1 > cut.c1;
            let rows = list.r1 - list.r0 + 1;
            if rows > most {
                (most, best) = (rows, CellRange { r0: list.r0, r1: list.r1, ..cut });
            }
            row = list.r1;
        }
        row += 1;
    }
    if beside { best } else { cut }
}

/// Several cells taken as a list, without what whole columns or rows have of empty.
pub fn several(cells: &impl Cells, range: CellRange) -> Option<ListInfo> {
    let (last_row, last_col) = cells.last()?;
    let mut cut = CellRange { r1: range.r1.min(last_row), c1: range.c1.min(last_col), ..range };
    if cut.r0 > cut.r1 || cut.c0 > cut.c1 {
        return None;
    }
    if range.r1 == MAX_ROWS - 1 || range.c1 == MAX_COLS - 1 {
        cut = trimmed(cells, cut);
        if range.r1 == MAX_ROWS - 1 {
            cut = longest(cells, cut);
        }
    }
    let whole = around(cells, cut).filter(|w| w.c0 < cut.c0 || w.c1 > cut.c1);
    Some(ListInfo { wider: whole, ..info(cells, cut) })
}

/// The part of a list that a filter takes: from its last header.
pub fn for_filter(list: &ListInfo) -> CellRange {
    CellRange { r0: list.range.r0 + list.header_rows.max(1) - 1, ..list.range }
}
