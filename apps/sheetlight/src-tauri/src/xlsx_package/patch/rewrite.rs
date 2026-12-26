//! Carries row, column and sheet changes to the XML of a part: every place of SpreadsheetML,
//! DrawingML and VML that names cells is in the tables below.

use crate::engine::types::{Axis, CellRange};
use crate::xlsx_package::a1;
use crate::xlsx_package::xml::{self, Elem};

use super::grid;
use super::refs::{self, shift_cell, shift_rule_cells, shift_sqref, Fates, Shift};

/// `(element, attribute)` holding cell ranges of the sheet the part belongs to.
const RANGE_ATTRS: [(&str, &str); 17] = [
    ("mergeCell", "ref"),
    ("hyperlink", "ref"),
    ("autoFilter", "ref"),
    ("sortState", "ref"),
    ("sortCondition", "ref"),
    ("dimension", "ref"),
    ("table", "ref"),
    ("location", "ref"),
    ("comment", "ref"),
    ("threadedComment", "ref"),
    ("conditionalFormatting", "sqref"),
    ("dataValidation", "sqref"),
    ("protectedRange", "sqref"),
    ("ignoredError", "sqref"),
    ("inputCells", "r"),
    ("cellWatch", "r"),
    ("webPublishItem", "sourceRef"),
];

/// `(element, attribute)` holding a formula.
const FORMULA_ATTRS: [(&str, &str); 11] = [
    ("hyperlink", "location"),
    ("sp", "textlink"),
    ("cxnSp", "textlink"),
    ("pic", "textlink"),
    ("controlPr", "linkedCell"),
    ("controlPr", "listFillRange"),
    ("oleObject", "link"),
    ("formControlPr", "fmlaLink"),
    ("formControlPr", "fmlaRange"),
    ("formControlPr", "fmlaGroup"),
    ("formControlPr", "fmlaTxbx"),
];

/// Elements whose text is a formula.
const FORMULA_TEXTS: [&str; 11] = [
    "f",
    "formula",
    "formula1",
    "formula2",
    "calculatedColumnFormula",
    "totalsRowFormula",
    "definedName",
    "FmlaLink",
    "FmlaRange",
    "FmlaGroup",
    "FmlaTxbx",
];

/// Whether an element holds a formula. In `x14` ones it is one level further down, in `xm:f`.
pub fn is_formula(e: &Elem<'_>, text: &str) -> bool {
    FORMULA_TEXTS.contains(&e.local()) && !e.inner(text).contains('<')
}

/// Elements that mean nothing without children.
const CONTAINERS: [&str; 16] = [
    "mergeCells",
    "hyperlinks",
    "dataValidations",
    "protectedRanges",
    "ignoredErrors",
    "scenario",
    "scenarios",
    "cellWatches",
    "sparklines",
    "sparklineGroup",
    "sparklineGroups",
    "conditionalFormattings",
    "ext",
    "extLst",
    "rowBreaks",
    "colBreaks",
];

pub struct Rewriter<'a> {
    /// What happened to the sheet the part belongs to.
    pub own: &'a [Shift],
    pub fates: &'a Fates,
    /// Tables with another name (in the copy of a sheet).
    pub tables: &'a [(String, String)],
}

/// Replacements in a text, applied together.
#[derive(Debug, Default)]
pub struct Edits(Vec<(usize, usize, String)>);

impl Edits {
    pub fn push(&mut self, start: usize, end: usize, text: impl Into<String>) {
        self.0.push((start, end, text.into()));
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Without the ones between two places.
    pub fn outside(mut self, start: usize, end: usize) -> Self {
        self.0.retain(|(s, _, _)| *s < start || *s >= end);
        self
    }

    /// Applies them. One inside another that starts before is dropped.
    pub fn apply(mut self, text: &str) -> String {
        // At the same place, insertions go first and the longest replacement wins.
        self.0.sort_by_key(|(start, end, _)| (*start, if end == start { 0 } else { usize::MAX - end }));
        let mut out = String::with_capacity(text.len() + self.0.iter().map(|e| e.2.len()).sum::<usize>());
        let mut at = 0;
        for (start, end, new) in &self.0 {
            if *start < at {
                continue;
            }
            out.push_str(&text[at..*start]);
            out.push_str(new);
            at = *end;
        }
        out.push_str(&text[at..]);
        out
    }
}

/// `#REF!$A$1:$B$2` as `#REF!`.
fn bare_errors(formula: &str) -> String {
    let mut parts = formula.split("#REF!");
    let mut out = parts.next().unwrap_or_default().to_string();
    for part in parts {
        out.push_str("#REF!");
        out.push_str(part.trim_start_matches(|c: char| c.is_ascii_alphanumeric() || matches!(c, '$' | ':')));
    }
    out
}

/// The cells of a validation that no other one before it has.
fn only_once(cells: &str, seen: &mut Vec<CellRange>) -> Option<String> {
    let all: Vec<CellRange> = cells.split_ascii_whitespace().filter_map(a1::parse_range).collect();
    let mine = seen.iter().fold(all.clone(), |list, other| list.into_iter().flat_map(|r| refs::left_over(r, *other)).collect());
    let same = mine == all;
    seen.extend(&mine);
    let text = if same { cells.to_string() } else { mine.into_iter().map(a1::format_range).collect::<Vec<_>>().join(" ") };
    (!text.is_empty()).then_some(text)
}

/// Position of each element's parent in `elems`.
fn parents(elems: &[Elem<'_>]) -> Vec<Option<usize>> {
    let mut open: Vec<usize> = Vec::new();
    elems
        .iter()
        .enumerate()
        .map(|(i, e)| {
            open.truncate(e.depth as usize);
            let parent = open.last().copied();
            open.push(i);
            parent
        })
        .collect()
}

impl Rewriter<'_> {
    pub fn formula(&self, formula: &str) -> Option<String> {
        let moved = self.fates.rewrite(formula, self.own);
        if self.tables.is_empty() {
            return moved;
        }
        let renamed = refs::rewrite_tables(moved.as_deref().unwrap_or(formula), |name, columns| {
            let (_, new) = self.tables.iter().find(|(old, _)| old.eq_ignore_ascii_case(name))?;
            Some((new.clone(), columns.to_string()))
        });
        renamed.or(moved)
    }

    /// A formula as it is written in XML.
    pub fn escaped_formula(&self, text: &str) -> Option<String> {
        self.formula(&xml::unescape(text)).map(|f| xml::escape(&f).into_owned())
    }

    fn concerns(&self, text: &str) -> bool {
        !self.own.is_empty() || !self.tables.is_empty() || (!self.fates.is_empty() && self.fates.mentioned_in(text))
    }

    /// The part after the changes, or `None` when it stays as it is. Not for `<sheetData>`.
    pub fn xml(&self, text: &str) -> Option<String> {
        if !self.concerns(text) {
            return None;
        }
        let elems = xml::elements(text);
        let parents = parents(&elems);
        let mut edits = Edits::default();
        let lines = self.lines();
        let mut gone = vec![false; elems.len()];
        // Cells of the validations already seen: a cell has only one, and the first one keeps it.
        let mut validated: Vec<CellRange> = Vec::new();
        let deleted = self.own.iter().any(|s| s.part.is_some() && !s.insert);
        for (i, e) in elems.iter().enumerate() {
            if parents[i].is_some_and(|p| gone[p]) {
                gone[i] = true;
                continue;
            }
            let local = e.local();
            let mut tag = text[e.start..e.open_end].to_string();
            if !self.own.is_empty() {
                if let Some((_, name)) = RANGE_ATTRS.iter().find(|(element, name)| *element == local && e.attr(name).is_some()) {
                    let value = e.attr(name).unwrap_or_default();
                    let moved = match *name {
                        "sqref" if matches!(local, "conditionalFormatting" | "dataValidation") => shift_rule_cells(&value, self.own, local == "dataValidation"),
                        "sqref" => shift_sqref(&value, self.own),
                        _ => shift_sqref(&value, &lines),
                    };
                    let moved = match moved {
                        Some(cells) if local == "dataValidation" && deleted => only_once(&cells, &mut validated),
                        other => other,
                    };
                    match moved {
                        Some(moved) if local == "mergeCell" && !moved.contains(':') => gone[i] = true,
                        Some(moved) if moved != *value => tag = xml::set_attr(&tag, name, &moved),
                        Some(_) => {}
                        None if matches!(local, "dimension" | "table" | "location") => {}
                        None => gone[i] = true,
                    }
                }
                if local == "sqref" {
                    let of = parents[i].map(|p| elems[p].local()).filter(|p| matches!(*p, "conditionalFormatting" | "dataValidation"));
                    match if let Some(of) = of { shift_rule_cells(e.inner(text), self.own, of == "dataValidation") } else { shift_sqref(e.inner(text), self.own) } {
                        Some(moved) => edits.push(e.open_end, e.close_start, moved),
                        // The rule, validation or sparkline it belongs to.
                        None => gone[parents[i].unwrap_or(i)] = true,
                    }
                }
                if local == "brk" {
                    let axis = if parents[i].is_some_and(|p| elems[p].local() == "colBreaks") { Axis::Col } else { Axis::Row };
                    if let Some(id) = e.attr("id").and_then(|v| v.parse::<u32>().ok()) {
                        match self.position(axis, id) {
                            Some(new) => tag = xml::set_attr(&tag, "id", &new.to_string()),
                            None => gone[i] = true,
                        }
                    }
                }
                if local == "filterColumn" {
                    if let Some(first) = parents[i].and_then(|p| elems[p].attr("ref")).and_then(|r| crate::xlsx_package::a1::parse_range(&r)) {
                        let id = e.attr("colId").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
                        let start = super::refs::shift_range(first, &lines).map_or(first.c0, |r| r.c0);
                        match self.position(Axis::Col, first.c0 + id) {
                            Some(new) => tag = xml::set_attr(&tag, "colId", &new.saturating_sub(start).to_string()),
                            None => gone[i] = true,
                        }
                    }
                }
                if matches!(local, "twoCellAnchor" | "oneCellAnchor" | "anchor") {
                    self.move_anchor(text, &elems, e, &mut edits);
                }
                if local == "ClientData" && !self.move_vml(text, &elems, e, &mut edits) {
                    gone[parents[i].unwrap_or(i)] = true;
                }
            }
            for (_, name) in FORMULA_ATTRS.iter().filter(|(element, _)| *element == local) {
                if let Some(moved) = e.attr(name).and_then(|v| self.formula(&v)) {
                    tag = xml::set_attr(&tag, name, &moved);
                }
            }
            if is_formula(e, text) {
                let of = std::iter::successors(parents[i], |p| parents[*p]).take(2).find_map(|p| Some((elems[p].attr("sqref").filter(|_| matches!(elems[p].local(), "conditionalFormatting" | "dataValidation"))?, elems[p].local() == "dataValidation")));
                let moved = match of.and_then(|(cells, validation)| self.relative_formula(&xml::unescape(e.inner(text)), &cells, validation)) {
                    Some(formula) => Some(xml::escape(&formula).into_owned()).filter(|f| f != e.inner(text)),
                    None => self.escaped_formula(e.inner(text)),
                };
                if let Some(moved) = moved {
                    // In the extensions of 2010, Excel does not open a file with `#REF!$A$1`.
                    let moved = if e.prefix() == Some("xm") { bare_errors(&moved) } else { moved };
                    edits.push(e.open_end, e.close_start, moved);
                }
            }
            // The pivot table of a chart: `[file.xlsx]Sheet!Table`.
            if local == "name" && parents[i].is_some_and(|p| elems[p].local() == "pivotSource") {
                let name = xml::unescape(e.inner(text));
                let (from, to) = (name.find(']').map_or(0, |p| p + 1), name.rfind('!').unwrap_or(0));
                if let Some(new) = name.get(from..to).and_then(|sheet| self.fates.new_name(sheet)) {
                    edits.push(e.open_end, e.close_start, xml::escape(&format!("{}{new}{}", &name[..from], &name[to..])));
                }
            }
            if tag != text[e.start..e.open_end] {
                edits.push(e.start, e.open_end, tag);
            }
        }
        remove(text, &elems, &parents, gone, &mut edits);
        (!edits.is_empty()).then(|| edits.apply(text))
    }

    /// The formula of a format or validation, which is said from the first cell it applies to. When
    /// that cell is not the first one any more, it is seen from one that is still there.
    fn relative_formula(&self, formula: &str, cells: &str, validation: bool) -> Option<String> {
        let old: Vec<_> = cells.split_ascii_whitespace().filter_map(crate::xlsx_package::a1::parse_range).collect();
        let base = old.first().map(|r| (r.r0, r.c0))?;
        let now = |at: (u32, u32)| refs::shift_rule_cell(at, self.own, validation);
        let copied = self.own.iter().any(|s| matches!(s.part, Some(refs::Part::Copied(_) | refs::Part::Cleared(..))));
        let new = if copied {
            let cells = shift_rule_cells(cells, self.own, validation)?;
            cells.split_ascii_whitespace().find_map(a1::parse_range).map(|r| (r.r0, r.c0))?
        } else {
            old.iter().find_map(|r| refs::shift_cells(*r, self.own).first().map(|r| (r.r0, r.c0)))?
        };
        if now(base) == Some(new) {
            return None;
        }
        let stays = old.iter().any(|r| r.contains(new.0, new.1)) && now(new) == Some(new);
        let seen = if stays { new } else { old.iter().flat_map(|r| (r.r0..=r.r1).flat_map(|row| (r.c0..=r.c1).map(move |col| (row, col)))).take(10_000).find(|at| now(*at).is_some())? };
        let there = now(seen)?;
        let step = |a: (u32, u32), b: (u32, u32)| (i64::from(b.0) - i64::from(a.0), i64::from(b.1) - i64::from(a.1));
        let (rows, cols) = step(base, seen);
        let from_there = refs::translate(formula, rows, cols);
        let (rows, cols) = step(there, new);
        Some(refs::translate(&self.formula(&from_there).unwrap_or(from_there), rows, cols))
    }

    /// The formula of a format, or a validation, that applies to `cells`.
    pub fn rule_formula(&self, formula: &str, cells: &str, validation: bool) -> Option<String> {
        self.relative_formula(formula, cells, validation).or_else(|| self.formula(formula))
    }

    /// The insertions and deletions of whole rows and columns.
    fn lines(&self) -> Vec<Shift> {
        self.own.iter().filter(|s| s.part.is_none()).copied().collect()
    }

    /// Where a row or column is now.
    pub fn position(&self, axis: Axis, at: u32) -> Option<u32> {
        match axis {
            Axis::Row => shift_cell(at, 0, &self.along(axis)).map(|p| p.0),
            Axis::Col => shift_cell(0, at, &self.along(axis)).map(|p| p.1),
        }
    }

    fn along(&self, axis: Axis) -> Vec<Shift> {
        self.own.iter().filter(|s| s.axis == axis && s.part.is_none()).copied().collect()
    }

    /// Where the edge of an object is now, and whether its cell still exists.
    fn edge(&self, axis: Axis, at: u32) -> (u32, bool) {
        self.own.iter().filter(|s| s.axis == axis && s.part.is_none()).fold((at, true), |(at, alive), s| {
            if at < s.index {
                (at, alive)
            } else if s.insert {
                (at + s.count, alive)
            } else if at < s.index + s.count {
                (s.index, false)
            } else {
                (at - s.count, alive)
            }
        })
    }

    /// `<from>` and `<to>` of an object over the cells.
    fn move_anchor(&self, text: &str, elems: &[Elem<'_>], anchor: &Elem<'_>, edits: &mut Edits) {
        let edit_as = anchor.attr("editAs").unwrap_or_default();
        // In a form control it is said with two attributes.
        let on = |name: &str| anchor.attr(name).is_some_and(|v| v == "1" || v == "true");
        let control = anchor.local() == "anchor";
        if edit_as == "absolute" || (control && !on("moveWithCells") && !on("sizeWithCells")) {
            return;
        }
        let sizes = if control { on("sizeWithCells") } else { edit_as != "oneCell" };
        for (axis, name, offset) in [(Axis::Row, "row", "rowOff"), (Axis::Col, "col", "colOff")] {
            let mut delta = 0i64;
            for corner in ["from", "to"] {
                let Some(point) = xml::children(elems, anchor).find(|e| e.local() == corner) else { continue };
                let Some(at) = xml::children(elems, point).find(|e| e.local() == name) else { continue };
                let Ok(old) = at.inner(text).trim().parse::<u32>() else { continue };
                let (mut new, alive) = self.edge(axis, old);
                if corner == "from" {
                    delta = i64::from(new) - i64::from(old);
                } else if !sizes {
                    new = (i64::from(old) + delta).max(0) as u32;
                }
                if new != old {
                    edits.push(at.open_end, at.close_start, new.to_string());
                }
                if !alive && (corner == "from" || sizes) {
                    if let Some(off) = xml::children(elems, point).find(|e| e.local() == offset) {
                        edits.push(off.open_end, off.close_start, "0");
                    }
                }
            }
        }
    }

    /// The box of a note or form control. `false` when the cell of the note is gone.
    fn move_vml(&self, text: &str, elems: &[Elem<'_>], data: &Elem<'_>, edits: &mut Edits) -> bool {
        let find = |name: &str| xml::children(elems, data).find(|e| e.local() == name);
        let number = |name: &str| find(name).and_then(|e| Some((e, e.inner(text).trim().parse::<u32>().ok()?)));
        let (mut rows, mut cols) = (None, None);
        if let (Some((row_el, row)), Some((col_el, col))) = (number("Row"), number("Column")) {
            let Some((new_row, new_col)) = shift_cell(row, col, &self.lines()) else { return false };
            edits.push(row_el.open_end, row_el.close_start, new_row.to_string());
            edits.push(col_el.open_end, col_el.close_start, new_col.to_string());
            rows = Some(i64::from(new_row) - i64::from(row));
            cols = Some(i64::from(new_col) - i64::from(col));
        }
        if let Some(anchor) = find("Anchor") {
            let mut parts: Vec<i64> = anchor.inner(text).split(',').filter_map(|p| p.trim().parse().ok()).collect();
            if parts.len() == 8 {
                for (at, axis, delta) in [(0, Axis::Col, cols), (2, Axis::Row, rows), (4, Axis::Col, cols), (6, Axis::Row, rows)] {
                    parts[at] = match delta {
                        Some(delta) => (parts[at] + delta).max(0),
                        None => i64::from(self.edge(axis, parts[at].max(0) as u32).0),
                    };
                }
                let moved: Vec<String> = parts.iter().map(i64::to_string).collect();
                edits.push(anchor.open_end, anchor.close_start, moved.join(", "));
            }
        }
        true
    }

    /// `<sheetData>` contents after the changes.
    pub fn sheet_data(&self, data: &str) -> Option<String> {
        if !self.concerns(data) {
            return None;
        }
        // Cells that share a formula stop sharing it when their references move: from
        // each of them the change is different.
        let unshare = !self.own.is_empty() || self.fates.moves_cells();
        let masters = if unshare { shared_masters(data) } else { Default::default() };
        let (row_log, col_log) = (self.along(Axis::Row), self.along(Axis::Col));
        let cols_move = !col_log.is_empty();
        let mut out = String::with_capacity(data.len() + data.len() / 8);
        let mut grouped = self.new_grouped_rows(data).into_iter().peekable();
        let mut prefix = "";
        for (row, piece) in grid::rows(data) {
            let Some((new_row, _)) = shift_cell(row, 0, &row_log) else { continue };
            prefix = piece.name().trim_end_matches("row");
            while let Some((new, level)) = grouped.next_if(|(new, _)| *new < new_row) {
                out.push_str(&format!(r#"<{prefix}row r="{}" outlineLevel="{level}"/>"#, new + 1));
            }
            let mut tag = piece.tag.to_string();
            if new_row != row {
                tag = xml::set_attr(&tag, "r", &(new_row + 1).to_string());
            }
            if cols_move {
                tag = xml::remove_attr(&tag, "spans");
            }
            out.push_str(&tag);
            if piece.tag.ends_with("/>") {
                continue;
            }
            for (col, cell) in grid::cells(&piece) {
                let Some((_, new_col)) = shift_cell(0, col, &col_log) else { continue };
                let start = if (new_row, new_col) == (row, col) {
                    cell.tag.to_string()
                } else {
                    xml::set_attr(cell.tag, "r", &crate::xlsx_package::a1::cell_name(new_row, new_col))
                };
                out.push_str(&start);
                match grid::formula(&cell) {
                    None => out.push_str(&cell.text[cell.tag.len()..]),
                    Some(f) => {
                        let at = f.text.as_ptr() as usize - cell.text.as_ptr() as usize;
                        out.push_str(&cell.text[cell.tag.len()..at]);
                        out.push_str(&self.cell_formula(&f, row, col, &masters));
                        out.push_str(&cell.text[at + f.text.len()..]);
                    }
                }
            }
            out.push_str("</");
            out.push_str(piece.name());
            out.push('>');
        }
        for (new, level) in grouped {
            out.push_str(&format!(r#"<{prefix}row r="{}" outlineLevel="{level}"/>"#, new + 1));
        }
        Some(out)
    }

    /// The rows inserted under one of a group, which are of that group, and their level.
    fn new_grouped_rows(&self, data: &str) -> Vec<(u32, u32)> {
        let whole = |s: &&Shift| s.axis == Axis::Row && s.part.is_none();
        if !self.own.iter().any(|s| s.insert && whole(&s)) {
            return Vec::new();
        }
        // Row, level, and whether it is new.
        let mut levels: Vec<(u32, u32, bool)> =
            grid::rows(data).filter_map(|(row, piece)| Some((row, piece.attr("outlineLevel")?.parse().ok()?, false))).filter(|(_, level, _)| *level > 0).collect();
        for shift in self.own.iter().filter(whole) {
            let end = shift.index + shift.count;
            if shift.insert {
                let above = levels.iter().find(|(row, ..)| *row + 1 == shift.index).map(|(_, level, _)| *level);
                levels.iter_mut().filter(|(row, ..)| *row >= shift.index).for_each(|(row, ..)| *row += shift.count);
                levels.extend((shift.index..end).filter_map(|row| Some((row, above?, true))));
            } else {
                levels.retain(|(row, ..)| !(shift.index..end).contains(row));
                levels.iter_mut().filter(|(row, ..)| *row >= end).for_each(|(row, ..)| *row -= shift.count);
            }
        }
        levels.sort_unstable();
        levels.into_iter().filter(|(.., new)| *new).map(|(row, level, _)| (row, level)).collect()
    }

    fn cell_formula(&self, f: &grid::Piece<'_>, row: u32, col: u32, masters: &Masters) -> String {
        let name = f.name();
        if f.attr("t") == Some("shared") {
            if let Some(master) = f.attr("si").and_then(|si| masters.get(si)) {
                let seen = refs::translate(&master.formula, i64::from(row) - i64::from(master.row), i64::from(col) - i64::from(master.col));
                let moved = self.formula(&seen).unwrap_or(seen);
                return format!("<{name}>{}</{name}>", xml::escape(&moved));
            }
        }
        let mut tag = f.tag.to_string();
        if !self.own.is_empty() {
            // The block of an array formula, and the inputs of a data table.
            for attr in ["ref", "r1", "r2"] {
                if let Some(moved) = f.attr(attr).and_then(|r| shift_sqref(r, &self.lines())) {
                    tag = xml::set_attr(&tag, attr, &moved);
                }
            }
        }
        match self.escaped_formula(f.inner) {
            Some(moved) => format!("{tag}{moved}</{name}>"),
            None => format!("{tag}{}", &f.text[f.tag.len()..]),
        }
    }
}

/// Drops the elements marked in `gone`, the containers that end up empty, and counts again.
fn remove(text: &str, elems: &[Elem<'_>], parents: &[Option<usize>], mut gone: Vec<bool>, edits: &mut Edits) {
    let mut children = vec![0usize; elems.len()];
    for parent in parents.iter().flatten() {
        children[*parent] += 1;
    }
    let mut left = children.clone();
    for i in (0..elems.len()).rev() {
        let empty = children[i] > 0 && left[i] == 0 && CONTAINERS.contains(&elems[i].local());
        gone[i] |= empty;
        if gone[i] {
            if let Some(parent) = parents[i] {
                left[parent] -= 1;
                // A group keeps its colours, which are of nothing without the sparklines.
                gone[parent] |= elems[i].local() == "sparklines";
            }
        }
    }
    for (i, e) in elems.iter().enumerate() {
        if gone[i] {
            if !parents[i].is_some_and(|p| gone[p]) {
                edits.0.retain(|(start, _, _)| *start < e.start || *start >= e.end);
                edits.push(e.start, e.end, "");
            }
        } else if left[i] != children[i] {
            let mut tag = text[e.start..e.open_end].to_string();
            for name in ["count", "manualBreakCount"] {
                if e.attr(name).is_some() {
                    tag = xml::set_attr(&tag, name, &left[i].to_string());
                }
            }
            if tag != text[e.start..e.open_end] {
                edits.push(e.start, e.open_end, tag);
            }
        }
    }
}

pub struct Master {
    pub row: u32,
    pub col: u32,
    pub formula: String,
}

pub type Masters = std::collections::HashMap<String, Master>;

/// The cells that hold the text of each shared formula, by group.
pub fn shared_masters(data: &str) -> Masters {
    let mut out = Masters::new();
    if memchr::memmem::find(data.as_bytes(), b"shared").is_none() {
        return out;
    }
    for (row, piece) in grid::rows(data) {
        if memchr::memmem::find(piece.inner.as_bytes(), b"shared").is_none() {
            continue;
        }
        for (col, cell) in grid::cells(&piece) {
            let Some(f) = grid::formula(&cell) else { continue };
            if f.attr("t") == Some("shared") && !f.inner.trim().is_empty() {
                if let Some(si) = f.attr("si") {
                    out.insert(si.to_string(), Master { row, col, formula: xml::unescape(f.inner).into_owned() });
                }
            }
        }
    }
    out
}

/// `<col>` elements after inserting and deleting columns.
pub fn shift_cols(text: &str, own: &[Shift]) -> Option<String> {
    let moved = |min: u32, max: u32| {
        let whole = crate::engine::types::CellRange { r0: 0, c0: min, r1: 0, c1: max };
        let lines: Vec<Shift> = own.iter().filter(|s| s.part.is_none()).copied().collect();
        refs::shift_range(whole, &lines).map(|r| (r.c0, r.c1))
    };
    let elems = xml::elements(text);
    let root = xml::root(&elems)?;
    let mut inner = String::new();
    for col in xml::children(&elems, &root) {
        let number = |name: &str| col.attr(name).and_then(|v| v.parse::<u32>().ok()).and_then(|v| v.checked_sub(1));
        let (Some(min), Some(max)) = (number("min"), number("max")) else { continue };
        let Some((min, max)) = moved(min, max) else { continue };
        let tag = xml::set_attr(&xml::set_attr(&text[col.start..col.open_end], "min", &(min + 1).to_string()), "max", &(max + 1).to_string());
        inner.push_str(&tag);
        inner.push_str(&text[col.open_end..col.end]);
    }
    Some(if inner.is_empty() { String::new() } else { format!("{}{inner}{}", &text[..root.open_end], &text[root.close_start..]) })
}

#[cfg(test)]
mod tests {
    use super::super::refs::Fate;
    use super::*;

    fn run(text: &str, own: &[Shift]) -> String {
        Rewriter { own, fates: &Fates::default(), tables: &[] }.xml(text).unwrap_or_else(|| text.to_string())
    }

    const ROW_3: Shift = Shift { axis: Axis::Row, insert: true, index: 2, count: 1, table: None, part: None, time: 0 };
    const NO_ROW_3: Shift = Shift { axis: Axis::Row, insert: false, index: 2, count: 1, table: None, part: None, time: 0 };
    const COL_B: Shift = Shift { axis: Axis::Col, insert: true, index: 1, count: 1, table: None, part: None, time: 0 };
    const NO_COL_B: Shift = Shift { axis: Axis::Col, insert: false, index: 1, count: 1, table: None, part: None, time: 0 };

    #[test]
    fn a_cell_has_one_validation() {
        // Excel, deleting B4:C5 with the cells on the right moving: those of B stay.
        let left = Shift { part: Some(refs::Part::Band(3, 4)), ..Shift::new(Axis::Col, false, 1, 2) };
        let text = r#"<dataValidations><dataValidation type="whole" sqref="B2:B6"/><dataValidation type="date" sqref="D2:D6"/></dataValidations>"#;
        assert_eq!(run(text, &[left]), r#"<dataValidations><dataValidation type="whole" sqref="B2:B6"/><dataValidation type="date" sqref="D2:D3 D6"/></dataValidations>"#);
    }

    #[test]
    fn a_formula_inside_another_element() {
        let moved = |log: &[Shift]| run(r#"<x14:dataValidation><x14:formula1><xm:f>H!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>F2:F9</xm:sqref></x14:dataValidation>"#, log);
        assert_eq!(moved(&[NO_ROW_3]), r#"<x14:dataValidation><x14:formula1><xm:f>H!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>F2:F8</xm:sqref></x14:dataValidation>"#);
    }

    #[test]
    fn what_named_a_sheet_that_changed() {
        let mut fates = Fates::default();
        fates.insert("Listas", Fate { deleted: true, ..Fate::default() });
        fates.insert("Resumen", Fate { renamed: Some("A & B".into()), ..Fate::default() });
        let run = |text: &str| Rewriter { own: &[], fates: &fates, tables: &[] }.xml(text).unwrap();
        assert_eq!(run("<x14:formula1><xm:f>SUM(Listas!$A$1:$A$3)</xm:f></x14:formula1>"), "<x14:formula1><xm:f>SUM(#REF!)</xm:f></x14:formula1>");
        assert_eq!(
            run("<c:pivotSource><c:name>[a.xlsx]Resumen!Dinamica2</c:name><c:fmtId val=\"0\"/></c:pivotSource>"),
            "<c:pivotSource><c:name>[a.xlsx]A &amp; B!Dinamica2</c:name><c:fmtId val=\"0\"/></c:pivotSource>"
        );
    }

    #[test]
    fn sheet_features_follow_their_cells() {
        assert_eq!(run(r#"<mergeCells count="2"><mergeCell ref="A3:B3"/><mergeCell ref="A5:B6"/></mergeCells>"#, &[NO_ROW_3]), r#"<mergeCells count="1"><mergeCell ref="A4:B5"/></mergeCells>"#);
        assert_eq!(run(r#"<x><mergeCells count="1"><mergeCell ref="A3:B3"/></mergeCells></x>"#, &[NO_ROW_3]), "<x></x>");
        assert_eq!(
            run(r#"<conditionalFormatting sqref="A1:A9 C3"><cfRule type="expression"><formula>$A3&gt;1</formula></cfRule></conditionalFormatting>"#, &[ROW_3]),
            r#"<conditionalFormatting sqref="A1:A10 C4"><cfRule type="expression"><formula>$A4&gt;1</formula></cfRule></conditionalFormatting>"#
        );
        assert_eq!(
            run(r#"<extLst><ext><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>H!A3</xm:f><xm:sqref>F3</xm:sqref></x14:sparkline><x14:sparkline><xm:f>H!A4</xm:f><xm:sqref>F4</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>"#, &[NO_ROW_3]),
            r#"<extLst><ext><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>H!A4</xm:f><xm:sqref>F3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>"#
        );
        assert_eq!(run(r#"<rowBreaks count="2" manualBreakCount="2"><brk id="2"/><brk id="9"/></rowBreaks>"#, &[NO_ROW_3]), r#"<rowBreaks count="1" manualBreakCount="1"><brk id="8"/></rowBreaks>"#);
        assert_eq!(
            run(r#"<autoFilter ref="A1:D9"><filterColumn colId="1"/><filterColumn colId="3"/></autoFilter>"#, &[NO_COL_B]),
            r#"<autoFilter ref="A1:C9"><filterColumn colId="2"/></autoFilter>"#
        );
        assert_eq!(shift_cols(r#"<cols><col min="1" max="2" width="9"/><col min="3" max="3" width="4"/></cols>"#, &[COL_B]).unwrap(), r#"<cols><col min="1" max="3" width="9"/><col min="4" max="4" width="4"/></cols>"#);
    }

    #[test]
    fn objects_move_as_excel_says() {
        let anchor = |edit: &str, from: u32, to: u32| {
            format!(r#"<xdr:twoCellAnchor{edit}><xdr:from><xdr:col>0</xdr:col><xdr:colOff>5</xdr:colOff><xdr:row>{from}</xdr:row><xdr:rowOff>7</xdr:rowOff></xdr:from><xdr:to><xdr:col>3</xdr:col><xdr:colOff>5</xdr:colOff><xdr:row>{to}</xdr:row><xdr:rowOff>7</xdr:rowOff></xdr:to></xdr:twoCellAnchor>"#)
        };
        assert_eq!(run(&anchor("", 1, 8), &[ROW_3]), anchor("", 1, 9));
        assert_eq!(run(&anchor("", 4, 8), &[ROW_3]), anchor("", 5, 9));
        assert_eq!(run(&anchor(r#" editAs="oneCell""#, 1, 8), &[ROW_3]), anchor(r#" editAs="oneCell""#, 1, 8));
        assert_eq!(run(&anchor(r#" editAs="absolute""#, 4, 8), &[ROW_3]), anchor(r#" editAs="absolute""#, 4, 8));
        let note = |row: u32, a: u32| format!("<v:shape><x:ClientData ObjectType=\"Note\"><x:Anchor>1, 15, {a}, 2, 3, 15, {}, 4</x:Anchor><x:Row>{row}</x:Row><x:Column>0</x:Column></x:ClientData></v:shape>", a + 4);
        assert_eq!(run(&note(5, 4), &[ROW_3]), note(6, 5));
        assert_eq!(run(&format!("<xml>{}</xml>", note(2, 1)), &[NO_ROW_3]), "<xml></xml>");
    }

    #[test]
    fn cells_move_and_stop_sharing_formulas() {
        let data = r#"<row r="2" spans="1:3" ht="20"><c r="A2" s="4"><v>1</v></c><c r="C2"><f t="shared" ref="C2:C4" si="0">A2*$B$2</f><v>2</v></c></row><row r="3"><c r="C3"><f t="shared" si="0"/><v>3</v></c></row><row r="4"><c r="C4"><f t="shared" si="0"/><v>4</v></c></row>"#;
        let fates = Fates::default();
        let run = |own: &[Shift]| Rewriter { own, fates: &fates, tables: &[] }.sheet_data(data).unwrap();
        assert_eq!(
            run(&[NO_ROW_3]),
            r#"<row r="2" spans="1:3" ht="20"><c r="A2" s="4"><v>1</v></c><c r="C2"><f>A2*$B$2</f><v>2</v></c></row><row r="3"><c r="C3"><f>A3*$B$2</f><v>4</v></c></row>"#
        );
        assert!(run(&[COL_B]).starts_with(r#"<row r="2" ht="20"><c r="A2" s="4"><v>1</v></c><c r="D2"><f>A2*$C$2</f>"#));
        // What Excel does: a new row is of the group of the one above it.
        let grouped = r#"<row r="1"/><row r="2" outlineLevel="1"/><row r="3" outlineLevel="2"/><row r="4"/>"#;
        let insert = |own: &[Shift]| Rewriter { own, fates: &fates, tables: &[] }.sheet_data(grouped).unwrap();
        let at = |index: u32| Shift { index, ..ROW_3 };
        assert_eq!(insert(&[at(1)]), r#"<row r="1"/><row r="3" outlineLevel="1"/><row r="4" outlineLevel="2"/><row r="5"/>"#);
        assert_eq!(insert(&[at(2)]), r#"<row r="1"/><row r="2" outlineLevel="1"/><row r="3" outlineLevel="1"/><row r="4" outlineLevel="2"/><row r="5"/>"#);
        assert_eq!(insert(&[at(3), at(3)]), r#"<row r="1"/><row r="2" outlineLevel="1"/><row r="3" outlineLevel="2"/><row r="4" outlineLevel="2"/><row r="5" outlineLevel="2"/><row r="6"/>"#);
        let mut renamed = Fates::default();
        renamed.insert("Hoja1", Fate { renamed: Some("Datos".into()), ..Fate::default() });
        let own = Rewriter { own: &[], fates: &renamed, tables: &[] };
        assert_eq!(own.sheet_data(data), None);
        assert_eq!(own.sheet_data(r#"<row r="1"><c r="A1"><f t="shared" ref="A1:A2" si="0">Hoja1!B1</f></c></row>"#).unwrap(), r#"<row r="1"><c r="A1"><f t="shared" ref="A1:A2" si="0">Datos!B1</f></c></row>"#);
    }
}
