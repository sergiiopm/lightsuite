//! Dates that a file keeps as text, in cells with `t="d"`. Excel reads them as any other date.

mod common;

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use common::book::book_with_styles;
use sheetlight_lib::engine::types::*;

const STYLES: &str = "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"1\"><fill><patternFill patternType=\"none\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs><cellXfs count=\"2\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/><xf numFmtId=\"14\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>";

const DATE: &str = "<c r=\"A1\" s=\"1\" t=\"d\"><v>2027-01-01T00:00:00.000Z</v></c>";

fn book(name: &str, rows: &[&str]) -> PathBuf {
    let rows: String = rows.iter().enumerate().map(|(i, cells)| format!("<row r=\"{}\">{cells}</row>", i + 1)).collect();
    book_with_styles(name, &format!("<sheetData>{rows}</sheetData>"), Some(STYLES))
}

fn parts(path: &Path) -> Vec<(String, String)> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    (0..zip.len())
        .map(|i| {
            let mut file = zip.by_index(i).unwrap();
            let mut text = String::new();
            file.read_to_string(&mut text).unwrap();
            (file.name().to_string(), text)
        })
        .collect()
}

fn sheet(path: &Path) -> String {
    parts(path).into_iter().find(|(name, _)| name == "xl/worksheets/sheet1.xml").unwrap().1
}

/// The same workbook, counting from 1904.
fn from_1904(path: &Path) {
    let parts = parts(path);
    let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    for (name, text) in parts {
        zip.start_file(name, zip::write::FileOptions::default()).unwrap();
        zip.write_all(text.replace("<sheets>", "<workbookPr date1904=\"1\"/><sheets>").as_bytes()).unwrap();
    }
    zip.finish().unwrap();
}

fn warned(info: &DocumentInfo) -> Vec<String> {
    info.warnings.iter().filter(|w| w.feature == FidelityFeature::Formulas).flat_map(|w| w.cells.clone()).collect()
}

fn number(value: f64) -> CellValue {
    CellValue::Number { value }
}

fn values(actor: &Actor, info: &DocumentInfo, row: u32, cols: u32) -> Vec<CellValue> {
    (0..cols).map(|col| actor.cell(info.doc, info.sheets[0].id, row, col).value).collect()
}

const FORMULAS: &str = "<c r=\"B1\"><f>MONTH(A1)</f><v>1</v></c><c r=\"C1\"><f>IF(B1=1,1,0)</f><v>1</v></c><c r=\"D1\"><f>IFERROR(YEAR(A1),0)</f><v>2027</v></c>";

#[test]
fn a_date_written_as_text_gives_what_excel_gives_and_is_kept() {
    for years_1904 in [false, true] {
        let name = format!("iso-{years_1904}");
        let path = book(&name, &[&format!("{DATE}{FORMULAS}")]);
        if years_1904 {
            from_1904(&path);
        }
        let actor = Actor::start();
        let info = actor.open(&path).unwrap();
        let expected = vec![number(46388.0), number(1.0), number(1.0), number(2027.0)];
        assert_eq!(values(&actor, &info, 0, 4), expected, "{name}");
        assert_eq!(warned(&info), Vec::<String>::new(), "{name}");

        // Another cell is typed: the one of the date stays as it was in the file.
        actor.set(info.doc, info.sheets[0].id, 3, 0, "4");
        let out = scratch_dir(&format!("{name}-saved")).join("libro.xlsx");
        actor.save_as(info.doc, &out, SaveFormat::Xlsx);
        assert!(sheet(&out).contains(DATE), "{}", sheet(&out));
        let again = actor.open(&out).unwrap();
        assert_eq!(values(&actor, &again, 0, 4), expected, "{name}");
        assert_eq!(values(&actor, &again, 3, 1), [number(4.0)], "{name}");
        assert_eq!(warned(&again), Vec::<String>::new(), "{name}");

        // Another date is typed, that comes as its number: it is saved so, as Excel does.
        actor.set(again.doc, again.sheets[0].id, 0, 0, "46812");
        let typed = scratch_dir(&format!("{name}-typed")).join("libro.xlsx");
        actor.save_as(again.doc, &typed, SaveFormat::Xlsx);
        let serial = if years_1904 { 46812 - 1462 } else { 46812 };
        assert!(sheet(&typed).contains(&format!("<c r=\"A1\" s=\"1\"><v>{serial}</v></c>")), "{}", sheet(&typed));
        let last = actor.open(&typed).unwrap();
        assert_eq!(values(&actor, &last, 0, 4), [number(46812.0), number(2.0), number(0.0), number(2028.0)], "{name}");
    }
}

#[test]
fn a_date_that_is_the_result_of_a_formula() {
    let path = book("iso-result", &["<c r=\"A1\"><v>1</v></c><c r=\"B1\" s=\"1\" t=\"d\"><f>DATE(2027,A1,1)</f><v>2027-01-01</v></c>"]);
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    assert_eq!(values(&actor, &info, 0, 2), [number(1.0), number(46388.0)]);
    assert_eq!(warned(&info), Vec::<String>::new());
    actor.set(info.doc, info.sheets[0].id, 0, 0, "2");
    let out = scratch_dir("iso-result-saved").join("libro.xlsx");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    assert!(sheet(&out).contains("<c r=\"B1\" s=\"1\"><f>DATE(2027,A1,1)</f><v>46419</v></c>"), "{}", sheet(&out));
    assert_eq!(warned(&actor.open(&out).unwrap()), Vec::<String>::new());
}

#[test]
fn real_differences_are_still_said() {
    // The file says February, and another day for the date that a formula gives.
    let wrong = format!("{DATE}<c r=\"B1\"><f>MONTH(A1)</f><v>2</v></c><c r=\"C1\" s=\"1\" t=\"d\"><f>A1+1</f><v>2027-01-05</v></c><c r=\"D1\" s=\"1\" t=\"d\"><f>A1+1</f><v>2027-01-02</v></c>");
    let info = Actor::start().open(&book("iso-wrong", &[&wrong])).unwrap();
    assert_eq!(warned(&info), ["A!B1", "A!C1"]);

    // A day that does not exist is an error that is seen, and so is what reads it.
    let actor = Actor::start();
    let info = actor.open(&book("iso-bad", &["<c r=\"A1\" s=\"1\" t=\"d\"><v>2027-02-30</v></c><c r=\"B1\"><f>MONTH(A1)</f><v>2</v></c>"])).unwrap();
    assert!(values(&actor, &info, 0, 2).iter().all(|v| matches!(v, CellValue::Error { .. })));
    assert_eq!(warned(&info), ["A!B1"]);
}
