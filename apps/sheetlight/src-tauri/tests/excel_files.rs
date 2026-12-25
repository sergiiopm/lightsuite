//! Files made by Excel (`tools/excel-qa/corpus`), edited and saved through the engine actor.
//! Comparing with what Excel does with the same edits is the job of `tools/excel-qa`.

mod common;

use std::path::PathBuf;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn file(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn part(path: &std::path::Path, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    std::io::read_to_string(zip.by_name(name).unwrap()).unwrap()
}

fn sort(sheet: SheetId, range: CellRange, col: u32) -> EngineOp {
    EngineOp::Sort { sheet, range, keys: vec![SortKey { col, ascending: false }], has_header: true }
}

#[test]
fn sorting_a_table_keeps_the_formulas_of_each_row() {
    let actor = Actor::start();
    let info = actor.open(&file("06-tables.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    actor.apply(info.doc, vec![sort(sheet, CellRange { r0: 0, c0: 0, r1: 20, c1: 5 }, 3)]).unwrap();
    let number = |row: u32, col: u32| match actor.cell(info.doc, sheet, row, col).value {
        CellValue::Number { value } => value,
        other => panic!("{other:?}"),
    };
    for row in 1..=20 {
        assert!((number(row, 5) - number(row, 3) * number(row, 4)).abs() < 1e-9, "row {row}");
    }
    let out = scratch_dir("sorted-table").join("a.xlsx");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    assert_eq!(part(&out, "xl/worksheets/sheet1.xml").matches("[#This Row]").count(), 40);
}

#[test]
fn a_formula_typed_for_its_row_can_be_copied() {
    let actor = Actor::start();
    let info = actor.open(&file("06-tables.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    actor.set(info.doc, sheet, 4, 9, "=Pedidos[@Unidades]*2");
    let input = actor.cell(info.doc, sheet, 4, 9).input;
    assert_eq!(input, "=$D5*2");
}

#[test]
fn conversations_move_with_their_row() {
    let actor = Actor::start();
    let source = file("10-comments.xlsx");
    let info = actor.open(&source).unwrap();
    let sheet = info.sheets[0].id;
    let before = part(&source, "xl/threadedComments/threadedComment1.xml").matches("<threadedComment ").count();
    actor.apply(info.doc, vec![sort(sheet, CellRange { r0: 0, c0: 0, r1: 6, c1: 3 }, 1)]).unwrap();
    let out = scratch_dir("sorted-notes").join("a.xlsx");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    assert_eq!(part(&out, "xl/threadedComments/threadedComment1.xml").matches("<threadedComment ").count(), before);
}

#[test]
fn names_of_constants_and_formulas_without_answer() {
    let actor = Actor::start();
    let info = actor.open(&file("07-names.xlsx")).unwrap();
    assert!(!info.warnings.iter().any(|w| w.feature == FidelityFeature::Formulas), "{:?}", info.warnings);
    let info = actor.open(&file("22-external-links.xlsx")).unwrap();
    assert!(info.warnings.iter().any(|w| w.feature == FidelityFeature::Formulas && w.count == 3), "{:?}", info.warnings);
    let info = actor.open(&file("26-report.xlsx")).unwrap();
    assert!(!info.warnings.iter().any(|w| w.feature == FidelityFeature::Formulas), "{:?}", info.warnings);
}
