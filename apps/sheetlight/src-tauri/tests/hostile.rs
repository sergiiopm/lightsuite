//! Files and formulas made to bring the app down.

mod common;

use common::actor::Actor;
use common::book::book;
use sheetlight_lib::engine::types::*;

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

    let typed = |input: String| actor.apply(info.doc, vec![EngineOp::SetCells { sheet, cells: vec![CellInput { row: 1, col: 0, input, num_fmt: None, typed: None }] }]);
    assert_eq!(typed(format!("={}1{}", "(".repeat(20_000), ")".repeat(20_000))).unwrap_err().code, EngineErrorCode::InvalidFormula);
    assert!(typed(format!("={}", "(".repeat(20_000))).is_err());
    typed(format!("'={}", "(".repeat(20_000))).unwrap();
    let all = CellRange { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 };
    let merged = actor.apply(info.doc, vec![EngineOp::Merge { sheet, range: all, mode: MergeMode::Merge }]);
    assert_eq!(merged.unwrap_err().code, EngineErrorCode::TooLarge);
    assert_eq!(actor.cell(info.doc, sheet, 0, 0).value, CellValue::Text { value: "trabajo".into() });
}
