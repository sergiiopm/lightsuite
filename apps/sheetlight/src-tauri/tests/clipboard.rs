//! H4 of the review: what comes from Excel keeps its values, and what goes to it too.
//! `clipboard/excel.html` and `.xml` are what Excel 16 writes for the same cells.

mod common;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

const HTML: &str = include_str!("clipboard/excel.html");
const XML: &str = include_str!("clipboard/excel.xml");

fn pasted(html: &str, spreadsheet: Option<&str>) -> (Actor, DocumentId, SheetId) {
    let actor = Actor::start();
    let info = actor.new_document();
    let sheet = info.sheets[0].id;
    // The row under the table is not of the table.
    actor.set(info.doc, sheet, 6, 0, "debajo");
    let source = PasteSource::Html { html: html.into(), spreadsheet: spreadsheet.map(Into::into) };
    let target = CellRange { r0: 0, c0: 0, r1: 0, c1: 0 };
    actor.apply(info.doc, vec![EngineOp::Paste { sheet, target, source, mode: PasteMode::All }]).unwrap();
    (actor, info.doc, sheet)
}

fn number(value: f64) -> CellValue {
    CellValue::Number { value }
}

fn text(value: &str) -> CellValue {
    CellValue::Text { value: value.into() }
}

/// The cells of the example. The numbers as they are, or as they are shown.
fn check(document: &(Actor, DocumentId, SheetId), exact: bool) {
    let (actor, doc, sheet) = document;
    let cell = |row, col| actor.cell(*doc, *sheet, row, col);
    let or = |value: f64, shown: f64| number(if exact { value } else { shown });
    let expected = [
        (0, 0, text("08001"), "@"),
        (0, 1, text("1234567890123456789"), "@"),
        (0, 2, text("00123"), "general"),
        (1, 0, or(0.12345, 0.12), "0%"),
        (1, 1, or(1234.567, 1234.57), "#,##0.00"),
        (1, 2, or(1.0 / 3.0, 0.33), "0.00\\ \"€\""),
        (2, 0, or(45731.5, 45731.0), "dd/mm/yyyy"),
        (2, 1, CellValue::Bool { value: true }, "general"),
        (2, 2, CellValue::Error { value: "#N/A".into() }, "general"),
        (3, 0, text("a & <b>\nsegunda"), "general"),
        (3, 1, text("=1+1"), "general"),
        (3, 2, text("TRUE"), "general"),
        (4, 0, text("título"), "general"),
        (4, 2, number(1e-20), "general"),
        (5, 0, text("un texto que no cabe en su columna"), "general"),
        (5, 1, CellValue::Empty, "general"),
        (5, 2, number(-5.0), "0.00;\\(0.00\\)"),
        (6, 0, text("debajo"), "general"),
    ];
    for (row, col, value, format) in expected {
        let found = cell(row, col);
        assert_eq!(found.value, value, "row {row}, column {col}");
        if row < 6 && !(row, col).eq(&(4, 2)) {
            assert!(found.format.num_fmt.eq_ignore_ascii_case(format), "row {row}, column {col}: {}", found.format.num_fmt);
        }
    }
    assert!(cell(4, 0).merge.is_some());
    assert!(cell(5, 0).merge.is_none());
}

#[test]
fn from_excel_with_its_values() {
    check(&pasted(HTML, Some(XML)), true);
}

#[test]
fn from_excel_with_only_what_it_shows() {
    check(&pasted(HTML, None), false);
}

/// As a browser gives it when it cleans it: no formats, and nothing of what is hidden.
fn clean() -> String {
    let mut out = HTML[HTML.find("<table").unwrap()..HTML.find("</table>").unwrap()].to_string();
    while let Some(at) = out.find("<span") {
        out.replace_range(at..at + out[at..].find("</span>").unwrap() + 7, "");
    }
    out.truncate(out.find("<![if").unwrap());
    out + "</table>"
}

#[test]
fn from_excel_through_a_browser_that_cleans_it() {
    check(&pasted(&clean(), Some(XML)), true);
    // Of other cells: a text that is not the same, also when it looks like a number.
    let code = |spreadsheet: &str| {
        let (actor, doc, sheet) = pasted(&clean(), Some(spreadsheet));
        actor.cell(doc, sheet, 0, 0).value
    };
    assert_eq!(code(XML), text("08001"));
    for (from, to) in [("08001", "08002"), ("título", "otro"), ("1234567890123456789", "9934567890123456789")] {
        assert_eq!(code(&XML.replace(from, to)), number(8001.0), "{from}");
    }
    // A table of a page, next to cells that are not its own.
    let page = "<table><tr><td>Pera</td><td>1,5</td></tr><tr><td>Uva</td><td>2</td></tr></table>";
    let (actor, doc, sheet) = pasted(page, Some(XML));
    assert_eq!((actor.cell(doc, sheet, 0, 0).value, actor.cell(doc, sheet, 1, 1).value), (text("Pera"), number(2.0)));
}

#[test]
fn the_values_of_other_cells_are_not_used() {
    let other = XML.replace("08001", "08002");
    check(&pasted(HTML, Some(&other)), false);
}

/// The file that this leaves was opened in Excel, which gives the same cells.
#[test]
fn to_excel() {
    let (actor, doc, sheet) = pasted(HTML, Some(XML));
    let range = CellRange { r0: 0, c0: 0, r1: 5, c1: 2 };
    let copied = actor.call(move |s| s.copy(doc, sheet, range)).unwrap();
    std::fs::write(scratch_dir("clipboard").join("to-excel.htm"), &copied.html).unwrap();
    check(&pasted(&copied.html, None), true);
}
