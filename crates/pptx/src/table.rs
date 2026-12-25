//! Tables of the script: each row is a line, with tabs between its cells.

use crate::deck::{child, path};
use crate::para::Para;
use crate::template;
use crate::xml::{Doc, Id};

/// Points of a table before it is measured, and what its first row loses.
pub const SIZE: u32 = 24;
const HEAD: f64 = 0.75;
/// Pixels of a row with plenty of room.
const TALL: i64 = 76;
const GAP: i64 = 28;

#[derive(Debug, Clone)]
pub struct Cell {
    ppr: String,
    /// `tcPr`, with the look that somebody gave the cell.
    props: String,
}

/// A row as it was: what the script does not show of it.
#[derive(Debug, Clone)]
pub struct Row {
    pub raw: String,
    pub cells: Vec<Cell>,
}

/// The table of a frame, when it is one that lines can say: no merged cells.
pub fn plain(doc: &Doc, frame: Id) -> Option<Id> {
    let tbl = path(doc, frame, &["graphic", "graphicData", "tbl"])?;
    let merged = |c: Id| doc.attrs(c).iter().any(|a| matches!(a.name, "gridSpan" | "rowSpan" | "hMerge" | "vMerge") && !matches!(&*doc.attr_value(a), "0" | "1" | "false"))
        || ["hMerge", "vMerge"].iter().any(|n| doc.plain(c, n).is_some_and(|v| v == "1"));
    let odd = doc.elements(tbl).filter(|&r| doc.local(r) == "tr").flat_map(|r| doc.elements(r)).any(|c| doc.local(c) == "tc" && merged(c));
    (!odd).then_some(tbl)
}

pub fn rows(doc: &Doc, tbl: Id) -> Vec<Id> {
    doc.elements(tbl).filter(|&r| doc.local(r) == "tr").collect()
}

/// A row as one paragraph, and what goes with it.
pub fn read(doc: &Doc, tr: Id, a: &str) -> (Para, Row) {
    let mut cells = Vec::new();
    let mut paras = Vec::new();
    for tc in doc.elements(tr).filter(|&c| doc.local(c) == "tc") {
        let body = child(doc, tc, "txBody");
        let all: Vec<Para> = body.map(|b| doc.elements(b).filter(|&p| doc.local(p) == "p").map(|p| Para::read(doc, p, a)).collect()).unwrap_or_default();
        let props = child(doc, tc, "tcPr").map(|p| doc.src[doc.span(p)].to_string()).unwrap_or_default();
        cells.push(Cell { ppr: all.first().map(|p| p.look().to_string()).unwrap_or_default(), props });
        paras.push(Para::join(all, '\u{b}', a));
    }
    let mut para = Para::join(paras, '\t', a);
    para.set_size(None);
    (para, Row { raw: doc.src[doc.span(tr)].to_string(), cells })
}

fn is_amount(text: &str) -> bool {
    let digits = text.chars().filter(char::is_ascii_digit).count();
    let letters = text.chars().filter(|c| c.is_alphabetic()).count();
    digits > 0 && letters <= 4 && digits * 2 >= letters
}

fn is_total(text: &str) -> bool {
    let first = text.split(['\t', ' ', ':']).next().unwrap_or_default().to_lowercase();
    matches!(first.as_str(), "total" | "totales" | "totals" | "suma" | "sum")
}

/// Pixels of each column: what its longest text needs, and a part of what is left.
fn widths(cells: &[Vec<String>], cols: usize, total: i64) -> Vec<i64> {
    let need: Vec<f64> = (0..cols)
        .map(|c| {
            let longest = cells.iter().filter_map(|r| r.get(c)).map(|t| t.chars().count()).max().unwrap_or(0) as f64;
            // Letters at full size, up to a line that is comfortable to read.
            (longest.clamp(3.0, 34.0) * f64::from(SIZE) * 0.72).max(72.0) + GAP as f64
        })
        .collect();
    let sum: f64 = need.iter().sum();
    let mut out: Vec<i64> = need.iter().map(|n| (n / sum * total as f64).round() as i64).collect();
    let rest = total - out.iter().sum::<i64>();
    if let Some(w) = out.first_mut() {
        *w += rest;
    }
    out
}

fn column_widths(doc: &Doc, tbl: Id) -> Vec<i64> {
    let grid = child(doc, tbl, "tblGrid");
    grid.map(|g| doc.elements(g).filter_map(|c| doc.plain(c, "w")?.parse::<i64>().ok()).map(|w| (w as f64 / 9525.0).round() as i64).collect()).unwrap_or_default()
}

/// `a:tbl` and its height in pixels. `old` is the table that was in its place.
pub fn write(lines: &[(&Para, Option<&Row>)], old: Option<(&Doc, Id)>, wide: i64, room: i64, a: &str, props: &str) -> (String, i64) {
    let cells: Vec<Vec<Para>> = lines.iter().map(|(p, _)| p.split('\t')).collect();
    let texts: Vec<Vec<String>> = cells.iter().map(|r| r.iter().map(Para::text).collect()).collect();
    let cols = cells.iter().map(Vec::len).max().unwrap_or(1).max(1);
    let right: Vec<bool> = (0..cols)
        .map(|c| {
            let mut body = texts.iter().skip(1).filter_map(|r| r.get(c)).filter(|t| !t.trim().is_empty()).peekable();
            c > 0 && body.peek().is_some() && body.all(|t| is_amount(t))
        })
        .collect();
    let mut wants = widths(&texts, cols, wide);
    let mut grid = String::new();
    if let Some((doc, tbl)) = old {
        // Columns that somebody dragged stay. Ours follow the text.
        let (_, was): (Vec<_>, Vec<Vec<String>>) =
            rows(doc, tbl).into_iter().map(|r| read(doc, r, a)).map(|(p, _)| ((), p.split('\t').iter().map(Para::text).collect())).unzip();
        let have = column_widths(doc, tbl);
        if have.len() == cols && have != widths(&was, cols, wide) {
            wants = have;
            grid = child(doc, tbl, "tblGrid").map(|g| doc.src[doc.span(g)].to_string()).unwrap_or_default();
        }
    }
    if grid.is_empty() {
        let list: String = wants.iter().map(|w| format!("<{a}gridCol w=\"{}\"/>", w * 9525)).collect();
        grid = format!("<{a}tblGrid>{list}</{a}tblGrid>");
    }
    let total = lines.len() > 2 && lines.last().is_some_and(|(p, _)| is_total(&p.text()));
    let tall = (room / lines.len().max(1) as i64).min(TALL);
    let last = if total { "1" } else { "0" };
    let mut out = match old.and_then(|(doc, tbl)| Some((doc, child(doc, tbl, "tblPr")?))) {
        Some((doc, pr)) => {
            let mut patch = crate::xml::Patch::new(doc);
            if doc.plain(pr, "lastRow").map_or("0".into(), |v| v.into_owned()) != last {
                patch.set_attr(pr, "lastRow", last);
            }
            // Only this element of the patched part is wanted.
            let span = doc.span(pr);
            let edits = patch.take_within(span.clone());
            let mut text = doc.src[span.clone()].to_string();
            for (r, with) in edits.into_iter().rev() {
                text.replace_range(r.start - span.start..r.end - span.start, &with);
            }
            text
        }
        None => format!("<{a}tblPr firstRow=\"1\" lastRow=\"{last}\"><{a}tableStyleId>{}</{a}tableStyleId></{a}tblPr>", template::TABLE_STYLE),
    };
    out.push_str(&grid);
    for (i, (row, (_, was))) in cells.into_iter().zip(lines).enumerate() {
        let was = was.filter(|w| w.cells.len() == cols);
        let size = if i == 0 { (f64::from(SIZE) * HEAD).round() as u32 } else { SIZE };
        out.push_str(&format!("<{a}tr h=\"{}\">", tall * 9525));
        let mut row = row.into_iter();
        for c in 0..cols {
            let mut para = row.next().unwrap_or_else(|| Para::after(None, a, props));
            let kept = was.map(|w| &w.cells[c]);
            let ours = |p: &str| p.is_empty() || p == format!("<{a}pPr algn=\"r\"/>") || p == format!("<{a}pPr/>");
            let look = match kept {
                Some(k) if !ours(&k.ppr) => k.ppr.clone(),
                _ if right[c] => format!("<{a}pPr algn=\"r\"/>"),
                // A list or a level of the line stays with its first cell.
                _ if c == 0 && !ours(para.look()) => para.look().to_string(),
                _ => String::new(),
            };
            para.set_look(look);
            para.big = None;
            para.set_size(Some(size * 100));
            let tcpr = kept.map(|k| k.props.clone()).filter(|p| !p.is_empty()).unwrap_or_else(|| {
                let (l, r) = (if c == 0 { 0 } else { GAP / 2 }, if c + 1 == cols { 0 } else { GAP / 2 });
                format!("<{a}tcPr marL=\"{}\" marR=\"{}\" marT=\"57150\" marB=\"57150\" anchor=\"ctr\"/>", l * 9525, r * 9525)
            });
            out.push_str(&format!("<{a}tc><{a}txBody><{a}bodyPr/><{a}lstStyle/>{}</{a}txBody>{tcpr}</{a}tc>", para.write()));
        }
        out.push_str(&format!("</{a}tr>"));
    }
    (format!("<{a}tbl>{out}</{a}tbl>"), tall * lines.len() as i64)
}

/// Makes every letter of a table smaller, in whole points.
pub fn shrink(doc: &Doc, patch: &mut crate::xml::Patch, frame: Id, scale: f64) {
    for r in doc.descendants(frame).filter(|&n| doc.is_element(n) && matches!(doc.local(n), "rPr" | "endParaRPr")) {
        if let Some(size) = doc.plain(r, "sz").and_then(|v| v.parse::<f64>().ok()) {
            patch.set_attr(r, "sz", &(((size * scale / 100.0).round().max(8.0) as u32) * 100).to_string());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn columns_share_the_width() {
        let row = |t: &str| t.split('\t').map(String::from).collect::<Vec<_>>();
        let cells = [row("Zona\tHoy\tCon la reforma"), row("Puestos de pescado\t12\t9")];
        let w = widths(&cells, 3, 1152);
        assert_eq!(w.iter().sum::<i64>(), 1152);
        assert!(w[0] > w[2] && w[2] > w[1] && w[1] > 90, "{w:?}");
    }

    #[test]
    fn amounts_and_totals() {
        for yes in ["42", "38 %", "1.200 €", "-3,5", "12 kg", "2026"] {
            assert!(is_amount(yes), "{yes}");
        }
        for no in ["", "Pescado", "3 puestos nuevos", "de 9 a 14 horas"] {
            assert!(!is_amount(no), "{no}");
        }
        assert!(is_total("Total\t3") && !is_total("Totana\t3"));
    }
}
