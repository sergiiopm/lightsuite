//! Edits in files made by Excel. What Excel gives was asked to Excel.

mod common;

use std::path::PathBuf;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn corpus(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn saved(actor: &Actor, doc: DocumentId, name: &str) -> DocumentInfo {
    let path = scratch_dir(name).join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    actor.open(&path).unwrap()
}

/// B1 is the year of the date in A2.
#[test]
fn a_number_typed_as_a_date_counts_from_1904() {
    let actor = Actor::start();
    let info = actor.open(&corpus("24-1904-dates.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    actor.set(info.doc, sheet, 1, 0, "77.5");
    let year = |doc, sheet| actor.cell(doc, sheet, 0, 1).value;
    assert_eq!(year(info.doc, sheet), CellValue::Number { value: 1904.0 });
    let again = saved(&actor, info.doc, "typed-1904");
    assert_eq!(year(again.doc, again.sheets[0].id), CellValue::Number { value: 1904.0 });
    assert_eq!(actor.cell(again.doc, again.sheets[0].id, 1, 0).value, actor.cell(info.doc, sheet, 1, 0).value);
}

/// A name of the workbook that is of the sheet is, in the copy, of the copy.
#[test]
fn a_duplicated_sheet_has_its_own_names() {
    let actor = Actor::start();
    let info = actor.open(&corpus("31-table-totals.xlsx")).unwrap();
    let source = info.sheets.iter().find(|s| s.name == "Ventas").unwrap().id;
    let copy = actor.apply(info.doc, vec![EngineOp::DuplicateSheet { sheet: source }]).unwrap().created[0];
    // D4 is the first cell of the name `Uds`, `Ventas!$D$4:$D$33`.
    actor.set(info.doc, copy, 0, 25, "=SUM(Uds)");
    actor.set(info.doc, source, 0, 25, "=SUM(Uds)");
    actor.set(info.doc, copy, 3, 3, "100000");
    let sums = |doc, sheets: [SheetId; 2]| sheets.map(|s| match actor.cell(doc, s, 0, 25).value {
        CellValue::Number { value } => value,
        other => panic!("{other:?}"),
    });
    let now = sums(info.doc, [source, copy]);
    assert!(now[1] > 100_000.0 && now[0] < 100_000.0, "{now:?}");
    let again = saved(&actor, info.doc, "names-of-a-copy");
    let id = |name: &str| again.sheets.iter().find(|s| s.name == name).unwrap().id;
    assert_eq!(sums(again.doc, [id("Ventas"), id("Ventas (2)")]), now);
}
