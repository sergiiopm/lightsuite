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
}

impl Shift {
    pub fn new(axis: Axis, insert: bool, index: u32, count: u32) -> Shift {
        Shift { axis, insert, index, count, table: None }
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

/// `ref` and `sqref` values. `None` when nothing is left.
pub fn shift_sqref(text: &str, log: &[Shift]) -> Option<String> {
    let mut out: Vec<Cow<'_, str>> = Vec::new();
    for item in text.split_ascii_whitespace() {
        match a1::parse_range(item) {
            Some(range) => match shift_range(range, log) {
                Some(moved) if moved == range => out.push(item.into()),
                Some(moved) => out.push(a1::format_range(moved).into()),
                None => {}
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

    fn shifted(&self, log: &[Shift]) -> Option<Reference> {
        let before = self.range();
        let after = shift_range(before, log)?;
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
/// follows it, and returns their replacements.
pub fn rewrite_tables(formula: &str, mut visit: impl FnMut(&str, &str) -> Option<(String, String)>) -> Option<String> {
    let mut out = String::new();
    let (mut copied, mut i) = (0, 0);
    while i < formula.len() {
        let rest = &formula[i..];
        match rest.as_bytes()[0] {
            quote @ (b'"' | b'\'') => i += quoted(rest, quote),
            b'[' => i += brackets(rest),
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

    pub fn is_empty(&self) -> bool {
        self.by_name.is_empty()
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
            let shifted = |log: &[Shift]| if is_name { Some(*reference) } else { reference.shifted(log) };
            match sheet {
                SheetPart::Own => match shifted(own) {
                    Some(same) if same == *reference => Rewrite::Keep,
                    target => Rewrite::To(None, target),
                },
                SheetPart::Named(name) => match self.get(name) {
                    None => Rewrite::Keep,
                    // Without the cells, as Excel does: it does not open a name with `#REF!$A$1:$B$2`.
                    Some(fate) if fate.deleted => Rewrite::To(Some(String::new()), None),
                    Some(fate) => {
                        let target = shifted(&fate.log);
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
    fn ranges_follow_shifts() {
        assert_eq!(shift_sqref("A1:B2 C5", &rows(true, 1, 1)).as_deref(), Some("A1:B3 C6"));
        assert_eq!(shift_sqref("C5", &rows(false, 4, 1)), None);
        assert_eq!(shift_sqref("A1:C1048576", &rows(true, 3, 1)).as_deref(), Some("A1:C1048576"));
        assert_eq!(shift_sqref("A2:C1048576", &rows(false, 3, 1)).as_deref(), Some("A2:C1048576"));
    }
}
