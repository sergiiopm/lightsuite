//! Cells that move without the rest of their rows and columns. What Excel gives was asked to Excel.

mod common;

use std::path::PathBuf;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn at(row: u32, col: u32) -> CellRange {
    CellRange { r0: row, c0: col, r1: row, c1: col }
}

fn number(actor: &Actor, doc: DocumentId, sheet: SheetId, row: u32, col: u32) -> f64 {
    match actor.cell(doc, sheet, row, col).value {
        CellValue::Number { value } => value,
        other => panic!("{other:?}"),
    }
}

fn input(actor: &Actor, doc: DocumentId, sheet: SheetId, row: u32, col: u32) -> String {
    actor.cell(doc, sheet, row, col).input
}

fn cut(actor: &Actor, doc: DocumentId, from: (SheetId, CellRange), to: (SheetId, CellRange)) -> EngineResult<ApplyResult> {
    let clip_id = actor.call(move |state| state.copy(doc, from.0, from.1)).unwrap().clip_id;
    actor.apply(doc, vec![EngineOp::Paste { sheet: to.0, target: to.1, source: PasteSource::Internal { clip_id, cut: true }, mode: PasteMode::All }])
}

fn saved(actor: &Actor, doc: DocumentId, name: &str) -> DocumentInfo {
    let path = scratch_dir(name).join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    actor.open(&path).unwrap()
}

fn corpus(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

/// 10, 20, 30, 40 and 50 in A1:A5, 1000 in A6 and `=SUM(A1:A5)` in C1.
fn column(actor: &Actor) -> (DocumentId, SheetId) {
    let info = actor.new_document();
    let sheet = info.sheets[0].id;
    for (row, value) in ["10", "20", "30", "40", "50", "1000"].into_iter().enumerate() {
        actor.set(info.doc, sheet, row as u32, 0, value);
    }
    actor.set(info.doc, sheet, 0, 2, "=SUM(A1:A5)");
    (info.doc, sheet)
}

#[test]
fn sums_follow_deleted_and_inserted_cells() {
    let actor = Actor::start();
    let (doc, sheet) = column(&actor);
    actor.apply(doc, vec![EngineOp::DeleteCells { sheet, range: at(2, 0), shift: ShiftDir::Up }]).unwrap();
    assert_eq!((input(&actor, doc, sheet, 0, 2).as_str(), number(&actor, doc, sheet, 0, 2)), ("=SUM(A1:A4)", 120.0));
    let again = saved(&actor, doc, "delete-cells");
    assert_eq!(input(&actor, again.doc, again.sheets[0].id, 0, 2), "=SUM(A1:A4)");
    actor.undo(doc);
    assert_eq!((input(&actor, doc, sheet, 0, 2).as_str(), number(&actor, doc, sheet, 0, 2)), ("=SUM(A1:A5)", 150.0));
    actor.redo(doc);
    assert_eq!(input(&actor, doc, sheet, 0, 2), "=SUM(A1:A4)");
    actor.undo(doc);

    actor.apply(doc, vec![EngineOp::InsertCells { sheet, range: at(2, 0), shift: ShiftDir::Down }]).unwrap();
    assert_eq!((input(&actor, doc, sheet, 0, 2).as_str(), number(&actor, doc, sheet, 0, 2)), ("=SUM(A1:A6)", 150.0));
}

#[test]
fn a_name_goes_with_its_cell() {
    let actor = Actor::start();
    let info = actor.open(&corpus("26-report.xlsx")).unwrap();
    let resumen = info.sheets.iter().find(|s| s.name == "Resumen").unwrap().id;
    let detalle = info.sheets.iter().find(|s| s.name == "Detalle").unwrap().id;
    actor.set(info.doc, resumen, 40, 8, "=B4*2");
    let before = number(&actor, info.doc, resumen, 40, 8);
    cut(&actor, info.doc, (resumen, CellRange { r0: 3, c0: 1, r1: 5, c1: 2 }), (detalle, at(200, 7))).unwrap();
    assert_eq!(input(&actor, info.doc, resumen, 40, 8), "=Detalle!H201*2");
    assert_eq!(number(&actor, info.doc, resumen, 40, 8), before);

    // `Ventas` is a name of the file, `Datos!$B$2:$D$7`.
    let info = actor.open(&corpus("07-names.xlsx")).unwrap();
    let datos = info.sheets.iter().find(|s| s.name == "Datos").unwrap().id;
    let other = info.sheets.iter().find(|s| s.id != datos).unwrap().id;
    actor.set(info.doc, other, 80, 0, "=SUM(Ventas)");
    let before = number(&actor, info.doc, other, 80, 0);
    assert!(before > 0.0);
    cut(&actor, info.doc, (datos, CellRange { r0: 1, c0: 1, r1: 6, c1: 3 }), (other, at(100, 9))).unwrap();
    assert_eq!(number(&actor, info.doc, other, 80, 0), before);
    let last = number(&actor, info.doc, other, 105, 11);
    actor.set(info.doc, other, 105, 11, "0");
    assert_eq!(number(&actor, info.doc, other, 80, 0), before - last);
    let again = saved(&actor, info.doc, "cut-name");
    let same = again.sheets.iter().find(|s| s.name != "Datos").unwrap().id;
    assert_eq!(number(&actor, again.doc, same, 80, 0), before - last);
    actor.undo(info.doc);
    actor.undo(info.doc);
    assert_eq!(number(&actor, info.doc, other, 80, 0), before);
}

/// What a formula works out over other cells does not take the place of what lands there.
#[test]
fn a_value_that_lands_on_an_array_stays() {
    let actor = Actor::start();
    let info = actor.open(&corpus("20-dynamic-arrays.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    let value = number(&actor, info.doc, sheet, 3, 4);
    actor.apply(info.doc, vec![EngineOp::InsertCells { sheet, range: CellRange { r0: 3, c0: 1, r1: 4, c1: 2 }, shift: ShiftDir::Right }]).unwrap();
    assert_eq!(number(&actor, info.doc, sheet, 3, 6), value);
    assert!(matches!(actor.cell(info.doc, sheet, 0, 6).value, CellValue::Error { .. }));
}

/// The formulas that name a table go on naming it, whatever is cut in it.
#[test]
fn a_cut_inside_a_table_leaves_its_formulas() {
    let actor = Actor::start();
    let info = actor.open(&corpus("31-table-totals.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    let total = input(&actor, info.doc, sheet, 33, 1);
    cut(&actor, info.doc, (sheet, CellRange { r0: 3, c0: 1, r1: 5, c1: 2 }), (sheet, at(59, 7))).unwrap();
    assert_eq!(input(&actor, info.doc, sheet, 33, 1), total);
}

#[test]
fn what_would_break_something_is_refused() {
    let actor = Actor::start();
    let tables = actor.open(&corpus("31-table-totals.xlsx")).unwrap();
    let sheet = tables.sheets[0].id;
    let refused = |doc, op| actor.apply(doc, vec![op]).unwrap_err().message;
    assert!(refused(tables.doc, EngineOp::InsertCells { sheet, range: at(5, 1), shift: ShiftDir::Down }).contains("tabla"));
    assert!(cut(&actor, tables.doc, (sheet, CellRange { r0: 0, c0: 0, r1: 60, c1: 20 }), (sheet, at(100, 0))).unwrap_err().message.contains("tabla entera"));
    let pivot = actor.open(&corpus("12-pivot.xlsx")).unwrap();
    let sheet = pivot.sheets.iter().find(|s| s.name == "Resumen").unwrap().id;
    assert!(refused(pivot.doc, EngineOp::DeleteCells { sheet, range: at(3, 1), shift: ShiftDir::Up }).contains("dinámica"));
    assert!(!actor.info(pivot.doc).dirty);
}
