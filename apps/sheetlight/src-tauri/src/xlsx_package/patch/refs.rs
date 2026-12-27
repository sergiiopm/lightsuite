//! References inside formula text, rewritten without parsing the formula: strings, names,
//! functions, structured references and other workbooks pass through untouched.

use std::borrow::Cow;
use std::collections::HashMap;

use crate::engine::types::{Axis, CellRange, MAX_COLS, MAX_ROWS};
use crate::xlsx_package::a1;

/// Rows or columns inserted into or deleted from a sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shift {
    pub axis: Axis,
    pub insert: bool,
    /// 0-based first row or column.
    pub index: u32,
    pub count: u32,
    /// The rows of data of a table that grows with this insertion, at one of its edges. What refers
    /// to all of them refers to the new ones too.
    pub table: Option<CellRange>,
    /// Not whole rows or columns, but some cells.
    pub part: Option<Part>,
    /// Which change of the workbook it is, in order.
    pub time: u32,
}

/// Cells that move without the rest of their rows and columns.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// Only the cells between these columns (or rows, when columns move).
    Band(u32, u32),
    /// Cut and pasted this far away, in the same sheet.
    Moved(CellRange, i32, i32),
    /// Cut and pasted in another sheet, given by its id.
    Left(CellRange, u32, i32, i32),
    /// Under cells that came from another sheet.
    Covered(CellRange),
    /// Nothing moves: a table without totals (all its cells, and whether the first ones are headers)
    /// takes these many rows under it, or columns on its right.
    Grown { table: CellRange, header: bool, rows: u32, cols: u32 },
    /// Nothing moves: some cells got the conditional formats and validations of others of this sheet.
    Copied(Copied),
    /// Nothing moves: some cells lost their conditional formats and, with `true`, their validations.
    Cleared(CellRange, bool),
}

/// Cells copied, as many times as they fit in `under`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Copied {
    pub from: CellRange,
    pub under: CellRange,
    /// Filled from the cells beside them, which count from there.
    pub fill: bool,
    /// Rows as columns.
    pub turned: bool,
    /// Validations too, not only formats.
    pub all: bool,
}

/// Where the lines `a..=b` of each `size` ones land between `first` and `last`.
fn repeated((a, b): (u32, u32), size: u32, anchor: u32, (first, last): (u32, u32), fill: bool) -> Vec<(u32, u32)> {
    if a == 0 && b + 1 == size {
        return vec![(first, last)];
    }
    // Without the rows that a filter hid, nobody knows which ones these are.
    if !fill && size > last - first + 1 {
        return Vec::new();
    }
    let (size, low, high) = (i64::from(size), i64::from(first), i64::from(last));
    let mut at = low - (low - i64::from(anchor)).rem_euclid(size);
    let mut out = Vec::new();
    while at <= high {
        let (start, end) = ((at + i64::from(a)).max(low), (at + i64::from(b)).min(high));
        if start <= end {
            out.push((start as u32, end as u32));
        }
        at += size;
    }
    out
}

impl Copied {
    /// The cells that get what these ones had.
    pub fn images(&self, cells: &[CellRange]) -> Vec<CellRange> {
        /// More pieces than this are not a rule that anybody could read.
        const MOST: usize = 5_000;
        let mut out = Vec::new();
        for r in cells.iter().filter_map(|r| common(*r, self.from)) {
            let mut lines = [
                ((r.r0 - self.from.r0, r.r1 - self.from.r0), self.from.r1 - self.from.r0 + 1),
                ((r.c0 - self.from.c0, r.c1 - self.from.c0), self.from.c1 - self.from.c0 + 1),
            ];
            if self.turned {
                lines.swap(0, 1);
            }
            let anchor = if self.fill { self.from } else { self.under };
            let rows = repeated(lines[0].0, lines[0].1, anchor.r0, (self.under.r0, self.under.r1), self.fill);
            let cols = repeated(lines[1].0, lines[1].1, anchor.c0, (self.under.c0, self.under.c1), self.fill);
            if out.len() + rows.len() * cols.len() > MOST {
                return Vec::new();
            }
            out.extend(rows.iter().flat_map(|(r0, r1)| cols.iter().map(|(c0, c1)| CellRange { r0: *r0, c0: *c0, r1: *r1, c1: *c1 })));
        }
        joined(out)
    }

    /// Whether the cells go to the rule of the ones copied, instead of getting another one like it:
    /// when they were in it already, or are just under it or over it.
    pub fn widens(&self, rule: &[CellRange]) -> bool {
        self.fill
            || rule.iter().any(|r| common(*r, self.under).is_some())
            || self.images(rule).iter().any(|i| rule.iter().any(|r| (i.c0, i.c1) == (r.c0, r.c1) && (i.r0 == r.r1 + 1 || i.r1 + 1 == r.r0)))
    }
}

/// The cells of a list that are not in `hole`.
fn outside(cells: &[CellRange], hole: CellRange) -> Vec<CellRange> {
    let mut out = Vec::new();
    cells.iter().for_each(|r| without(*r, hole, &mut out));
    out
}

/// The cells of a rule after copying or clearing some. `None` for the other changes.
fn copied_rule(rule: &[CellRange], shift: &Shift, validation: bool) -> Option<Vec<CellRange>> {
    match shift.part? {
        Part::Copied(c) if c.all || !validation => {
            let mut now = outside(rule, c.under);
            if c.widens(rule) {
                now.extend(c.images(rule));
            }
            Some(joined(now))
        }
        Part::Cleared(under, all) if all || !validation => Some(outside(rule, under)),
        Part::Copied(_) | Part::Cleared(..) => Some(rule.to_vec()),
        _ => None,
    }
}

impl Shift {
    /// Whether it may change the cells of a rule. Only for the changes that copy or clear.
    pub fn reaches(&self, rule: &[CellRange]) -> bool {
        match self.part {
            Some(Part::Copied(c)) => rule.iter().any(|r| common(*r, c.under).is_some() || common(*r, c.from).is_some()),
            Some(Part::Cleared(under, _)) => rule.iter().any(|r| common(*r, under).is_some()),
            _ => true,
        }
    }
}

/// Where a cell of a rule is now, if it has not lost it.
pub fn shift_rule_cell(cell: (u32, u32), log: &[Shift], validation: bool) -> Option<(u32, u32)> {
    let mut at = CellRange { r0: cell.0, c0: cell.1, r1: cell.0, c1: cell.1 };
    for shift in log {
        at = match shift.part {
            Some(Part::Copied(Copied { under, all, .. }) | Part::Cleared(under, all)) if all || !validation => common(at, under).is_none().then_some(at)?,
            _ => *shift_cells(at, std::slice::from_ref(shift)).first()?,
        };
    }
    Some((at.r0, at.c0))
}

fn inside(r: CellRange, of: CellRange) -> bool {
    of.r0 <= r.r0 && r.r1 <= of.r1 && of.c0 <= r.c0 && r.c1 <= of.c1
}

fn by(r: CellRange, rows: i32, cols: i32) -> CellRange {
    let step = |v: u32, by: i32| (i64::from(v) + i64::from(by)).max(0) as u32;
    CellRange { r0: step(r.r0, rows), c0: step(r.c0, cols), r1: step(r.r1, rows), c1: step(r.c1, cols) }
}

pub fn common(a: CellRange, b: CellRange) -> Option<CellRange> {
    let r = CellRange { r0: a.r0.max(b.r0), c0: a.c0.max(b.c0), r1: a.r1.min(b.r1), c1: a.c1.min(b.c1) };
    (r.r0 <= r.r1 && r.c0 <= r.c1).then_some(r)
}

/// A range without the cells that go away, when they are a whole side of it: a range has no holes.
/// With `beyond`, only when they are also outside of it on that side.
fn trimmed(r: CellRange, gone: CellRange, beyond: bool) -> Option<CellRange> {
    if inside(r, gone) {
        return None;
    }
    let past = |out: bool| !beyond || out;
    if gone.c0 <= r.c0 && r.c1 <= gone.c1 {
        if gone.r0 <= r.r0 && gone.r1 >= r.r0 && past(gone.r0 < r.r0) {
            return Some(CellRange { r0: gone.r1 + 1, ..r });
        }
        if gone.r1 >= r.r1 && gone.r0 <= r.r1 && past(gone.r1 > r.r1) {
            return Some(CellRange { r1: gone.r0 - 1, ..r });
        }
    }
    if gone.r0 <= r.r0 && r.r1 <= gone.r1 {
        if gone.c0 <= r.c0 && gone.c1 >= r.c0 && past(gone.c0 < r.c0) {
            return Some(CellRange { c0: gone.c1 + 1, ..r });
        }
        if gone.c1 >= r.c1 && gone.c0 <= r.c1 && past(gone.c1 > r.c1) {
            return Some(CellRange { c1: gone.c0 - 1, ..r });
        }
    }
    Some(r)
}

impl Part {
    /// What a reference to `r` refers to after the cells moved, as in Excel.
    fn range(&self, shift: &Shift, r: CellRange) -> Option<CellRange> {
        match *self {
            Part::Band(from, to) => {
                let whole = Shift { part: None, ..*shift };
                let (low, high) = if shift.axis == Axis::Row { (r.c0, r.c1) } else { (r.r0, r.r1) };
                if from <= low && high <= to {
                    shift_range(r, &[whole])
                } else if shift.insert {
                    Some(r)
                } else {
                    let (first, last) = (shift.index, shift.index + shift.count - 1);
                    let gone = if shift.axis == Axis::Row { CellRange { r0: first, c0: from, r1: last, c1: to } } else { CellRange { r0: from, c0: first, r1: to, c1: last } };
                    trimmed(r, gone, false)
                }
            }
            Part::Moved(from, rows, cols) => {
                if inside(r, from) {
                    return Some(by(r, rows, cols));
                }
                let under = by(from, rows, cols);
                let Some(taken) = common(r, from) else { return trimmed(r, under, true) };
                let Some(rest) = trimmed(r, from, false).filter(|rest| *rest != r) else {
                    return trimmed(r, under, true);
                };
                // A side of the range that moves along it takes it longer or shorter, unless it goes
                // past the other side.
                let along = (cols == 0 && from.c0 <= r.c0 && r.c1 <= from.c1) || (rows == 0 && from.r0 <= r.r0 && r.r1 <= from.r1);
                let first = rest.r0 > r.r0 || rest.c0 > r.c0;
                let away = if first { rows < 0 || cols < 0 } else { rows > 0 || cols > 0 };
                let moved = by(taken, rows, cols);
                if along && (away || common(r, under).is_some()) {
                    Some(CellRange { r0: rest.r0.min(moved.r0), c0: rest.c0.min(moved.c0), r1: rest.r1.max(moved.r1), c1: rest.c1.max(moved.c1) })
                } else {
                    (!inside(r, under)).then_some(r)
                }
            }
            Part::Left(from, ..) => trimmed(r, from, false),
            Part::Covered(under) => trimmed(r, under, true),
            Part::Copied(_) | Part::Cleared(..) => Some(r),
            // What refers to all the rows of data, with or without the headers, refers to the new ones.
            Part::Grown { table, header, rows, .. } => {
                let all = r.r1 == table.r1 && (r.r0 == table.r0 || (header && r.r0 == table.r0 + 1));
                let grows = all && table.c0 <= r.c0 && r.c1 <= table.c1;
                Some(CellRange { r1: r.r1 + if grows { rows } else { 0 }, ..r })
            }
        }
    }

    /// What becomes of a list of cells that need not be together.
    fn cells(&self, shift: &Shift, r: CellRange) -> Vec<CellRange> {
        let mut out = Vec::new();
        match *self {
            Part::Band(from, to) => {
                let band = if shift.axis == Axis::Row { CellRange { r0: 0, c0: from, r1: MAX_ROWS - 1, c1: to } } else { CellRange { r0: from, c0: 0, r1: to, c1: MAX_COLS - 1 } };
                let Some(cells) = common(r, band) else { return vec![r] };
                // Excel leaves the rule where cells are deleted from the middle of its range.
                let last = shift.index + shift.count - 1;
                let deleted = if shift.axis == Axis::Row { cells.r0 >= shift.index && cells.r1 <= last } else { cells.c0 >= shift.index && cells.c1 <= last };
                if cells != r && !shift.insert && deleted {
                    return vec![r];
                }
                if cells == r {
                    return self.range(shift, r).into_iter().collect();
                }
                without(r, band, &mut out);
                out.extend(self.range(shift, cells));
            }
            Part::Moved(from, rows, cols) => {
                if let Some(rest) = trimmed(r, by(from, rows, cols), true) {
                    without(rest, from, &mut out);
                }
                out.extend(common(r, from).map(|c| by(c, rows, cols)));
            }
            Part::Left(from, ..) => without(r, from, &mut out),
            _ => return self.range(shift, r).into_iter().collect(),
        }
        joined(out)
    }
}

/// The cells of `r` that are not in `hole`, in up to four pieces.
fn without(r: CellRange, hole: CellRange, out: &mut Vec<CellRange>) {
    let Some(h) = common(r, hole) else { return out.push(r) };
    if r.r0 < h.r0 {
        out.push(CellRange { r1: h.r0 - 1, ..r });
    }
    if r.c0 < h.c0 {
        out.push(CellRange { r0: h.r0, r1: h.r1, c1: h.c0 - 1, ..r });
    }
    if r.c1 > h.c1 {
        out.push(CellRange { r0: h.r0, r1: h.r1, c0: h.c1 + 1, ..r });
    }
    if r.r1 > h.r1 {
        out.push(CellRange { r0: h.r1 + 1, ..r });
    }
}

/// The cells of `from` that `to` does not cover.
pub fn left_over(from: CellRange, to: CellRange) -> Vec<CellRange> {
    let mut out = Vec::new();
    without(from, to, &mut out);
    out
}

/// The same cells in fewer ranges.
fn joined(mut list: Vec<CellRange>) -> Vec<CellRange> {
    let join = |a: CellRange, b: CellRange| {
        let whole = CellRange { r0: a.r0.min(b.r0), c0: a.c0.min(b.c0), r1: a.r1.max(b.r1), c1: a.c1.max(b.c1) };
        let rows = (a.c0, a.c1) == (b.c0, b.c1) && a.r0.max(b.r0) <= a.r1.min(b.r1) + 1;
        let cols = (a.r0, a.r1) == (b.r0, b.r1) && a.c0.max(b.c0) <= a.c1.min(b.c1) + 1;
        (rows || cols || inside(a, b) || inside(b, a)).then_some(whole)
    };
    let mut i = 0;
    while i < list.len() {
        match (i + 1..list.len()).find_map(|j| Some((j, join(list[i], list[j])?))) {
            Some((j, whole)) => {
                list.remove(j);
                list[i] = whole;
                i = 0;
            }
            None => i += 1,
        }
    }
    list
}

impl Shift {
    pub fn new(axis: Axis, insert: bool, index: u32, count: u32) -> Shift {
        Shift { axis, insert, index, count, table: None, part: None, time: 0 }
    }

    pub fn of(part: Part) -> Shift {
        Shift { part: Some(part), ..Shift::new(Axis::Row, true, 0, 0) }
    }

    /// New `(first, last)` of an inclusive interval; `None` when all of it was deleted.
    fn interval(&self, first: u32, last: u32, max: u32) -> Option<(u32, u32)> {
        let (index, count) = (self.index, self.count);
        if self.insert {
            let moved = |v: u32| if v >= index { v.saturating_add(count) } else { v };
            // What is pushed off the sheet is cut, as for whole columns and rows.
            return (moved(first) < max).then(|| (moved(first), moved(last).min(max - 1)));
        }
        let end = index.saturating_add(count);
        if first >= index && last < end {
            return None;
        }
        let first = if first < index { first } else { first.max(end) - count };
        // The last row or column of the sheet stays there: `A:A` is still `A:A`.
        let last = match last {
            l if l == max - 1 && first < l => l,
            l if l < index => l,
            l if l >= end => l - count,
            _ => index - 1,
        };
        Some((first, last))
    }
}

pub fn shift_range(range: CellRange, log: &[Shift]) -> Option<CellRange> {
    log.iter().try_fold(range, |r, shift| match shift.axis {
        _ if shift.part.is_some() => shift.part.and_then(|p| p.range(shift, r)),
        // A whole column has every row whatever is inserted, and a whole row every column.
        Axis::Row if r.r0 == 0 && r.r1 == MAX_ROWS - 1 => Some(r),
        Axis::Col if r.c0 == 0 && r.c1 == MAX_COLS - 1 => Some(r),
        Axis::Row if shift.table.is_some_and(|t| (t.r0, t.r1) == (r.r0, r.r1) && t.c0 <= r.c0 && r.c1 <= t.c1) => {
            Some(CellRange { r1: r.r1 + shift.count, ..r })
        }
        Axis::Row => shift.interval(r.r0, r.r1, MAX_ROWS).map(|(r0, r1)| CellRange { r0, r1, ..r }),
        Axis::Col => shift.interval(r.c0, r.c1, MAX_COLS).map(|(c0, c1)| CellRange { c0, c1, ..r }),
    })
}

pub fn shift_cell(row: u32, col: u32, log: &[Shift]) -> Option<(u32, u32)> {
    let range = CellRange { r0: row, c0: col, r1: row, c1: col };
    shift_range(range, log).map(|r| (r.r0, r.c0))
}

/// Where the cells of a range are now. Some of them may have gone somewhere else.
pub fn shift_cells(range: CellRange, log: &[Shift]) -> Vec<CellRange> {
    if log.iter().all(|s| s.part.is_none()) {
        return shift_range(range, log).into_iter().collect();
    }
    log.iter().fold(vec![range], |list, shift| match shift.part {
        Some(part) => joined(list.into_iter().flat_map(|r| part.cells(shift, r)).collect()),
        None => list.into_iter().filter_map(|r| shift_range(r, std::slice::from_ref(shift))).collect(),
    })
}

/// The new cells that take the rules of `r`: what is inserted looks like the row above it, or the
/// column on its left.
fn taken_after(r: CellRange, shift: &Shift) -> Option<CellRange> {
    let new = |low: u32, high: u32| match shift.axis {
        Axis::Row => CellRange { r0: shift.index, c0: low, r1: shift.index + shift.count - 1, c1: high },
        Axis::Col => CellRange { r0: low, c0: shift.index, r1: high, c1: shift.index + shift.count - 1 },
    };
    let (low, high, last) = if shift.axis == Axis::Row { (r.c0, r.c1, r.r1) } else { (r.r0, r.r1, r.c1) };
    if !shift.insert || last + 1 != shift.index {
        return None;
    }
    match shift.part {
        None if shift.table.is_some_and(|t| t.r0 == shift.index) => None,
        None => Some(new(low, high)),
        Some(Part::Band(from, to)) if from <= high && low <= to => Some(new(low.max(from), high.min(to))),
        _ => None,
    }
}

/// The cell that the formulas of a rule are said from: that of the corner of all its cells in a
/// conditional format, which may be none of them, and the first one in a validation.
pub fn said_from(cells: &[CellRange], validation: bool) -> Option<(u32, u32)> {
    let first = cells.first()?;
    let least = |of: fn(&CellRange) -> u32| cells.iter().map(of).min();
    if validation { Some((first.r0, first.c0)) } else { Some((least(|r| r.r0)?, least(|r| r.c0)?)) }
}

/// As `sqref` says them.
pub fn write_cells(cells: &[CellRange]) -> String {
    cells.iter().map(|r| a1::format_range(*r)).collect::<Vec<_>>().join(" ")
}

/// The cells of a conditional format or a validation, which also take what is inserted after them.
pub fn shift_rule_cells(text: &str, log: &[Shift], validation: bool) -> Option<String> {
    let mut now = Cow::Borrowed(text);
    let only_rules = |s: &Shift| matches!(s.part, Some(Part::Copied(_) | Part::Cleared(..)));
    let mut rest = log;
    while let Some(shift) = rest.first() {
        let many = rest.iter().take_while(|s| only_rules(s)).count();
        if many > 0 {
            let old: Vec<CellRange> = now.split_ascii_whitespace().filter_map(a1::parse_range).collect();
            let mut rule = old.clone();
            for shift in &rest[..many] {
                if shift.reaches(&rule) {
                    rule = copied_rule(&rule, shift, validation).unwrap_or(rule);
                }
            }
            if rule.is_empty() {
                return None;
            }
            if rule != old {
                now = write_cells(&rule).into();
            }
            rest = &rest[many..];
            continue;
        }
        rest = &rest[1..];
        let more: Vec<CellRange> = now.split_ascii_whitespace().filter_map(a1::parse_range).filter_map(|r| taken_after(r, shift)).collect();
        let mut moved = shift_sqref(&now, std::slice::from_ref(shift))?;
        if !more.is_empty() {
            let cells: Vec<CellRange> = moved.split_ascii_whitespace().filter_map(a1::parse_range).chain(more).collect();
            moved = write_cells(&joined(cells));
        }
        now = moved.into();
    }
    Some(now.into_owned())
}

/// `sqref` values. `None` when nothing is left.
pub fn shift_sqref(text: &str, log: &[Shift]) -> Option<String> {
    let mut out: Vec<Cow<'_, str>> = Vec::new();
    for item in text.split_ascii_whitespace() {
        match a1::parse_range(item) {
            Some(range) => match shift_cells(range, log)[..] {
                [same] if same == range => out.push(item.into()),
                ref moved => out.extend(moved.iter().map(|r| a1::format_range(*r).into())),
            },
            None => out.push(item.into()),
        }
    }
    (!out.is_empty()).then(|| out.join(" "))
}

/// One corner of a reference, with its `$` marks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Corner {
    pub col: Option<(u32, bool)>,
    pub row: Option<(u32, bool)>,
}

impl Corner {
    pub fn parse(text: &str) -> Option<Corner> {
        let bytes = text.as_bytes();
        let mut i = 0;
        let dollar = |i: &mut usize| {
            let found = bytes.get(*i) == Some(&b'$');
            *i += usize::from(found);
            found
        };
        let mut absolute = dollar(&mut i);
        let start = i;
        let mut col = 0u32;
        while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
            col = col * 26 + u32::from(bytes[i].to_ascii_uppercase() - b'A' + 1);
            i += 1;
            if i - start > 3 {
                return None;
            }
        }
        let col = (i > start).then_some((col.wrapping_sub(1), absolute));
        if col.is_some_and(|(c, _)| c >= MAX_COLS) {
            return None;
        }
        if col.is_some() {
            absolute = dollar(&mut i);
        }
        if i == bytes.len() {
            return (col.is_some() && !absolute).then_some(Corner { col, row: None });
        }
        if bytes[i] == b'0' || !bytes[i..].iter().all(u8::is_ascii_digit) {
            return None;
        }
        let row: u32 = text[i..].parse().ok()?;
        (row <= MAX_ROWS).then_some(Corner { col, row: Some((row - 1, absolute)) })
    }

    pub fn write(&self, out: &mut String) {
        if let Some((col, absolute)) = self.col {
            out.push_str(if absolute { "$" } else { "" });
            out.push_str(&a1::column_name(col));
        }
        if let Some((row, absolute)) = self.row {
            out.push_str(if absolute { "$" } else { "" });
            out.push_str(&(row + 1).to_string());
        }
    }
}

/// A reference found in a formula.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reference {
    pub first: Corner,
    pub last: Option<Corner>,
}

impl Reference {
    fn range(&self) -> CellRange {
        let last = self.last.unwrap_or(self.first);
        let span = |a: Option<(u32, bool)>, b: Option<(u32, bool)>, max: u32| match (a, b) {
            (Some((a, _)), Some((b, _))) => (a.min(b), a.max(b)),
            _ => (0, max - 1),
        };
        let (r0, r1) = span(self.first.row, last.row, MAX_ROWS);
        let (c0, c1) = span(self.first.col, last.col, MAX_COLS);
        CellRange { r0, c0, r1, c1 }
    }

    /// What is in its place when only the sheet of a name was found.
    pub fn nothing(&self) -> Corner {
        Corner { col: None, row: None }
    }

    fn shifted(&self, log: &[Shift]) -> Option<Reference> {
        // A single cell does not become a range, even if it is all the data of a table.
        let still = |s: &Shift| matches!(s.part, Some(Part::Grown { .. })) && self.last.is_none();
        if log.iter().any(still) {
            let log: Vec<Shift> = log.iter().filter(|s| !still(s)).copied().collect();
            return self.placed(shift_range(self.range(), &log)?);
        }
        self.placed(shift_range(self.range(), log)?)
    }

    /// The same reference to other cells.
    fn placed(&self, after: CellRange) -> Option<Reference> {
        let before = self.range();
        if before == after {
            return Some(*self);
        }
        let place = |corner: Corner, row: u32, col: u32| Corner {
            col: corner.col.map(|(_, a)| (col, a)),
            row: corner.row.map(|(_, a)| (row, a)),
        };
        // Each corner keeps its `$` marks and its end, even in `B9:A1`.
        let last = self.last.unwrap_or(self.first);
        let low = |a: Option<(u32, bool)>, b: Option<(u32, bool)>| a.map(|x| x.0) <= b.map(|x| x.0);
        let (row_up, col_up) = (low(self.first.row, last.row), low(self.first.col, last.col));
        let pick = |up: bool, first: bool, a: u32, b: u32| if up == first { a } else { b };
        Some(Reference {
            first: place(self.first, pick(row_up, true, after.r0, after.r1), pick(col_up, true, after.c0, after.c1)),
            last: self.last.map(|l| place(l, pick(row_up, false, after.r0, after.r1), pick(col_up, false, after.c0, after.c1))),
        })
    }

    fn write(&self, out: &mut String) {
        self.first.write(out);
        if let Some(last) = self.last {
            out.push(':');
            last.write(out);
        }
    }
}

/// What a visitor makes of a reference.
pub enum Rewrite {
    Keep,
    /// The sheet as it must be written (`None` keeps the one there is) and the reference;
    /// `None` for a reference to cells that are gone.
    To(Option<String>, Option<Reference>),
}

/// The sheet part in front of a reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SheetPart<'a> {
    Own,
    Named(&'a str),
    /// `First:Last!`, a reference through several sheets.
    Span(&'a str, &'a str),
}

fn word_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | '\\' | '$' | '?') || (!c.is_ascii() && !c.is_whitespace())
}

/// Length of the word at the start of `text`.
fn word(text: &str) -> usize {
    text.char_indices().find(|(_, c)| !word_char(*c)).map_or(text.len(), |(i, _)| i)
}

/// Length of a quoted run (`"…"`, `'…'`) with doubled quotes inside.
fn quoted(text: &str, quote: u8) -> usize {
    let bytes = text.as_bytes();
    let mut i = 1;
    while i < bytes.len() {
        if bytes[i] == quote {
            if bytes.get(i + 1) == Some(&quote) {
                i += 1;
            } else {
                return i + 1;
            }
        }
        i += 1;
    }
    text.len()
}

/// Length of a bracket group with nested groups; `'` escapes the next character.
fn brackets(text: &str) -> usize {
    let bytes = text.as_bytes();
    let (mut depth, mut i) = (0, 0);
    while i < bytes.len() {
        match bytes[i] {
            b'\'' => i += 1,
            b'[' => depth += 1,
            b']' => {
                depth -= 1;
                if depth == 0 {
                    return i + 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    text.len()
}

/// The reference at the start of `text` and its length.
fn reference(text: &str) -> Option<(Reference, usize)> {
    let len = word(text);
    let first = Corner::parse(&text[..len])?;
    let after = &text[len..];
    if let Some(rest) = after.strip_prefix(':') {
        let second = word(rest);
        let follow = rest[second..].chars().next();
        if let (Some(last), false) = (Corner::parse(&rest[..second]), matches!(follow, Some('(' | '!'))) {
            if first.col.is_some() == last.col.is_some() && first.row.is_some() == last.row.is_some() {
                return Some((Reference { first, last: Some(last) }, len + 1 + second));
            }
        }
    }
    // Alone it must be a cell: `A` and `7` are a name and a number.
    let cell = first.col.is_some() && first.row.is_some() && !after.starts_with(['(', '!']);
    cell.then_some((Reference { first, last: None }, len))
}

/// Calls `visit` for every reference to cells of this workbook. `None` when nothing changed.
pub fn rewrite(formula: &str, mut visit: impl FnMut(SheetPart<'_>, &Reference) -> Rewrite) -> Option<String> {
    let mut out = String::new();
    let mut copied = 0;
    let mut changed = false;
    let mut i = 0;
    while i < formula.len() {
        let rest = &formula[i..];
        let c = rest.as_bytes()[0];
        // The sheet, if any: `start..i` is its text, up to the `!`.
        let start = i;
        let (sheet, body): (SheetPart<'_>, usize) = match c {
            b'"' => {
                i += quoted(rest, b'"');
                continue;
            }
            b'[' => {
                i += brackets(rest);
                // `[1]Hoja!A1` is in another workbook.
                let tail = &formula[i..];
                let name = word(tail);
                if name > 0 && tail[name..].starts_with('!') {
                    i += name + 1;
                    let cells = &formula[i..];
                    i += reference(cells).map_or(0, |(_, len)| len);
                }
                continue;
            }
            b'#' => {
                let error = rest[1..].find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '/' | '_'))).map_or(rest.len(), |p| p + 1);
                i += error.max(1);
                if rest[error..].starts_with(['!', '?']) && error > 1 {
                    i += 1;
                    // `#REF!A1` is what is left of a deleted sheet.
                    i += reference(&formula[i..]).map_or(0, |(_, len)| len);
                }
                continue;
            }
            b'\'' => {
                let len = quoted(rest, b'\'');
                if !rest[len..].starts_with('!') {
                    i += len;
                    continue;
                }
                let name = &rest[1..len - 1];
                if name.contains('[') {
                    i += len + 1;
                    i += reference(&formula[i..]).map_or(0, |(_, l)| l);
                    continue;
                }
                match name.split_once(':') {
                    Some((a, b)) => (SheetPart::Span(a, b), i + len + 1),
                    None => (SheetPart::Named(name), i + len + 1),
                }
            }
            _ => {
                let len = word(rest);
                if len == 0 {
                    i += rest.chars().next().map_or(1, char::len_utf8);
                    continue;
                }
                let after = &rest[len..];
                if after.starts_with('!') {
                    (SheetPart::Named(&rest[..len]), i + len + 1)
                } else if let Some((second, true)) = after.strip_prefix(':').map(|a| (word(a), a[word(a)..].starts_with('!') && word(a) > 0)) {
                    (SheetPart::Span(&rest[..len], &rest[len + 1..len + 1 + second]), i + len + 1 + second + 1)
                } else if reference(rest).is_some() {
                    (SheetPart::Own, i)
                } else {
                    i += len;
                    // The brackets after a table name are a structured reference.
                    if formula[i..].starts_with('[') {
                        i += brackets(&formula[i..]);
                    }
                    continue;
                }
            }
        };
        let Some((found, len)) = reference(&formula[body..]) else {
            // A name that belongs to a sheet (`Hoja1!Total`): only the sheet can change.
            i = body + word(&formula[body..]);
            let nothing = Corner { col: None, row: None };
            if let Rewrite::To(Some(name), _) = visit(sheet, &Reference { first: nothing, last: None }) {
                out.push_str(&formula[copied..start]);
                out.push_str(&name);
                copied = body;
                changed = true;
            }
            continue;
        };
        i = body + len;
        if let Rewrite::To(name, target) = visit(sheet, &found) {
            out.push_str(&formula[copied..start]);
            match name {
                Some(name) => out.push_str(&name),
                None => out.push_str(&formula[start..body]),
            }
            match target {
                Some(target) => target.write(&mut out),
                None => out.push_str("#REF!"),
            }
            copied = i;
            changed = true;
        }
    }
    changed.then(|| {
        out.push_str(&formula[copied..]);
        out
    })
}

/// Rewrites structured references. `visit` gets the table name and the bracket group that
/// follows it, and returns their replacements. The name is empty for a group on its own (`[Price]`).
pub fn rewrite_tables(formula: &str, mut visit: impl FnMut(&str, &str) -> Option<(String, String)>) -> Option<String> {
    let mut out = String::new();
    let (mut copied, mut i) = (0, 0);
    while i < formula.len() {
        let rest = &formula[i..];
        match rest.as_bytes()[0] {
            quote @ (b'"' | b'\'') => i += quoted(rest, quote),
            b'[' => {
                let len = brackets(rest);
                if let Some((name, columns)) = visit("", &rest[..len]) {
                    out.push_str(&formula[copied..i]);
                    out.push_str(&name);
                    out.push_str(&columns);
                    copied = i + len;
                }
                i += len;
            }
            _ => {
                let len = word(rest);
                if len == 0 {
                    i += rest.chars().next().map_or(1, char::len_utf8);
                    continue;
                }
                let group = if rest[len..].starts_with('[') { brackets(&rest[len..]) } else { 0 };
                // A table is also named on its own (`ROWS(Ventas)`).
                if !rest[len + group..].starts_with(['(', '!', ':']) || group > 0 {
                    if let Some((name, columns)) = visit(&rest[..len], &rest[len..len + group]) {
                        out.push_str(&formula[copied..i]);
                        out.push_str(&name);
                        out.push_str(&columns);
                        copied = i + len + group;
                    }
                }
                i += len + group;
            }
        }
    }
    (copied > 0).then(|| {
        out.push_str(&formula[copied..]);
        out
    })
}

/// A shared formula as seen from another cell of its group.
pub fn translate(formula: &str, rows: i64, cols: i64) -> String {
    let step = |value: Option<(u32, bool)>, by: i64, max: u32| {
        value.map(|(v, absolute)| if absolute { (v, true) } else { ((i64::from(v) + by).rem_euclid(i64::from(max)) as u32, false) })
    };
    let moved = |c: Corner| Corner { row: step(c.row, rows, MAX_ROWS), col: step(c.col, cols, MAX_COLS) };
    rewrite(formula, |_, r| Rewrite::To(None, Some(Reference { first: moved(r.first), last: r.last.map(moved) }))).unwrap_or_else(|| formula.to_string())
}

/// The formula of a calculated column, which is said from the first row of data, once the rows have
/// moved: `before` and `after` are the rows of data, and `rewrite` what happens to a formula.
pub fn move_calculated(formula: &str, before: (u32, u32), after: u32, log: &[Shift], rewrite: impl Fn(&str) -> Option<String>) -> String {
    let rows: Vec<Shift> = log.iter().filter(|s| s.axis == Axis::Row).copied().collect();
    // Seen from a row that is still there.
    let Some((row, now)) = (before.0..=before.1).find_map(|r| Some((r, shift_cell(r, 0, &rows)?.0))) else {
        return rewrite(formula).unwrap_or_else(|| formula.to_string());
    };
    let seen = translate(formula, i64::from(row) - i64::from(before.0), 0);
    translate(&rewrite(&seen).unwrap_or(seen), i64::from(after) - i64::from(now), 0)
}

/// What happened to one sheet of the original workbook.
#[derive(Debug, Clone, Default)]
pub struct Fate {
    /// The name it has now, when it was renamed.
    pub renamed: Option<String>,
    pub deleted: bool,
    pub log: Vec<Shift>,
}

impl Fate {
    fn is_nothing(&self) -> bool {
        self.renamed.is_none() && !self.deleted && self.log.is_empty()
    }
}

/// What happened to every sheet, by original name.
#[derive(Debug, Clone, Default)]
pub struct Fates {
    by_name: HashMap<String, Fate>,
    /// The sheets where cells of others went, by id: the name now, and the log.
    homes: HashMap<u32, (String, Vec<Shift>)>,
}

pub fn unquote(name: &str) -> Cow<'_, str> {
    if name.contains("''") {
        name.replace("''", "'").into()
    } else {
        name.into()
    }
}

/// Whether Excel writes a sheet name without quotes.
fn plain_name(name: &str) -> bool {
    let first = name.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_');
    let looks_like_cell = Corner::parse(name).is_some() || matches!(name.to_ascii_uppercase().as_str(), "R" | "C" | "RC" | "TRUE" | "FALSE");
    let r1c1 = name.to_ascii_uppercase().strip_prefix('R').is_some_and(|rest| rest.chars().all(|c| c.is_ascii_digit() || c == 'C'));
    first && !looks_like_cell && !r1c1 && name.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | '.'))
}

/// `Hoja1!` or `'Hoja 1'!`.
pub fn sheet_prefix(name: &str) -> String {
    if plain_name(name) {
        format!("{name}!")
    } else {
        format!("'{}'!", name.replace('\'', "''"))
    }
}

impl Fates {
    pub fn insert(&mut self, name: &str, fate: Fate) {
        if !fate.is_nothing() {
            self.by_name.insert(name.to_lowercase(), fate);
        }
    }

    /// A sheet to which cells of others may have gone.
    pub fn home(&mut self, id: u32, name: &str, log: &[Shift]) {
        self.homes.insert(id, (name.to_string(), log.to_vec()));
    }

    pub fn is_empty(&self) -> bool {
        self.by_name.is_empty()
    }

    /// A formula of a cell that went to the sheet `to` and its place there: what it had in its sheet
    /// is now in another one.
    pub fn taken(&self, formula: &str, from: &str, to: &str) -> String {
        let named = rewrite(formula, |sheet, r| match sheet {
            SheetPart::Own if r.first != r.nothing() => Rewrite::To(Some(sheet_prefix(from)), Some(*r)),
            _ => Rewrite::Keep,
        });
        let formula = named.unwrap_or_else(|| formula.to_string());
        let formula = self.rewrite(&formula, &[]).unwrap_or(formula);
        let own = rewrite(&formula, |sheet, r| match sheet {
            SheetPart::Named(name) if unquote(name).to_lowercase() == to.to_lowercase() && r.first != r.nothing() => Rewrite::To(Some(String::new()), Some(*r)),
            _ => Rewrite::Keep,
        });
        own.unwrap_or(formula)
    }

    /// What a reference is after a log, and the sheet it is in when it is another one.
    fn follow(&self, reference: &Reference, log: &[Shift]) -> (Option<&str>, Option<Reference>) {
        if !log.iter().any(|s| matches!(s.part, Some(Part::Left(..)))) {
            return (None, reference.shifted(log));
        }
        let (mut now, mut sheet, mut log, mut at) = (*reference, None, log, 0);
        while let Some(shift) = log.get(at) {
            at += 1;
            if let Some(Part::Left(from, to, rows, cols)) = shift.part {
                if inside(now.range(), from) {
                    let Some((name, there)) = self.homes.get(&to) else { return (sheet, None) };
                    let Some(moved) = now.placed(by(now.range(), rows, cols)) else { return (sheet, None) };
                    (now, sheet, log) = (moved, Some(name.as_str()), there);
                    at = there.iter().position(|s| s.time > shift.time).unwrap_or(there.len());
                    continue;
                }
            }
            match now.shifted(std::slice::from_ref(shift)) {
                Some(moved) => now = moved,
                None => return (sheet, None),
            }
        }
        (sheet, Some(now))
    }

    /// Whether cells moved or went away in some sheet, not only names.
    pub fn moves_cells(&self) -> bool {
        self.by_name.values().any(|fate| fate.deleted || !fate.log.is_empty())
    }

    fn get(&self, name: &str) -> Option<&Fate> {
        self.by_name.get(&unquote(name).to_lowercase())
    }

    /// The formula after what happened, or `None` when it stays as it is. `own` is the log
    /// of the sheet the formula is in, for references without a sheet.
    pub fn rewrite(&self, formula: &str, own: &[Shift]) -> Option<String> {
        if self.is_empty() && own.is_empty() {
            return None;
        }
        rewrite(formula, |sheet, reference| {
            let is_name = reference.first.col.is_none() && reference.first.row.is_none();
            let shifted = |log: &[Shift]| if is_name { (None, Some(*reference)) } else { self.follow(reference, log) };
            match sheet {
                SheetPart::Own => match shifted(own) {
                    (None, Some(same)) if same == *reference => Rewrite::Keep,
                    (sheet, target) => Rewrite::To(sheet.map(sheet_prefix), target),
                },
                SheetPart::Named(name) => match self.get(name) {
                    None => Rewrite::Keep,
                    // Without the cells, as Excel does: it does not open a name with `#REF!$A$1:$B$2`.
                    Some(fate) if fate.deleted => Rewrite::To(Some(String::new()), None),
                    Some(fate) => {
                        let (sheet, target) = shifted(&fate.log);
                        if sheet.is_some() {
                            return Rewrite::To(sheet.map(sheet_prefix), target);
                        }
                        if fate.renamed.is_none() && target == Some(*reference) {
                            return Rewrite::Keep;
                        }
                        Rewrite::To(fate.renamed.as_deref().map(sheet_prefix), target)
                    }
                },
                SheetPart::Span(a, b) => {
                    let new_name = |n: &str| self.get(n).and_then(|f| f.renamed.clone());
                    if new_name(a).is_none() && new_name(b).is_none() {
                        return Rewrite::Keep;
                    }
                    let (a, b) = (new_name(a).unwrap_or_else(|| unquote(a).into_owned()), new_name(b).unwrap_or_else(|| unquote(b).into_owned()));
                    let text = if plain_name(&a) && plain_name(&b) { format!("{a}:{b}!") } else { format!("'{}:{}'!", a.replace('\'', "''"), b.replace('\'', "''")) };
                    Rewrite::To(Some(text), Some(*reference))
                }
            }
        })
    }

    /// The name a sheet has now, when it is another one.
    pub fn new_name(&self, name: &str) -> Option<&str> {
        self.get(name)?.renamed.as_deref()
    }

    /// Whether the text of a part can mention a sheet something happened to.
    pub fn mentioned_in(&self, text: &str) -> bool {
        self.by_name.keys().any(|name| {
            let name = name.replace('\'', "''");
            let escaped = crate::xlsx_package::xml::escape(&name).into_owned();
            // Sheet names compare without case; ASCII covers it except for a few letters.
            contains_ignore_case(text, &escaped) || contains_ignore_case(text, &name)
        })
    }
}

fn contains_ignore_case(text: &str, needle: &str) -> bool {
    let (Some(first), true) = (needle.chars().next(), needle.len() <= text.len()) else { return false };
    if !first.is_ascii() || !needle.is_ascii() {
        return text.to_lowercase().contains(needle);
    }
    let (hay, needle) = (text.as_bytes(), needle.as_bytes());
    let (low, up) = (first.to_ascii_lowercase() as u8, first.to_ascii_uppercase() as u8);
    memchr::memchr2_iter(low, up, hay).any(|at| hay.get(at..at + needle.len()).is_some_and(|s| s.eq_ignore_ascii_case(needle)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What Excel does with references when cells are inserted, deleted and cut (asked to Excel).
    #[test]
    fn references_follow_some_cells() {
        const REFS: [&str; 17] = ["A1:A5", "A3", "A1:A2", "A4:A6", "A3:A5", "A2:A3", "A1:B5", "A3:B5", "A10:B12", "A:A", "3:3", "A1:C5", "A8", "A3:A3", "B1:B9", "A4:B4", "A2:C3"];
        let range = |text: &str| a1::parse_range(text).unwrap();
        // The cells, whether they are inserted, and whether the rest goes along the column.
        let band = |cells: &str, insert: bool, vertical: bool| {
            let r = range(cells);
            let shift = if vertical { Shift::new(Axis::Row, insert, r.r0, r.r1 - r.r0 + 1) } else { Shift::new(Axis::Col, insert, r.c0, r.c1 - r.c0 + 1) };
            Shift { part: Some(if vertical { Part::Band(r.c0, r.c1) } else { Part::Band(r.r0, r.r1) }), ..shift }
        };
        let far = |cells: &str, to: &str| {
            let (a, b) = (range(cells), range(to));
            (a, b.r0 as i32 - a.r0 as i32, b.c0 as i32 - a.c0 as i32)
        };
        let cut = |cells: &str, to: &str| {
            let (from, rows, cols) = far(cells, to);
            Shift::of(Part::Moved(from, rows, cols))
        };
        let away = |cells: &str| {
            let (from, rows, cols) = far(cells, "D20");
            Shift::of(Part::Left(from, 2, rows, cols))
        };
        let cases = [
            (band("A3", true, true), "A1:A5>A1:A6 A3>A4 A4:A6>A5:A7 A3:A5>A4:A6 A2:A3>A2:A4 A8>A9 A3:A3>A4:A4"),
            (band("A3:A4", true, true), "A1:A5>A1:A7 A3>A5 A4:A6>A6:A8 A3:A5>A5:A7 A2:A3>A2:A5 A8>A10 A3:A3>A5:A5"),
            (band("A3:B3", true, true), "A1:A5>A1:A6 A3>A4 A4:A6>A5:A7 A3:A5>A4:A6 A2:A3>A2:A4 A1:B5>A1:B6 A3:B5>A4:B6 A10:B12>A11:B13 A8>A9 A3:A3>A4:A4 B1:B9>B1:B10 A4:B4>A5:B5"),
            (band("A3", false, true), "A1:A5>A1:A4 A3>#REF! A4:A6>A3:A5 A3:A5>A3:A4 A2:A3>A2:A2 A8>A7 A3:A3>#REF!"),
            (band("A3:A5", false, true), "A1:A5>A1:A2 A3>#REF! A4:A6>A3:A3 A3:A5>#REF! A2:A3>A2:A2 A3:B5>B3:B5 A8>A5 A3:A3>#REF! A4:B4>B4:B4"),
            (band("A3:B3", false, true), "A1:A5>A1:A4 A3>#REF! A4:A6>A3:A5 A3:A5>A3:A4 A2:A3>A2:A2 A1:B5>A1:B4 A3:B5>A3:B4 A10:B12>A9:B11 A8>A7 A3:A3>#REF! B1:B9>B1:B8 A4:B4>A3:B3"),
            (band("A3", true, false), "A3>B3 A3:A3>B3:B3"),
            (band("A1:A5", true, false), "A1:A5>B1:B5 A3>B3 A1:A2>B1:B2 A3:A5>B3:B5 A2:A3>B2:B3 A1:B5>B1:C5 A3:B5>B3:C5 A1:C5>B1:D5 A3:A3>B3:B3 A4:B4>B4:C4 A2:C3>B2:D3"),
            (band("A3", false, false), "A3>#REF! A3:A5>A4:A5 A2:A3>A2:A2 A3:A3>#REF!"),
            (band("A1:A5", false, false), "A1:A5>#REF! A3>#REF! A1:A2>#REF! A4:A6>A6:A6 A3:A5>#REF! A2:A3>#REF! A1:B5>A1:A5 A3:B5>A3:A5 A1:C5>A1:B5 A3:A3>#REF! A4:B4>A4:A4 A2:C3>A2:B3"),
            (cut("A3", "D20"), "A3>D20 A3:A3>D20:D20"),
            (cut("A5", "A7"), "A1:A5>A1:A7 A3:A5>A3:A7"),
            (cut("A5", "B5"), ""),
            (cut("A1:A5", "D20"), "A1:A5>D20:D24 A3>D22 A1:A2>D20:D21 A3:A5>D22:D24 A2:A3>D21:D22 A3:A3>D22:D22"),
            (cut("A3:A5", "A8"), "A1:A5>A1:A10 A3>A8 A3:A5>A8:A10 A2:A3>A2:A8 A8>#REF! A3:A3>A8:A8"),
            (cut("A3:A5", "A4"), "A1:A5>A1:A6 A3>A4 A4:A6>A5:A6 A3:A5>A4:A6 A2:A3>A2:A4 A3:A3>A4:A4"),
            (cut("D1", "A3"), "A3>#REF! A3:A3>#REF!"),
            (cut("D1:D2", "A4"), ""),
            (cut("D1:D5", "A1"), "A1:A5>#REF! A3>#REF! A1:A2>#REF! A4:A6>A6:A6 A3:A5>#REF! A2:A3>#REF! A3:A3>#REF!"),
            (cut("A1:A2", "A5"), "A1:A5>A3:A6 A1:A2>A5:A6 A3:A5>A3:A4"),
            (cut("A5", "A2"), "A1:A5>A1:A4"),
            (cut("A1", "A3"), "A1:A5>A2:A5 A3>#REF! A3:A3>#REF!"),
            (away("A3"), "A3>Otra!D20 A3:A5>A4:A5 A2:A3>A2:A2 A3:A3>Otra!D20:D20"),
            (away("A1:A5"), "A1:A5>Otra!D20:D24 A3>Otra!D22 A1:A2>Otra!D20:D21 A4:A6>A6:A6 A3:A5>Otra!D22:D24 A2:A3>Otra!D21:D22 A1:B5>B1:B5 A3:B5>B3:B5 A1:C5>B1:C5 A3:A3>Otra!D22:D22 A4:B4>B4:B4 A2:C3>B2:C3"),
            (away("A1:B5"), "A1:A5>Otra!D20:D24 A3>Otra!D22 A1:A2>Otra!D20:D21 A4:A6>A6:A6 A3:A5>Otra!D22:D24 A2:A3>Otra!D21:D22 A1:B5>Otra!D20:E24 A3:B5>Otra!D22:E24 A1:C5>C1:C5 A3:A3>Otra!D22:D22 B1:B9>B6:B9 A4:B4>Otra!D23:E23 A2:C3>C2:C3"),
        ];
        let mut fates = Fates::default();
        fates.home(2, "Otra", &[]);
        for (shift, want) in cases {
            for reference in REFS {
                let expected = want.split(' ').find_map(|w| w.strip_prefix(reference)?.strip_prefix('>')).unwrap_or(reference);
                let got = fates.rewrite(reference, &[shift]).unwrap_or_else(|| reference.to_string());
                assert_eq!(got, expected, "{reference} {shift:?}");
            }
        }
        // Conditional formats and validations, which can be in pieces.
        for (shift, before, want) in [
            (band("A3", true, false), "A1:A5", "A1:A2 A4:A5 B3"),
            (band("A3:A4", true, true), "A2:A4", "A2:A6"),
            (band("A3", false, false), "A2:A4", "A2:A4"),
            (cut("A3", "D20"), "A1:A5", "A1:A2 A4:A5 D20"),
            (cut("A5", "A7"), "A1:A5", "A1:A4 A7"),
            (cut("A3:A5", "A4"), "A1:A5", "A1:A2 A4:A6"),
            (cut("D1", "A3"), "A1:A5", "A1:A5"),
            (cut("D1:D2", "A4"), "A2:A4", "A2:A3"),
            (cut("A1:A2", "A5"), "A1:A5", "A3:A6"),
            (cut("A1:A2", "A5"), "A2:A4", "A3:A4 A6"),
            (cut("A5", "A2"), "A1:A5", "A1:A4"),
            (away("A3"), "A1:A5", "A1:A2 A4:A5"),
        ] {
            assert_eq!(shift_sqref(before, &[shift]).as_deref(), Some(want), "{before} {shift:?}");
        }
        assert_eq!(shift_sqref("A1:A5", &[away("A1:A5")]), None);
    }

    /// The same with what Excel did, written by `excelqa/moves.py` of the QA tools, in `SHEETLIGHT_MOVES`.
    /// In 2 of each 1,000, when half of a side is cut and lands on the same range, Excel gives something else.
    #[test]
    fn references_follow_random_moves() {
        let Some(path) = std::env::var_os("SHEETLIGHT_MOVES") else { return };
        let range = |text: &str| a1::parse_range(text).unwrap();
        let mut fates = Fates::default();
        fates.home(2, "Otra", &[]);
        let (mut done, mut wrong) = (0, Vec::new());
        for line in std::fs::read_to_string(path).unwrap().lines().filter(|l| !l.starts_with('#')) {
            let (op, refs) = line.split_once(" | ").unwrap();
            let [kind, cells, to] = op.split(' ').collect::<Vec<_>>()[..] else { panic!("{op}") };
            let r = range(cells);
            let shift = if let "ins" | "del" = kind {
                let (axis, index, count, part) = if to == "v" { (Axis::Row, r.r0, r.r1 - r.r0 + 1, Part::Band(r.c0, r.c1)) } else { (Axis::Col, r.c0, r.c1 - r.c0 + 1, Part::Band(r.r0, r.r1)) };
                Shift { part: Some(part), ..Shift::new(axis, kind == "ins", index, count) }
            } else {
                let to = range(to);
                let (rows, cols) = (to.r0 as i32 - r.r0 as i32, to.c0 as i32 - r.c0 as i32);
                Shift::of(if kind == "cut" { Part::Moved(r, rows, cols) } else { Part::Left(r, 2, rows, cols) })
            };
            for pair in refs.split(' ') {
                let (before, want) = pair.split_once('>').unwrap();
                let got = fates.rewrite(before, &[shift]).unwrap_or_else(|| before.to_string());
                done += 1;
                if got != want {
                    wrong.push(format!("{op}: {before} {got}, Excel {want}"));
                }
            }
        }
        assert!(wrong.len() * 300 < done, "{} of {done}\n{}", wrong.len(), wrong.join("\n"));
    }

    /// Cells that went to another sheet go on with what happens there afterwards.
    #[test]
    fn references_follow_cells_through_sheets() {
        let gone = CellRange { r0: 2, c0: 0, r1: 2, c1: 0 };
        let log = [Shift { time: 2, ..Shift::of(Part::Left(gone, 2, 0, 1)) }, Shift { time: 4, ..Shift::new(Axis::Row, true, 0, 5) }];
        let there = [Shift { time: 1, ..Shift::new(Axis::Row, true, 0, 9) }, Shift { time: 2, ..Shift::of(Part::Covered(gone)) }, Shift { time: 3, ..Shift::new(Axis::Row, true, 0, 1) }];
        let mut fates = Fates::default();
        assert_eq!(shift_sqref("A1:A5", &log[..1]).as_deref(), Some("A1:A2 A4:A5"));
        fates.insert("Datos", Fate { log: log.to_vec(), ..Fate::default() });
        fates.home(2, "Otra hoja", &there);
        assert_eq!(fates.rewrite("Datos!$A$3+Datos!A4", &[]).as_deref(), Some("'Otra hoja'!$B$4+Datos!A9"));
    }

    fn rows(insert: bool, index: u32, count: u32) -> Vec<Shift> {
        vec![Shift::new(Axis::Row, insert, index, count)]
    }

    fn cols(insert: bool, index: u32, count: u32) -> Vec<Shift> {
        vec![Shift::new(Axis::Col, insert, index, count)]
    }

    fn own(formula: &str, log: &[Shift]) -> String {
        Fates::default().rewrite(formula, log).unwrap_or_else(|| formula.to_string())
    }

    #[test]
    fn inserted_and_deleted_rows_move_references() {
        let cases = [
            ("SUM(A1:A10)", rows(true, 4, 2), "SUM(A1:A12)"),
            ("SUM(A1:A10)", rows(true, 0, 1), "SUM(A2:A11)"),
            ("SUM(A1:A10)", rows(true, 10, 1), "SUM(A1:A10)"),
            ("SUM($A$1:$A$10)", rows(false, 4, 2), "SUM($A$1:$A$8)"),
            ("A5+A6*2", rows(false, 4, 1), "#REF!+A5*2"),
            ("SUM(A5:A6)", rows(false, 3, 3), "SUM(#REF!)"),
            ("SUM(A5:A9)", rows(false, 3, 3), "SUM(A4:A6)"),
            ("SUM(A1:A5)", rows(false, 3, 3), "SUM(A1:A3)"),
            ("SUM(A:A)+SUM(3:4)", rows(true, 0, 1), "SUM(A:A)+SUM(4:5)"),
            ("SUM(A:A)", rows(false, 0, 1), "SUM(A:A)"),
            ("SUM(B:C)", cols(true, 1, 1), "SUM(C:D)"),
            ("SUM(B9:A1)", rows(true, 4, 1), "SUM(B10:A1)"),
            ("A5#", rows(true, 0, 1), "A6#"),
        ];
        for (formula, log, want) in cases {
            assert_eq!(own(formula, &log), want, "{formula} {log:?}");
        }
    }

    #[test]
    fn what_is_not_a_reference_is_left_alone() {
        let log = rows(true, 0, 1);
        for formula in [
            "\"A1 \"\"B2\"\"\"&\"C3\"", "LOG10(2)", "Tabla1[[#This Row],[A1]]", "Tabla1[A1]", "[1]Hoja!A1", "'[origen.xlsx]Hoja 1'!$A$1", "Ventas_A1", "A1B2", "_xlfn.XLOOKUP(1,2,3)", "#REF!", "#REF!A1", "#N/A", "1E5+3", "ZZZZ1", "año2025",
        ] {
            assert_eq!(own(formula, &log), formula);
        }
        assert_eq!(own("IF(#REF!=1,A1,\"A1\")", &log), "IF(#REF!=1,A2,\"A1\")");
        assert_eq!(own("Tabla1[[#This Row],[x']A1]]+B1", &log), "Tabla1[[#This Row],[x']A1]]+B2");
    }

    #[test]
    fn other_sheets_follow_their_own_history() {
        let mut fates = Fates::default();
        fates.insert("Datos", Fate { log: rows(true, 0, 1), renamed: Some("Mis datos".into()), deleted: false });
        fates.insert("It's", Fate { log: cols(false, 0, 1), ..Fate::default() });
        fates.insert("Fuera", Fate { deleted: true, ..Fate::default() });
        let run = |f: &str| fates.rewrite(f, &[]).unwrap_or_else(|| f.to_string());
        assert_eq!(run("SUM(Datos!A1:B2)+A1"), "SUM('Mis datos'!A2:B3)+A1");
        assert_eq!(run("'DATOS'!$A$1"), "'Mis datos'!$A$2");
        assert_eq!(run("'It''s'!B1+'It''s'!A1"), "'It''s'!A1+'It''s'!#REF!");
        assert_eq!(run("Fuera!A1*2"), "#REF!*2");
        assert_eq!(run("Datos!Local"), "'Mis datos'!Local");
        assert_eq!(run("SUM(Datos:Otra!A1)"), "SUM('Mis datos:Otra'!A1)");
        assert_eq!(run("Otra!A1"), "Otra!A1");
        assert!(fates.mentioned_in("<f>SUM(DATOS!A1)</f>"));
        assert!(!fates.mentioned_in("<f>SUM(Otra!A1)</f>"));
    }

    #[test]
    fn shared_formulas_are_seen_from_each_cell() {
        assert_eq!(translate("A1+$B$1+C$1+$D1", 2, 1), "B3+$B$1+D$1+$D3");
        assert_eq!(translate("SUM(Datos!A1:B2)", 1, 0), "SUM(Datos!A2:B3)");
        assert_eq!(translate("ROUND(D2*E2,2)", 5, 0), "ROUND(D7*E7,2)");
    }

    #[test]
    fn table_names_change_only_where_they_name_a_table() {
        let run = |f: &str| rewrite_tables(f, |name, group| (name == "Ventas").then(|| ("Ventas2".to_string(), group.replace("Total", "Suma")))).unwrap_or_else(|| f.to_string());
        assert_eq!(run("SUM(Ventas[Total])+ROWS(Ventas)"), "SUM(Ventas2[Suma])+ROWS(Ventas2)");
        assert_eq!(run("Ventas!A1+\"Ventas[Total]\"+Ventas(1)"), "Ventas!A1+\"Ventas[Total]\"+Ventas(1)");
        assert_eq!(run("'Ventas'!A1+VentasX[Total]"), "'Ventas'!A1+VentasX[Total]");
        assert_eq!(run("Ventas[[#This Row],[Total]]*2"), "Ventas2[[#This Row],[Suma]]*2");
    }

    #[test]
    fn sheet_names_are_quoted_when_needed() {
        for (name, want) in [("Hoja1", "Hoja1!"), ("Hoja 1", "'Hoja 1'!"), ("2026", "'2026'!"), ("It's", "'It''s'!"), ("A1", "'A1'!"), ("R1C1", "'R1C1'!"), ("Año", "Año!")] {
            assert_eq!(sheet_prefix(name), want);
        }
    }

    #[test]
    fn rules_go_with_the_cells_that_move_when_others_are_deleted() {
        // Measured in Excel, deleting B4:C5 with the cells on the right moving, or the ones below.
        let left = Shift { part: Some(Part::Band(3, 4)), ..Shift::new(Axis::Col, false, 1, 2) };
        let up = Shift { part: Some(Part::Band(1, 2)), ..Shift::new(Axis::Row, false, 3, 2) };
        for (before, shift, want) in [
            ("D2:D6", left, "D2:D3 D6 B4:B5"), ("B2:B6", left, "B2:B6"), ("C4:C5", left, ""), ("A2:A6", left, "A2:A6"),
            ("B2:B6", up, "B2:B4"), ("A2:D8", up, "A2:A8 D2:D8 B2:C6"), ("D2:D6", up, "D2:D6"),
            ("A2:C4", Shift { part: Some(Part::Band(2, 2)), ..Shift::new(Axis::Col, false, 0, 1) }, "A2:C2 A3:B3 A4:C4"),
        ] {
            let set = |text: &str| { let mut list: Vec<String> = text.split(' ').map(str::to_string).collect(); list.sort(); list };
            assert_eq!(set(&shift_rule_cells(before, &[shift], false).unwrap_or_default()), set(want), "{before} {shift:?}");
        }
    }

    #[test]
    fn rules_of_copied_cells() {
        // Measured in Excel, with `A1:A5` in a rule and other cells copied, filled and cleared.
        let r = |text: &str| a1::parse_range(text).unwrap();
        let copy = |from: &str, under: &str| Copied { from: r(from), under: r(under), fill: false, turned: false, all: true };
        let fill = |from: &str, under: &str| Copied { fill: true, ..copy(from, under) };
        for (shift, itself, another) in [
            (copy("A1:B5", "G1:H5"), "A1:A5", "G1:G5"),
            (copy("A2:B3", "G1:H4"), "A1:A5", "G1:G4"),
            (copy("A2:B3", "G1:J4"), "A1:A5", "G1:G4 I1:I4"),
            (copy("A4:A7", "G1:G8"), "A1:A5", "G1:G2 G5:G6"),
            (copy("F1:F3", "A2:A4"), "A1 A5", ""),
            (copy("A1:B5", "A6:B10"), "A1:A10", ""),
            (copy("A2:A3", "A6:A7"), "A1:A7", ""),
            (copy("A1:A5", "A3:A7"), "A1:A7", ""),
            (copy("A1:B5", "A7:B11"), "A1:A5", "A7:A11"),
            (copy("A1:A5", "B1:B5"), "A1:A5", "B1:B5"),
            (Copied { turned: true, ..copy("A1:B3", "G1:I2") }, "A1:A5", "G1:I1"),
            (fill("A5:B5", "A6:B7"), "A1:A7", ""),
            (fill("A2:B2", "A3:B3"), "A1:A5", ""),
            (fill("A3", "B3:F3"), "A1:A5 B3:F3", ""),
            (fill("F1:F3", "A1:A3"), "A4:A5", ""),
        ] {
            let log = [Shift::of(Part::Copied(shift))];
            assert_eq!(shift_rule_cells("A1:A5", &log, false).as_deref(), Some(itself), "{shift:?}");
            let rule = [r("A1:A5")];
            let new = if shift.widens(&rule) { String::new() } else { write_cells(&shift.images(&rule)) };
            assert_eq!(new, another, "{shift:?}");
        }
        // One in two of the cells it is filled from.
        assert_eq!(shift_rule_cells("D1:D9", &[Shift::of(Part::Copied(fill("D9:D10", "D11:D12")))], true).as_deref(), Some("D1:D9 D11"));
        assert_eq!(shift_rule_cells("D9", &[Shift::of(Part::Copied(fill("D8:D9", "D4:D7")))], true).as_deref(), Some("D9 D5 D7"));
        let cleared = |all: bool| [Shift::of(Part::Cleared(r("A2:B3"), all))];
        assert_eq!(shift_rule_cells("A1:A5", &cleared(false), false).as_deref(), Some("A1 A4:A5"));
        assert_eq!(shift_rule_cells("A1:A5", &cleared(false), true).as_deref(), Some("A1:A5"));
        assert_eq!(shift_rule_cells("A2:A3", &cleared(true), true), None);
    }

    #[test]
    fn rules_take_what_is_inserted_after_them() {
        // Measured in Excel, with a validation and with a conditional format.
        let whole = |axis, index| Shift::new(axis, true, index, 2);
        let cells = |axis, index, count, from, to| Shift { part: Some(Part::Band(from, to)), ..Shift::new(axis, true, index, count) };
        for (before, shift, want) in [
            ("B2", whole(Axis::Row, 2), "B2:B4"), ("B2", whole(Axis::Row, 1), "B4"), ("B2", whole(Axis::Row, 3), "B2"),
            ("B2", whole(Axis::Col, 2), "B2:D2"), ("B2", whole(Axis::Col, 1), "D2"),
            ("B2:B4", whole(Axis::Row, 4), "B2:B6"), ("B2:B4", whole(Axis::Row, 1), "B4:B6"), ("B2:C4", whole(Axis::Col, 3), "B2:E4"),
            ("B2:C4", cells(Axis::Row, 4, 2, 1, 1), "B2:C4 B5:B6"), ("B2:C4", cells(Axis::Row, 4, 2, 0, 3), "B2:C6"),
            ("B2:B4", cells(Axis::Col, 2, 1, 1, 1), "B2:B4 C2"), ("B2:C4", cells(Axis::Col, 3, 1, 1, 1), "B2:C4 D2"),
        ] {
            assert_eq!(shift_rule_cells(before, &[shift], true).as_deref(), Some(want), "{before} {shift:?}");
        }
    }

    #[test]
    fn ranges_follow_shifts() {
        assert_eq!(shift_sqref("A1:B2 C5", &rows(true, 1, 1)).as_deref(), Some("A1:B3 C6"));
        assert_eq!(shift_sqref("C5", &rows(false, 4, 1)), None);
        assert_eq!(shift_sqref("A1:C1048576", &rows(true, 3, 1)).as_deref(), Some("A1:C1048576"));
        assert_eq!(shift_sqref("A2:C1048576", &rows(false, 3, 1)).as_deref(), Some("A2:C1048576"));
    }
}
