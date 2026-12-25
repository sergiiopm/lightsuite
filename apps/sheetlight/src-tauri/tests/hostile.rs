//! Files and formulas made to bring the app down.

mod common;

use std::io::Write;
use std::path::PathBuf;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

/// A workbook with this inside `<worksheet>`.
fn book(name: &str, inside: &str) -> PathBuf {
    let path = scratch_dir(name).join("libro.xlsx");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    let main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    let office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let rels = "http://schemas.openxmlformats.org/package/2006/relationships";
    let types = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    for (part, text) in [
        ("[Content_Types].xml", format!("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"{types}.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"{types}.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"{types}.styles+xml\"/></Types>")),
        ("_rels/.rels", format!("<Relationships xmlns=\"{rels}\"><Relationship Id=\"rId1\" Type=\"{office}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
        ("xl/workbook.xml", format!("<workbook xmlns=\"{main}\" xmlns:r=\"{office}\"><sheets><sheet name=\"A\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>")),
        ("xl/_rels/workbook.xml.rels", format!("<Relationships xmlns=\"{rels}\"><Relationship Id=\"rId1\" Type=\"{office}/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"{office}/styles\" Target=\"styles.xml\"/></Relationships>")),
        ("xl/styles.xml", format!("<styleSheet xmlns=\"{main}\"><fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"1\"><fill><patternFill patternType=\"none\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs><cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>")),
        ("xl/worksheets/sheet1.xml", format!("<worksheet xmlns=\"{main}\">{inside}</worksheet>")),
    ] {
        zip.start_file(part, zip::write::FileOptions::default()).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    path
}

fn with_formula(formula: &str) -> String {
    format!("<sheetData><row r=\"1\"><c r=\"A1\"><f>{formula}</f><v>1</v></c></row></sheetData>")
}

#[test]
fn the_app_survives_and_says_why() {
    let actor = Actor::start();
    let info = actor.new_document();
    let sheet = info.sheets[0].id;
    actor.set(info.doc, sheet, 0, 0, "trabajo");

    assert!(actor.open(&book("hostile-good", &with_formula("((1))"))).is_ok());
    let deep = with_formula(&format!("{}1{}", "(".repeat(20_000), ")".repeat(20_000)));
    assert_eq!(actor.open(&book("hostile-deep", &deep)).unwrap_err().code, EngineErrorCode::Parse);
    // As deep and as long as it is let in.
    for formula in [format!("{}1{}", "ABS(".repeat(1000), ")".repeat(1000)), format!("1{}", "+1".repeat(16_000)), format!("{}1", "-".repeat(32_000)), format!("1{}", "^1".repeat(16_000))] {
        assert!(actor.open(&book("hostile-edge", &with_formula(&formula))).is_ok());
    }
    let nested = format!("<sheetData/><extLst>{}{}</extLst>", "<a>".repeat(200_000), "</a>".repeat(200_000));
    let _ = actor.open(&book("hostile-nested", &nested));
    let merge = "<sheetData/><mergeCells count=\"1\"><mergeCell ref=\"A20:XFD1048576\"/></mergeCells>";
    assert_eq!(actor.open(&book("hostile-merge", merge)).unwrap_err().code, EngineErrorCode::TooLarge);
    assert!(actor.open(&book("hostile-columns", "<sheetData/><mergeCells count=\"1\"><mergeCell ref=\"A:J\"/></mergeCells>")).is_ok());

    let typed = |input: String| actor.apply(info.doc, vec![EngineOp::SetCells { sheet, cells: vec![CellInput { row: 1, col: 0, input, num_fmt: None }] }]);
    assert_eq!(typed(format!("={}1{}", "(".repeat(20_000), ")".repeat(20_000))).unwrap_err().code, EngineErrorCode::InvalidFormula);
    assert!(typed(format!("={}", "(".repeat(20_000))).is_err());
    typed(format!("'={}", "(".repeat(20_000))).unwrap();
    let all = CellRange { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 };
    let merged = actor.apply(info.doc, vec![EngineOp::Merge { sheet, range: all, mode: MergeMode::Merge }]);
    assert_eq!(merged.unwrap_err().code, EngineErrorCode::TooLarge);
    assert_eq!(actor.cell(info.doc, sheet, 0, 0).value, CellValue::Text { value: "trabajo".into() });
}
