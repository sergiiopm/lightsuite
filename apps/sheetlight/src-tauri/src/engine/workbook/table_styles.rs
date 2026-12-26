//! What a table looks like by its style: fills, letters and lines that are in no cell. They are
//! only drawn, under the format that each cell has of its own and under conditional formats.
//!
//! The order of the parts of a style and how stripes are counted were measured in Excel.

use std::collections::HashMap;
use std::sync::Arc;

use ironcalc_base::types::{Color, Theme};

use super::styles::resolve_color;
use super::tables::Table;
use super::WorkbookBackend;
use crate::engine::types::*;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::xml;

/// The 60 styles that Excel brings, one in each line.
const BUILT_IN: &str = include_str!("../../../assets/table-styles/styles.txt");

/// The parts of a style, from the one that goes under all the others to the one over them.
const PARTS: [&str; 13] = [
    "wholeTable", "firstColumnStripe", "secondColumnStripe", "firstRowStripe", "secondRowStripe", "lastColumn", "firstColumn", "headerRow", "totalRow",
    "firstHeaderCell", "lastHeaderCell", "firstTotalCell", "lastTotalCell",
];
const WHOLE: usize = 0;
const COL_1: usize = 1;
const COL_2: usize = 2;
const ROW_1: usize = 3;
const ROW_2: usize = 4;
const LAST_COL: usize = 5;
const FIRST_COL: usize = 6;
const HEAD: usize = 7;
const TOTAL: usize = 8;
const HEAD_FIRST: usize = 9;
const HEAD_LAST: usize = 10;
const TOTAL_FIRST: usize = 11;
const TOTAL_LAST: usize = 12;

const LEFT: usize = 0;
const RIGHT: usize = 1;
const TOP: usize = 2;
const BOTTOM: usize = 3;
/// The lines of a part, with the ones inside it, down and across.
const LINES: [&str; 6] = ["left", "right", "top", "bottom", "vertical", "horizontal"];
const SHORT_LINES: [&str; 6] = ["l", "r", "t", "b_", "v", "h"];

#[derive(Debug, Clone, Default, PartialEq)]
struct Look {
    bold: Option<bool>,
    italic: Option<bool>,
    strike: Option<bool>,
    underline: Option<bool>,
    color: Option<Color>,
    fill: Option<Color>,
    lines: [Option<(BorderStyle, Color)>; 6],
}

#[derive(Debug, Clone, PartialEq)]
struct Part {
    look: Look,
    /// Rows or columns of a stripe.
    size: u32,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TableStyle([Option<Part>; 13]);

/// What a table says of its look.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Dress {
    style: Option<Arc<TableStyle>>,
    first_column: bool,
    last_column: bool,
    row_stripes: bool,
    column_stripes: bool,
}

fn line_style(name: &str) -> Option<BorderStyle> {
    Some(match name {
        "thin" => BorderStyle::Thin,
        "hair" => BorderStyle::Hair,
        "medium" => BorderStyle::Medium,
        "thick" => BorderStyle::Thick,
        "double" => BorderStyle::Double,
        "dotted" => BorderStyle::Dotted,
        "none" | "" => return None,
        _ => BorderStyle::Dashed,
    })
}

/// `4`, `4+0.8` or `0-0.15`: a color of the theme and its tint.
fn short_color(text: &str) -> Option<Color> {
    let at = text.find(['+', '-']).unwrap_or(text.len());
    let tint = if at < text.len() { text[at..].parse().ok()? } else { 0.0 };
    Some(Color::Theme(text[..at].parse().ok()?, tint))
}

fn built_in(name: &str) -> Option<TableStyle> {
    let line = BUILT_IN.lines().find(|l| l.split_once('|').is_some_and(|(n, _)| n.eq_ignore_ascii_case(name)))?;
    let mut out = TableStyle::default();
    for part in line.split('|').skip(1) {
        let mut words = part.split(' ');
        let at = words.next().and_then(|name| PARTS.iter().position(|p| *p == name))?;
        let mut look = Look::default();
        for word in words {
            match word.split_once('=') {
                None => look.bold = (word == "b").then_some(true),
                Some(("c", color)) => look.color = short_color(color),
                Some(("f", color)) => look.fill = short_color(color),
                Some((line, said)) => {
                    let (style, color) = said.split_once(',')?;
                    let at = SHORT_LINES.iter().position(|l| *l == line)?;
                    look.lines[at] = line_style(style).zip(short_color(color));
                }
            }
        }
        out.0[at] = Some(Part { look, size: 1 });
    }
    Some(out)
}

fn color_of(e: &xml::Elem<'_>) -> Option<Color> {
    if let Some(rgb) = e.attr("rgb") {
        return Some(Color::Rgb(format!("#{}", rgb.get(rgb.len().checked_sub(6)?..)?)));
    }
    Some(Color::Theme(e.attr("theme")?.parse().ok()?, e.attr("tint").and_then(|t| t.parse().ok()).unwrap_or(0.0)))
}

fn look_of(elems: &[xml::Elem<'_>], dxf: &xml::Elem<'_>) -> Look {
    let mut look = Look::default();
    for part in xml::children(elems, dxf) {
        match part.local() {
            "font" => {
                for e in xml::children(elems, part) {
                    let on = Some(!e.attr("val").is_some_and(|v| matches!(&*v, "0" | "false" | "none")));
                    match e.local() {
                        "b" => look.bold = on,
                        "i" => look.italic = on,
                        "strike" => look.strike = on,
                        "u" => look.underline = on,
                        "color" => look.color = color_of(e),
                        _ => {}
                    }
                }
            }
            "fill" => {
                let color = |name: &str| xml::descendants(elems, part, name).next().and_then(color_of);
                let none = xml::children(elems, part).any(|e| e.attr("patternType").as_deref() == Some("none"));
                look.fill = if none { None } else { color("bgColor").or_else(|| color("fgColor")).or_else(|| color("color")) };
            }
            "border" => {
                for e in xml::children(elems, part) {
                    let name = match e.local() {
                        "start" => "left",
                        "end" => "right",
                        name => name,
                    };
                    let Some(at) = LINES.iter().position(|l| *l == name) else { continue };
                    let color = xml::children(elems, e).next().and_then(color_of).unwrap_or(Color::Theme(1, 0.0));
                    look.lines[at] = e.attr("style").and_then(|s| line_style(&s)).map(|style| (style, color));
                }
            }
            _ => {}
        }
    }
    look
}

/// The styles that the workbook has of its own, by their name in lower case.
fn own_styles(text: &str) -> HashMap<String, Arc<TableStyle>> {
    if !text.contains("tableStyleElement") {
        return HashMap::new();
    }
    let elems = xml::elements(text);
    let looks: Vec<Look> = match elems.iter().find(|e| e.local() == "dxfs") {
        Some(dxfs) => xml::children(&elems, dxfs).map(|dxf| look_of(&elems, dxf)).collect(),
        None => Vec::new(),
    };
    let mut out = HashMap::new();
    for style in elems.iter().filter(|e| e.local() == "tableStyle") {
        let Some(name) = style.attr("name") else { continue };
        let mut parts = TableStyle::default();
        for e in xml::children(&elems, style) {
            let at = e.attr("type").and_then(|kind| PARTS.iter().position(|p| *p == &*kind));
            let look = e.attr("dxfId").and_then(|id| looks.get(id.parse::<usize>().ok()?).cloned());
            let size = e.attr("size").and_then(|s| s.parse().ok()).unwrap_or(1).clamp(1, 9);
            if let (Some(at), Some(look)) = (at, look) {
                parts.0[at] = Some(Part { look, size });
            }
        }
        out.insert(name.to_lowercase(), Arc::new(parts));
    }
    out
}

/// What the tables of the file say of their look, by their name in lower case.
pub(super) fn read(pkg: &Package) -> HashMap<String, Dress> {
    let mut styles = pkg.text("xl/styles.xml").map(|text| own_styles(&text)).unwrap_or_default();
    let mut out = HashMap::new();
    for (_, path) in pkg.worksheets() {
        for rel in pkg.rels(&path).iter().filter(|r| r.rel_type.ends_with("/table") && !r.external) {
            let Some(text) = pkg.text(&crate::xlsx_package::package::resolve_target(&path, &rel.target)) else { continue };
            let elems = xml::elements(&text);
            let name = xml::root(&elems).and_then(|root| root.attr("displayName").map(|n| n.to_lowercase()));
            let (Some(name), Some(info)) = (name, elems.iter().find(|e| e.local() == "tableStyleInfo")) else { continue };
            let says = |what: &str| info.attr(what).is_some_and(|v| matches!(&*v, "1" | "true"));
            let Some(style) = info.attr("name").filter(|n| !n.is_empty()) else { continue };
            let key = style.to_lowercase();
            if !styles.contains_key(&key) {
                if let Some(style) = built_in(&style) {
                    styles.insert(key.clone(), Arc::new(style));
                }
            }
            let dress = Dress {
                style: styles.get(&key).cloned(),
                first_column: says("showFirstColumn"),
                last_column: says("showLastColumn"),
                row_stripes: says("showRowStripes"),
                column_stripes: says("showColumnStripes"),
            };
            out.insert(name, dress);
        }
    }
    out
}

/// A row of a table, or nothing beyond its edges.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Row {
    Out,
    Head,
    /// The place in the stripes, from 0.
    Body(u32),
    Total,
}

/// A row, with the ones that are seen above and below it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct RowAt {
    above: Row,
    row: Row,
    below: Row,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct ColAt {
    first: bool,
    last: bool,
    before_last: bool,
    /// The place in the stripes, from 0.
    stripe: u32,
}

impl Dress {
    fn stripes(&self, on: bool, (first, second): (usize, usize)) -> (u32, u32) {
        let size = |at: usize| self.style.as_ref().and_then(|s| s.0[at].as_ref()).map_or(1, |p| p.size);
        if on { (size(first), size(second)) } else { (1, 0) }
    }

    /// The parts of the style that a cell has, from below, and which of its sides are edges of each.
    fn parts(&self, at: RowAt, col: ColAt, mut visit: impl FnMut(usize, &Look, [bool; 4])) {
        let Some(style) = &self.style else { return };
        let (above, below) = (at.above == Row::Out, at.below == Row::Out);
        let is_body = |row: Row| matches!(row, Row::Body(_));
        let mut add = |part: usize, edges: [bool; 4]| {
            if let Some(Part { look, .. }) = &style.0[part] {
                visit(part, look, edges);
            }
        };
        add(WHOLE, [col.first, col.last, above, below]);
        if let Row::Body(place) = at.row {
            if self.column_stripes {
                let (one, two) = self.stripes(true, (COL_1, COL_2));
                let (part, place, size) = if col.stripe < one { (COL_1, col.stripe, one) } else { (COL_2, col.stripe - one, two) };
                add(part, [place == 0, place + 1 == size || col.last, !is_body(at.above), !is_body(at.below)]);
            }
            if self.row_stripes {
                let (one, two) = self.stripes(true, (ROW_1, ROW_2));
                let (part, place, size) = if place < one { (ROW_1, place, one) } else { (ROW_2, place - one, two) };
                add(part, [col.first, col.last, place == 0, place + 1 == size || !is_body(at.below)]);
            }
        }
        if self.last_column && col.last {
            add(LAST_COL, [true, true, above, below]);
        }
        if self.first_column && col.first {
            add(FIRST_COL, [true, true, above, below]);
        }
        let (all, first, last) = match at.row {
            Row::Head => (HEAD, HEAD_FIRST, HEAD_LAST),
            Row::Total => (TOTAL, TOTAL_FIRST, TOTAL_LAST),
            _ => return,
        };
        add(all, [col.first, col.last, true, true]);
        if self.first_column && col.first {
            add(first, [true; 4]);
        }
        if self.last_column && col.last {
            add(last, [true; 4]);
        }
    }

    /// The line of one side of a cell, and the part that puts it.
    fn line(&self, at: RowAt, col: ColAt, side: usize) -> Option<(usize, BorderStyle, Color)> {
        let mut out = None;
        self.parts(at, col, |part, look, edges| {
            let inside = if side == LEFT || side == RIGHT { 4 } else { 5 };
            if let Some((style, color)) = &look.lines[if edges[side] { side } else { inside }] {
                out = Some((part, *style, color.clone()));
            }
        });
        out
    }

    fn worn(&self, at: RowAt, col: ColAt, theme: &Theme) -> Worn {
        let mut all = Look::default();
        self.parts(at, col, |_, look, _| {
            all.bold = look.bold.or(all.bold);
            all.italic = look.italic.or(all.italic);
            all.strike = look.strike.or(all.strike);
            all.underline = look.underline.or(all.underline);
            all.color = look.color.clone().or(all.color.take());
            all.fill = look.fill.clone().or(all.fill.take());
        });
        // A line between two cells is of the part that is over the other, whichever cell it is in.
        let below = RowAt { above: at.row, row: at.below, below: Row::Out };
        let (one, two) = self.stripes(self.column_stripes, (COL_1, COL_2));
        let right = ColAt { first: false, last: col.before_last, before_last: false, stripe: (col.stripe + 1) % (one + two) };
        let lines = [LEFT, RIGHT, TOP, BOTTOM].map(|side| {
            // It is drawn once, by the cell that is before it: the lines that the next one has of its own go over it.
            if (side == LEFT && !col.first) || (side == TOP && at.above != Row::Out) {
                return None;
            }
            let own = self.line(at, col, side);
            let other = match side {
                RIGHT if !col.last => self.line(at, right, LEFT),
                BOTTOM if at.below != Row::Out => self.line(below, col, TOP),
                _ => None,
            };
            let line = match (own, other) {
                (Some(own), Some(other)) => Some(if other.0 > own.0 { other } else { own }),
                (own, other) => own.or(other),
            };
            line.map(|(_, style, color)| BorderSpec { style, color: resolve_color(&color, theme).unwrap_or_else(|| "#000000".into()) })
        });
        let color = |c: &Option<Color>| c.as_ref().and_then(|c| resolve_color(c, theme));
        Worn { bold: all.bold, italic: all.italic, strike: all.strike, underline: all.underline, color: color(&all.color), fill: color(&all.fill), lines }
    }
}

/// What a cell of a table gets from its style.
#[derive(Debug, Clone, PartialEq)]
struct Worn {
    bold: Option<bool>,
    italic: Option<bool>,
    strike: Option<bool>,
    underline: Option<bool>,
    color: Option<String>,
    fill: Option<String>,
    lines: [Option<BorderSpec>; 4],
}

impl Worn {
    /// Puts it under what the cell has of its own.
    fn under(&self, cell: &mut CellStyle, usual: Option<&str>) {
        let yes = |v: Option<bool>| v.filter(|v| *v);
        cell.bold = cell.bold.or(yes(self.bold));
        cell.italic = cell.italic.or(yes(self.italic));
        cell.strike = cell.strike.or(yes(self.strike));
        if cell.underline.is_none() {
            cell.underline = yes(self.underline).map(Underline::Single);
        }
        if cell.fill.is_none() {
            // The usual color of a letter over the paper is that of the theme of the app. A cell with a
            // fill of its own keeps the letter that is read over it.
            if cell.color.is_none() && (self.fill.is_some() || self.color.as_deref() != usual) {
                cell.color.clone_from(&self.color);
            }
            cell.fill.clone_from(&self.fill);
        }
        let sides = [&mut cell.border_left, &mut cell.border_right, &mut cell.border_top, &mut cell.border_bottom];
        for (side, line) in sides.into_iter().zip(&self.lines) {
            if side.is_none() {
                side.clone_from(line);
            }
        }
    }
}

/// What was worked out for the tables since the last change.
#[derive(Debug, Default)]
pub(super) struct Worked {
    /// The rows and the columns of each sheet that are not seen, in order.
    hidden: HashMap<SheetId, Arc<[Vec<u32>; 2]>>,
    places: HashMap<(usize, RowAt, ColAt), usize>,
    worn: Vec<Worn>,
    styles: HashMap<(i32, Option<&'static str>, usize), StyleId>,
}

/// What the style of a table gives to the cells of a block.
pub(super) struct Dressed {
    range: CellRange,
    rows: Vec<Option<RowAt>>,
    cols: Vec<Option<ColAt>>,
    table: usize,
    r0: u32,
    c0: u32,
}

fn hidden_before(hidden: &[u32], from: u32, to: u32) -> u32 {
    (hidden.partition_point(|h| *h < to) - hidden.partition_point(|h| *h < from)) as u32
}

impl WorkbookBackend {
    pub(super) fn has_dressed_table(&self, sheet: SheetId) -> bool {
        self.meta.tables.iter().any(|t| t.sheet == sheet && t.dress.style.is_some())
    }

    fn hidden_in(&self, sheet: SheetId) -> Arc<[Vec<u32>; 2]> {
        if let Some(found) = self.worked.borrow().hidden.get(&sheet) {
            return found.clone();
        }
        let mut out = [Vec::new(), Vec::new()];
        if let Ok(ws) = self.worksheet(sheet) {
            out[0].extend(ws.rows.iter().filter(|r| r.hidden).map(|r| (r.r - 1) as u32));
            for col in ws.cols.iter().filter(|c| c.hidden) {
                out[1].extend((col.min.max(1) - 1) as u32..(col.max as u32).min(MAX_COLS));
            }
        }
        out.iter_mut().for_each(|list| list.sort_unstable());
        let out = Arc::new(out);
        self.worked.borrow_mut().hidden.insert(sheet, out.clone());
        out
    }

    /// The tables with a style that have cells in a block.
    pub(super) fn dressed(&self, sheet: SheetId, block: CellRange) -> Vec<Dressed> {
        let mut out = Vec::new();
        for (index, table) in self.meta.tables.iter().enumerate() {
            let t = table.range;
            if table.sheet != sheet || table.dress.style.is_none() || t.r0 > block.r1 || t.r1 < block.r0 || t.c0 > block.c1 || t.c1 < block.c0 {
                continue;
            }
            let hidden = self.hidden_in(sheet);
            let rows = (block.r0..=block.r1).map(|row| row_at(table, row, &hidden[0])).collect();
            let cols = (block.c0..=block.c1).map(|col| col_at(table, col, &hidden[1])).collect();
            out.push(Dressed { range: t, rows, cols, table: index, r0: block.r0, c0: block.c0 });
        }
        out
    }

    /// The number of what a table gives to a cell (0-based), for `dressed_style`.
    pub(super) fn worn_in(&self, dressed: &[Dressed], row: u32, col: u32) -> Option<usize> {
        let at = dressed.iter().find(|d| d.range.contains(row, col))?;
        let (row, col) = (at.rows[(row - at.r0) as usize]?, at.cols[(col - at.c0) as usize]?);
        let mut worked = self.worked.borrow_mut();
        if let Some(found) = worked.places.get(&(at.table, row, col)) {
            return Some(*found);
        }
        let worn = self.meta.tables[at.table].dress.worn(row, col, &self.model().workbook.theme);
        let number = worked.worn.iter().position(|w| *w == worn).unwrap_or_else(|| {
            worked.worn.push(worn);
            worked.worn.len() - 1
        });
        worked.places.insert((at.table, row, col), number);
        Some(number)
    }

    /// The same for one cell.
    pub(super) fn worn_at(&self, sheet: SheetId, row: u32, col: u32) -> Option<usize> {
        self.worn_in(&self.dressed(sheet, CellRange { r0: row, c0: col, r1: row, c1: col }), row, col)
    }

    /// The style of a cell, given by `own`, over the one of its table. `xf` is the number that says `own`
    /// when nothing else does.
    pub(super) fn dressed_style(&self, worn: usize, xf: Option<(i32, Option<&'static str>)>, own: impl FnOnce() -> CellStyle) -> StyleId {
        let key = xf.map(|(xf, color)| (xf, color, worn));
        if let Some(id) = key.and_then(|key| self.worked.borrow().styles.get(&key).copied()) {
            return id;
        }
        let usual = resolve_color(&self.base_style.font.color, &self.model().workbook.theme).unwrap_or_else(|| "#000000".into());
        let mut style = own();
        let mut worked = self.worked.borrow_mut();
        worked.worn[worn].under(&mut style, Some(&usual));
        let id = self.styles.borrow_mut().intern(style);
        if let Some(key) = key {
            worked.styles.insert(key, id);
        }
        id
    }
}

fn row_at(table: &Table, row: u32, hidden: &[u32]) -> Option<RowAt> {
    let t = table.range;
    if row < t.r0 || row > t.r1 {
        return None;
    }
    let (first, last) = table.data();
    let (one, two) = table.dress.stripes(table.dress.row_stripes, (ROW_1, ROW_2));
    let seen = |row: u32| Row::Body((row - first - hidden_before(hidden, first, row)) % (one + two));
    let is_total = |row: u32| table.totals && row == t.r1;
    let start = if table.header { Row::Head } else { Row::Out };
    let end = if table.totals { Row::Total } else { Row::Out };
    let any = hidden_before(hidden, first, last + 1) < last + 1 - first;
    let last_seen = || seen(last + 1).back(one + two);
    Some(if table.header && row == t.r0 {
        RowAt { above: Row::Out, row: Row::Head, below: if any { Row::Body(0) } else { end } }
    } else if is_total(row) {
        RowAt { above: if any { last_seen() } else { start }, row: Row::Total, below: Row::Out }
    } else {
        let at = seen(row);
        let is_first = hidden_before(hidden, first, row) == row - first;
        let is_last = hidden_before(hidden, row + 1, last + 1) == last - row;
        RowAt { above: if is_first { start } else { at.back(one + two) }, row: at, below: if is_last { end } else { at.next(one + two) } }
    })
}

impl Row {
    fn back(self, cycle: u32) -> Row {
        if let Row::Body(n) = self { Row::Body((n + cycle - 1) % cycle) } else { self }
    }

    fn next(self, cycle: u32) -> Row {
        if let Row::Body(n) = self { Row::Body((n + 1) % cycle) } else { self }
    }
}

fn col_at(table: &Table, col: u32, hidden: &[u32]) -> Option<ColAt> {
    let t = table.range;
    if col < t.c0 || col > t.c1 {
        return None;
    }
    let (one, two) = table.dress.stripes(table.dress.column_stripes, (COL_1, COL_2));
    let stripe = (col - t.c0 - hidden_before(hidden, t.c0, col)) % (one + two);
    Some(ColAt { first: col == t.c0, last: col == t.c1, before_last: col + 1 == t.c1, stripe })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ones_of_excel_are_all_read() {
        for line in BUILT_IN.lines() {
            let (name, parts) = line.split_once('|').unwrap();
            let style = built_in(name).unwrap();
            assert_eq!(style.0.iter().flatten().count(), parts.split('|').count(), "{name}");
        }
        assert_eq!(BUILT_IN.lines().count(), 60);
        assert_eq!(short_color("0-0.15"), Some(Color::Theme(0, -0.15)));
        assert!(built_in("TableStyleMedium29").is_none());
    }

    #[test]
    fn the_ones_of_a_workbook() {
        let text = r#"<styleSheet><dxfs count="2"><dxf><font><b val="0"/><i/><color rgb="FF112233"/></font><fill><patternFill><bgColor theme="5" tint="0.5"/></patternFill></fill></dxf><dxf><border><top style="dashDot"><color auto="1"/></top><horizontal style="thin"><color rgb="FF445566"/></horizontal></border></dxf></dxfs><tableStyles count="1"><tableStyle name="Mío" pivot="0" count="2"><tableStyleElement type="wholeTable" dxfId="1"/><tableStyleElement type="firstRowStripe" size="2" dxfId="0"/></tableStyle></tableStyles></styleSheet>"#;
        let style = own_styles(text).remove("mío").unwrap();
        let dress = Dress { style: Some(style), row_stripes: true, ..Dress::default() };
        let theme = Theme::default();
        let col = ColAt { first: true, last: false, before_last: false, stripe: 0 };
        let worn = |place: u32| dress.worn(RowAt { above: Row::Body((place + 2) % 3), row: Row::Body(place), below: Row::Body((place + 1) % 3) }, col, &theme);
        assert_eq!([0, 1, 2].map(|n| worn(n).fill.is_some()), [true, true, false]);
        assert_eq!((worn(0).bold, worn(0).italic, worn(0).color.as_deref()), (Some(false), Some(true), Some("#112233")));
        assert_eq!(worn(0).lines[BOTTOM].as_ref().map(|l| l.color.as_str()), Some("#445566"));
        // The edge of the table has the line of its edge.
        let top = dress.worn(RowAt { above: Row::Out, row: Row::Body(0), below: Row::Body(1) }, col, &theme);
        assert_eq!(top.lines[TOP].as_ref().map(|l| l.style), Some(BorderStyle::Dashed));
    }
}
