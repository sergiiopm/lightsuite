//! Writes edited cells, rows and columns into the XML of a sheet.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::engine::types::CellRange;
use crate::xlsx_package::{a1, xml};

use super::grid::{self, Piece};
use super::refs;
use super::rewrite::{shared_masters, Edits};

/// The value of a cell or the result of its formula.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Empty,
    Number(f64),
    Bool(bool),
    /// A string that goes in the cell itself (the result of a formula).
    Inline(String),
    /// Position in the shared strings.
    Shared(usize),
    Error(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Formula {
    pub text: String,
    /// The block of an array formula, and whether it is a dynamic array.
    pub array: Option<(CellRange, bool)>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Content {
    /// Only the value of the formula there is changes.
    Result(Value),
    Constant(Value),
    Formula(Formula, Value),
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct CellChange {
    /// `None` keeps what the cell holds.
    pub content: Option<Content>,
    /// Style index in the file. `None` keeps the one it has.
    pub style: Option<u32>,
    /// The cell no longer exists, not even with a style.
    pub remove: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct RowChange {
    /// Points and whether it was set by hand.
    pub height: Option<(f64, bool)>,
    /// What the file said of its height was for what it had: it says nothing, and Excel fits the row when it opens.
    pub refit: bool,
    pub hidden: Option<bool>,
    /// Style of the row, or `Some(None)` for no style.
    pub style: Option<Option<u32>>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ColChange {
    /// Characters and whether it was set by hand.
    pub width: Option<(f64, bool)>,
    pub hidden: Option<bool>,
    pub style: Option<u32>,
}

/// A number the way Excel writes it: the shortest text that reads back the same.
pub fn number(value: f64) -> String {
    let size = value.abs();
    if value == 0.0 {
        "0".to_string()
    } else if (1e-9..1e21).contains(&size) {
        format!("{value}")
    } else {
        format!("{value:E}").replace("E", if size >= 1.0 { "E+" } else { "E" })
    }
}

/// Text as XML, with the characters XML cannot hold written as Excel does (`_x0001_`).
pub fn escape_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (at, c) in text.char_indices() {
        match c {
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' | '\r' => out.push_str(&format!("_x{:04X}_", c as u32)),
            // `_x0041_` typed by hand is not an escape.
            '_' if text[at..].len() >= 7 && text.as_bytes()[at + 1] == b'x' && text.as_bytes()[at + 6] == b'_' && text.as_bytes()[at + 2..at + 6].iter().all(u8::is_ascii_hexdigit) => out.push_str("_x005F_"),
            c => out.push(c),
        }
    }
    xml::escape(&out).into_owned()
}

fn space(text: &str) -> &'static str {
    let edge = |c: Option<char>| c.is_some_and(char::is_whitespace);
    if edge(text.chars().next()) || edge(text.chars().last()) || text.contains(['\n', '\t']) {
        " xml:space=\"preserve\""
    } else {
        ""
    }
}

/// `<si>` of a plain string.
pub fn shared_string(text: &str, prefix: &str) -> String {
    format!("<{prefix}si><{prefix}t{}>{}</{prefix}t></{prefix}si>", space(text), escape_text(text))
}

/// `t` attribute and `<v>` of a value.
fn value_xml(value: &Value, prefix: &str) -> (Option<&'static str>, String) {
    let v = |text: &str| format!("<{prefix}v>{text}</{prefix}v>");
    match value {
        Value::Empty => (None, String::new()),
        Value::Number(n) if !n.is_finite() => (Some("e"), v("#NUM!")),
        Value::Number(n) => (None, v(&number(*n))),
        Value::Bool(b) => (Some("b"), v(if *b { "1" } else { "0" })),
        Value::Inline(text) => (Some("str"), format!("<{prefix}v{}>{}</{prefix}v>", space(text), escape_text(text))),
        Value::Shared(at) => (Some("s"), v(&at.to_string())),
        // Errors only Sheetlight's engine has: Excel works the formula out when it opens.
        Value::Error(e) if !EXCEL_ERRORS.contains(&e.as_str()) => (None, String::new()),
        Value::Error(e) => (Some("e"), v(e)),
    }
}

const EXCEL_ERRORS: [&str; 7] = ["#REF!", "#NAME?", "#VALUE!", "#DIV/0!", "#N/A", "#NUM!", "#NULL!"];

fn set_type(tag: &str, kind: Option<&str>) -> String {
    match kind {
        Some(kind) => xml::set_attr(tag, "t", kind),
        None => xml::remove_attr(tag, "t"),
    }
}

/// Everything about writing the cells of a sheet that does not depend on the cell.
pub struct CellWriter<'a> {
    pub changes: &'a BTreeMap<(u32, u32), CellChange>,
    pub rows: &'a BTreeMap<u32, RowChange>,
    /// `cm` of a dynamic array in this file.
    pub dynamic: Option<u32>,
}

impl CellWriter<'_> {
    /// The contents of `<sheetData>` with the changes. `prefix` is the namespace prefix of its elements.
    pub fn sheet_data(&self, data: &str, prefix: &str) -> String {
        // Cells whose shared formula loses the cell that has its text need their own.
        let lost: HashSet<(u32, u32)> =
            self.changes.iter().filter(|(_, c)| c.remove || matches!(c.content, Some(Content::Constant(_) | Content::Formula(..)))).map(|(k, _)| *k).collect();
        let masters: HashMap<_, _> = if lost.is_empty() { HashMap::new() } else { shared_masters(data).into_iter().filter(|(_, m)| lost.contains(&(m.row, m.col))).collect() };

        let mut wanted: BTreeMap<u32, Vec<(u32, &CellChange)>> = BTreeMap::new();
        for ((row, col), change) in self.changes {
            wanted.entry(*row).or_default().push((*col, change));
        }
        for row in self.rows.keys() {
            wanted.entry(*row).or_default();
        }
        let mut wanted = wanted.into_iter().peekable();
        let mut out = String::with_capacity(data.len() + self.changes.len() * 32);
        // Up to here the original is copied, and from here it is pending.
        let mut copied = 0;
        for (row, piece) in grid::rows(data) {
            if wanted.peek().is_none() && masters.is_empty() {
                break;
            }
            let start = piece.text.as_ptr() as usize - data.as_ptr() as usize;
            while let Some((new, cells)) = wanted.next_if(|(r, _)| *r < row) {
                out.push_str(&data[copied..start]);
                copied = start;
                self.new_row(new, &cells, prefix, &mut out);
            }
            let cells = wanted.next_if(|(r, _)| *r == row).map(|(_, c)| c);
            let has_child = !masters.is_empty() && memchr::memmem::find(piece.inner.as_bytes(), b"shared").is_some();
            if cells.is_none() && !has_child {
                continue;
            }
            out.push_str(&data[copied..start]);
            copied = start + piece.text.len();
            self.row(row, &piece, &cells.unwrap_or_default(), &masters, prefix, &mut out);
        }
        // Whitespace after the last row stays after the new ones.
        for (new, cells) in wanted {
            out.push_str(&data[copied..]);
            copied = data.len();
            self.new_row(new, &cells, prefix, &mut out);
        }
        out.push_str(&data[copied..]);
        out
    }

    fn new_row(&self, row: u32, cells: &[(u32, &CellChange)], prefix: &str, out: &mut String) {
        let mut inner = String::new();
        for (col, change) in cells {
            inner.push_str(&self.new_cell(row, *col, change, prefix));
        }
        let tag = self.row_tag(row, &format!("<{prefix}row r=\"{}\">", row + 1));
        if inner.is_empty() && !tag.contains("ht=") && !tag.contains("hidden=") && !tag.contains(" s=") {
            return;
        }
        out.push_str(&tag);
        out.push_str(&inner);
        out.push_str(&format!("</{prefix}row>"));
    }

    fn row_tag(&self, row: u32, tag: &str) -> String {
        let Some(change) = self.rows.get(&row) else { return tag.to_string() };
        let mut tag = tag.to_string();
        if let Some(style) = change.style {
            tag = match style {
                Some(s) => xml::set_attr(&xml::set_attr(&tag, "s", &s.to_string()), "customFormat", "1"),
                None => xml::remove_attr(&xml::remove_attr(&tag, "s"), "customFormat"),
            };
        }
        if let Some((height, custom)) = change.height {
            tag = xml::set_attr(&tag, "ht", &number(height));
            tag = if custom { xml::set_attr(&tag, "customHeight", "1") } else { xml::remove_attr(&tag, "customHeight") };
        }
        if change.refit {
            // With only the second one, Excel takes the row as fitted already.
            tag = xml::remove_attr(&xml::remove_attr(&tag, "ht"), "x14ac:dyDescent");
        }
        match change.hidden {
            Some(true) => tag = xml::set_attr(&tag, "hidden", "1"),
            Some(false) => tag = xml::remove_attr(&tag, "hidden"),
            None => {}
        }
        tag
    }

    fn row(&self, row: u32, piece: &Piece<'_>, changes: &[(u32, &CellChange)], masters: &HashMap<String, super::rewrite::Master>, prefix: &str, out: &mut String) {
        let mut tag = self.row_tag(row, piece.tag);
        let mut inner = String::with_capacity(piece.inner.len() + changes.len() * 32);
        let mut pending = changes.iter().peekable();
        let mut widened = false;
        for (col, cell) in grid::cells(piece) {
            while let Some((new, change)) = pending.next_if(|(c, _)| *c < col) {
                let text = self.new_cell(row, *new, change, prefix);
                widened |= !text.is_empty();
                inner.push_str(&text);
            }
            match pending.next_if(|(c, _)| *c == col) {
                Some((_, change)) => inner.push_str(&self.cell(row, col, &cell, change, masters, prefix)),
                None => inner.push_str(&unshared(row, col, &cell, masters).unwrap_or_else(|| cell.text.to_string())),
            }
        }
        for (new, change) in pending {
            let text = self.new_cell(row, *new, change, prefix);
            widened |= !text.is_empty();
            inner.push_str(&text);
        }
        if widened {
            // Only a hint, and it would be wrong.
            tag = xml::remove_attr(&tag, "spans");
        }
        if let (Some(open), false) = (tag.strip_suffix("/>"), inner.is_empty()) {
            tag = format!("{}>", open.trim_end());
        }
        out.push_str(&tag);
        if !tag.ends_with("/>") {
            out.push_str(&inner);
            out.push_str(&format!("</{}>", piece.name()));
        }
    }

    fn new_cell(&self, row: u32, col: u32, change: &CellChange, prefix: &str) -> String {
        if change.remove {
            return String::new();
        }
        let tag = format!("<{prefix}c r=\"{}\">", a1::cell_name(row, col));
        let content = change.content.clone().unwrap_or(Content::Constant(Value::Empty));
        let tag = match change.style {
            Some(0) => tag,
            Some(style) => xml::set_attr(&tag, "s", &style.to_string()),
            None if matches!(content, Content::Constant(Value::Empty)) => return String::new(),
            None => tag,
        };
        self.write(&tag, &content, prefix)
    }

    /// A cell from its start tag, without `t`, `cm` or `vm`.
    fn write(&self, tag: &str, content: &Content, prefix: &str) -> String {
        let (formula, value) = match content {
            Content::Constant(value) | Content::Result(value) => (String::new(), value),
            Content::Formula(formula, value) => {
                let text = xml::escape(&formula.text).into_owned();
                let kind = formula.array.map(|(range, _)| format!(" t=\"array\" ref=\"{}\"", a1::format_range(range))).unwrap_or_default();
                (format!("<{prefix}f{kind}{}>{text}</{prefix}f>", space(&formula.text)), value)
            }
        };
        let (kind, value) = value_xml(value, prefix);
        let mut tag = set_type(tag, kind);
        if let (Content::Formula(Formula { array: Some((_, true)), .. }, _), Some(cm)) = (content, self.dynamic) {
            tag = xml::set_attr(&tag, "cm", &cm.to_string());
        }
        let open = tag.trim_end_matches('>').trim_end_matches('/').trim_end().to_string();
        if formula.is_empty() && value.is_empty() {
            return format!("{open}/>");
        }
        format!("{open}>{formula}{value}</{prefix}c>")
    }

    fn cell(&self, row: u32, col: u32, cell: &Piece<'_>, change: &CellChange, masters: &HashMap<String, super::rewrite::Master>, prefix: &str) -> String {
        if change.remove {
            return String::new();
        }
        let mut tag = cell.tag.to_string();
        if let Some(style) = change.style {
            tag = if style == 0 { xml::remove_attr(&tag, "s") } else { xml::set_attr(&tag, "s", &style.to_string()) };
        }
        match &change.content {
            None => {
                let own = unshared(row, col, cell, masters);
                let text = own.as_deref().unwrap_or(cell.text);
                format!("{tag}{}", &text[cell.tag.len()..])
            }
            Some(Content::Result(value)) => {
                let own = unshared(row, col, cell, masters);
                let formula = match &own {
                    Some(text) => grid::Pieces::of(text).next().and_then(|c| grid::formula(&c)).map(|f| f.text.to_string()),
                    None => grid::formula(cell).map(|f| f.text.to_string()),
                };
                let (kind, value) = value_xml(value, prefix);
                let tag = xml::remove_attr(&set_type(&tag, kind), "vm");
                let open = tag.trim_end_matches('>').trim_end_matches('/').trim_end();
                format!("{open}>{}{value}</{}>", formula.unwrap_or_default(), cell.name())
            }
            Some(content) => {
                for name in ["t", "cm", "vm", "ph"] {
                    tag = xml::remove_attr(&tag, name);
                }
                self.write(&tag, content, prefix)
            }
        }
    }
}

/// The cell with its own formula, when the one it shared has lost its text.
fn unshared(row: u32, col: u32, cell: &Piece<'_>, masters: &HashMap<String, super::rewrite::Master>) -> Option<String> {
    if masters.is_empty() {
        return None;
    }
    let f = grid::formula(cell)?;
    if f.attr("t") != Some("shared") {
        return None;
    }
    let master = masters.get(f.attr("si")?)?;
    let text = refs::translate(&master.formula, i64::from(row) - i64::from(master.row), i64::from(col) - i64::from(master.col));
    let at = f.text.as_ptr() as usize - cell.text.as_ptr() as usize;
    let name = f.name();
    Some(format!("{}<{name}>{}</{name}>{}", &cell.text[..at], xml::escape(&text), &cell.text[at + f.text.len()..]))
}

/// `<cols>` with the changes, as `(first, last, change)` of 0-based columns in order.
pub fn cols(text: Option<&str>, changes: &[(u32, u32, ColChange)], prefix: &str, default_width: f64) -> String {
    // The elements there are, as intervals.
    let mut old: Vec<(u32, u32, String)> = Vec::new();
    if let Some(text) = text {
        for piece in grid::Pieces::of(text).next().map(|root| grid::Pieces::of(root.inner).collect::<Vec<_>>()).unwrap_or_default() {
            let number = |name: &str| piece.attr(name).and_then(|v| v.parse::<u32>().ok()).and_then(|v| v.checked_sub(1));
            if let (Some(min), Some(max)) = (number("min"), number("max")) {
                old.push((min, max, piece.tag.to_string()));
            }
        }
    }
    // Cut at every edge, so that each stretch has one element and one change.
    let mut edges: Vec<u32> = old.iter().flat_map(|(a, b, _)| [*a, b + 1]).chain(changes.iter().flat_map(|(a, b, _)| [*a, b + 1])).collect();
    edges.sort_unstable();
    edges.dedup();
    let mut out: Vec<(u32, u32, String)> = Vec::new();
    for pair in edges.windows(2) {
        let (first, last) = (pair[0], pair[1] - 1);
        let element = old.iter().find(|(a, b, _)| *a <= first && last <= *b).map(|(_, _, tag)| tag.clone());
        let change = changes.iter().find(|(a, b, _)| *a <= first && last <= *b).map(|(_, _, c)| c);
        let tag = match (element, change) {
            (None, None) => continue,
            (Some(tag), None) => tag,
            (element, Some(change)) => {
                let is_new = element.is_none();
                let mut tag = element.unwrap_or_else(|| format!("<{prefix}col min=\"0\" max=\"0\"/>"));
                if let Some((width, custom)) = change.width {
                    tag = xml::set_attr(&tag, "width", &number(width));
                    tag = if custom { xml::set_attr(&tag, "customWidth", "1") } else { xml::remove_attr(&tag, "customWidth") };
                } else if is_new {
                    tag = xml::set_attr(&tag, "width", &number(default_width));
                }
                match change.style {
                    Some(0) => tag = xml::remove_attr(&tag, "style"),
                    Some(style) => tag = xml::set_attr(&tag, "style", &style.to_string()),
                    None => {}
                }
                match change.hidden {
                    Some(true) => tag = xml::set_attr(&tag, "hidden", "1"),
                    Some(false) => tag = xml::remove_attr(&tag, "hidden"),
                    None => {}
                }
                tag
            }
        };
        match out.last_mut() {
            Some((_, end, previous)) if *end + 1 == first && *previous == tag => *end = last,
            _ => out.push((first, last, tag)),
        }
    }
    if out.is_empty() {
        return String::new();
    }
    let inner: String = out.iter().map(|(first, last, tag)| xml::set_attr(&xml::set_attr(tag, "min", &(first + 1).to_string()), "max", &(last + 1).to_string())).map(|t| if t.ends_with("/>") { t } else { format!("{}/>", t.trim_end_matches('>')) }).collect();
    format!("<{prefix}cols>{inner}</{prefix}cols>")
}

/// Order of the children of `<worksheet>` (ECMA-376 Part 1, 18.3.1.99).
const WORKSHEET_ORDER: [&str; 39] = [
    "sheetPr", "dimension", "sheetViews", "sheetFormatPr", "cols", "sheetData", "sheetCalcPr", "sheetProtection", "protectedRanges", "scenarios", "autoFilter", "sortState", "dataConsolidate",
    "customSheetViews", "mergeCells", "phoneticPr", "conditionalFormatting", "dataValidations", "hyperlinks", "printOptions", "pageMargins", "pageSetup", "headerFooter", "rowBreaks", "colBreaks",
    "customProperties", "cellWatches", "ignoredErrors", "smartTags", "drawing", "legacyDrawing", "legacyDrawingHF", "drawingHF", "picture", "oleObjects", "controls", "webPublishItems", "tableParts", "extLst",
];

/// Puts, replaces or (with an empty text) removes a child of `<worksheet>`.
pub fn set_child(sheet: &str, name: &str, new: &str) -> String {
    let elems = xml::elements_upto(sheet, 1);
    let Some(root) = xml::root(&elems) else { return sheet.to_string() };
    let mut edits = Edits::default();
    if let Some(old) = xml::children(&elems, &root).find(|e| e.local() == name) {
        edits.push(old.start, old.end, new);
    } else if !new.is_empty() {
        let order = |local: &str| WORKSHEET_ORDER.iter().position(|n| *n == local);
        let wanted = order(name);
        let at = xml::children(&elems, &root).find(|e| order(e.local()) > wanted).map_or(root.close_start, |e| e.start);
        edits.push(at, at, new);
    }
    edits.apply(sheet)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(data: &str, changes: &[((u32, u32), CellChange)], rows: &[(u32, RowChange)]) -> String {
        let changes = changes.iter().cloned().collect();
        let rows = rows.iter().cloned().collect();
        CellWriter { changes: &changes, rows: &rows, dynamic: Some(1) }.sheet_data(data, "")
    }

    fn constant(value: Value) -> CellChange {
        CellChange { content: Some(Content::Constant(value)), ..CellChange::default() }
    }

    const DATA: &str = r#"<row r="1" spans="1:2" x14ac:dyDescent="0.25"><c r="A1" s="3" t="s"><v>0</v></c><c r="B1"><f>A1*2</f><v>2</v></c></row><row r="4"><c r="A4" t="b"><v>1</v></c></row>"#;

    #[test]
    fn only_the_edited_cells_change() {
        let new = write(DATA, &[((0, 0), constant(Value::Number(5.5))), ((0, 1), CellChange { content: Some(Content::Result(Value::Inline(" x".into()))), ..CellChange::default() })], &[]);
        assert_eq!(new, r#"<row r="1" spans="1:2" x14ac:dyDescent="0.25"><c r="A1" s="3"><v>5.5</v></c><c r="B1" t="str"><f>A1*2</f><v xml:space="preserve"> x</v></c></row><row r="4"><c r="A4" t="b"><v>1</v></c></row>"#);
        let new = write(DATA, &[((2, 1), constant(Value::Shared(7))), ((3, 0), CellChange { style: Some(2), ..CellChange::default() }), ((3, 2), constant(Value::Bool(false))), ((8, 0), constant(Value::Error("#N/A".into())))], &[]);
        assert!(new.ends_with(r#"</row><row r="3"><c r="B3" t="s"><v>7</v></c></row><row r="4"><c r="A4" t="b" s="2"><v>1</v></c><c r="C4" t="b"><v>0</v></c></row><row r="9"><c r="A9" t="e"><v>#N/A</v></c></row>"#), "{new}");
        let gone = CellChange { remove: true, ..CellChange::default() };
        assert!(write(DATA, &[((3, 0), gone)], &[]).ends_with(r#"<row r="4"></row>"#));
        let height = RowChange { height: Some((30.0, true)), hidden: Some(true), ..RowChange::default() };
        let new = write(DATA, &[], &[(3, height.clone()), (5, height)]);
        assert!(new.ends_with(r#"<row r="4" ht="30" customHeight="1" hidden="1"><c r="A4" t="b"><v>1</v></c></row><row r="6" ht="30" customHeight="1" hidden="1"></row>"#), "{new}");
        let refit = RowChange { refit: true, ..RowChange::default() };
        let new = write(r#"<row r="1" spans="1:2" ht="60" x14ac:dyDescent="0.25"/><row r="2" ht="30" x14ac:dyDescent="0.25"/>"#, &[], &[(0, refit.clone()), (4, refit)]);
        assert_eq!(new, r#"<row r="1" spans="1:2"/><row r="2" ht="30" x14ac:dyDescent="0.25"/>"#);
    }

    #[test]
    fn a_shared_formula_survives_losing_its_first_cell() {
        let data = r#"<row r="1"><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f><v>2</v></c></row><row r="2"><c r="B2"><f t="shared" si="0"/><v>4</v></c></row><row r="3"><c r="B3" s="1"><f t="shared" si="0"/><v>6</v></c></row>"#;
        let new = write(data, &[((0, 1), constant(Value::Number(1.0))), ((2, 1), CellChange { content: Some(Content::Result(Value::Number(7.0))), ..CellChange::default() })], &[]);
        assert_eq!(new, r#"<row r="1"><c r="B1"><v>1</v></c></row><row r="2"><c r="B2"><f>A2*2</f><v>4</v></c></row><row r="3"><c r="B3" s="1"><f>A3*2</f><v>7</v></c></row>"#);
        // Changing another one leaves the group alone.
        let new = write(data, &[((1, 1), constant(Value::Number(1.0)))], &[]);
        assert!(new.contains(r#"<f t="shared" ref="B1:B3" si="0">A1*2</f>"#) && new.contains(r#"<f t="shared" si="0"/><v>6</v>"#));
    }

    #[test]
    fn arrays_numbers_and_odd_characters() {
        let range = CellRange { r0: 0, c0: 3, r1: 2, c1: 3 };
        let array = |dynamic| CellChange { content: Some(Content::Formula(Formula { text: "A1:A3&\"<\"".into(), array: Some((range, dynamic)) }, Value::Number(1.0))), ..CellChange::default() };
        assert!(write(DATA, &[((0, 3), array(true))], &[]).contains(r#"<c r="D1" cm="1"><f t="array" ref="D1:D3">A1:A3&amp;&quot;&lt;&quot;</f><v>1</v></c>"#));
        assert!(!write(DATA, &[((0, 3), array(false))], &[]).contains("cm="));
        assert_eq!([number(0.1), number(1e22), number(-2.5e-12), number(1234567890123.0), number(-0.0)], ["0.1", "1E+22", "-2.5E-12", "1234567890123", "0"]);
        assert_eq!(number(f64::MAX).parse::<f64>().unwrap(), f64::MAX);
        assert_eq!(escape_text("a\u{1}<_x0041_\n"), "a_x0001_&lt;_x005F_x0041_\n");
        assert_eq!(shared_string(" a", ""), "<si><t xml:space=\"preserve\"> a</t></si>");
    }

    #[test]
    fn column_elements_are_cut_only_where_needed() {
        let old = r#"<cols><col min="1" max="4" width="9" style="2" customWidth="1" outlineLevel="1"/></cols>"#;
        let hidden = ColChange { hidden: Some(true), ..ColChange::default() };
        assert_eq!(
            cols(Some(old), &[(1, 1, hidden.clone()), (6, 7, hidden)], "", 8.43),
            r#"<cols><col min="1" max="1" width="9" style="2" customWidth="1" outlineLevel="1"/><col min="2" max="2" width="9" style="2" customWidth="1" outlineLevel="1" hidden="1"/><col min="3" max="4" width="9" style="2" customWidth="1" outlineLevel="1"/><col min="7" max="8" width="8.43" hidden="1"/></cols>"#
        );
        assert_eq!(set_child("<worksheet><sheetData/><pageMargins/></worksheet>", "mergeCells", "<m/>"), "<worksheet><sheetData/><m/><pageMargins/></worksheet>");
        assert_eq!(set_child("<worksheet><sheetData/><mergeCells/></worksheet>", "mergeCells", ""), "<worksheet><sheetData/></worksheet>");
    }
}
