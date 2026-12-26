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
    assert_eq!(input, "=Pedidos[@Unidades]*2");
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

/// S3 of the review: Excel does not open a file whose totals leave out rows of their table.
#[test]
fn totals_follow_their_table() {
    let actor = Actor::start();
    let source = file("06-tables.xlsx");
    let info = actor.open(&source).unwrap();
    let sheet = info.sheets[0].id;
    let formula = |row: u32, col: u32| actor.cell(info.doc, sheet, row, col).input;
    let number = |row: u32, col: u32| match actor.cell(info.doc, sheet, row, col).value {
        CellValue::Number { value } => value,
        other => panic!("{other:?}"),
    };
    assert_eq!(formula(21, 3), "=SUBTOTAL(109,Pedidos[Unidades])");
    let total = number(21, 3);
    let insert = |index: u32| EngineOp::InsertRows { sheet, index, count: 1 };

    // Just before the totals, and just after the header.
    actor.apply(info.doc, vec![insert(21)]).unwrap();
    assert_eq!(formula(22, 3), "=SUBTOTAL(109,Pedidos[Unidades])");
    actor.apply(info.doc, vec![insert(1)]).unwrap();
    assert_eq!(formula(23, 3), "=SUBTOTAL(109,Pedidos[Unidades])");
    actor.set(info.doc, sheet, 22, 3, "1000");
    actor.set(info.doc, sheet, 1, 3, "500");
    assert_eq!(number(23, 3), total + 1500.0);
    // What is typed now counts on the table as it is.
    actor.set(info.doc, sheet, 30, 9, "=SUM(Pedidos[Unidades])");
    assert_eq!(number(30, 9), total + 1500.0);

    let out = scratch_dir("totals").join("a.xlsx");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    let saved = part(&out, "xl/worksheets/sheet1.xml");
    assert!(saved.contains("SUBTOTAL(109,Pedidos[Unidades])") && saved.contains("SUBTOTAL(109,Pedidos[Importe])"));
    assert!(saved.contains("<f>SUM(Pedidos[Unidades])</f>"));

    for _ in 0..5 {
        actor.undo(info.doc);
    }
    assert_eq!(formula(21, 3), "=SUBTOTAL(109,Pedidos[Unidades])");
    actor.redo(info.doc);
    actor.redo(info.doc);
    assert_eq!(formula(23, 3), "=SUBTOTAL(109,Pedidos[Unidades])");
}

/// A total typed over leaves Excel without the file when the table still says the old one.
#[test]
fn totals_typed_over_are_told_to_the_table() {
    let actor = Actor::start();
    let info = actor.open(&file("31-table-totals.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    let out = scratch_dir("totals-typed").join("a.xlsx");
    let column = |name: &str| {
        let table = part(&out, "xl/tables/table1.xml");
        let at = table.find(&format!(" name=\"{name}\"")).unwrap();
        let start = table[..at].rfind("<tableColumn ").unwrap();
        let end = table[at..].find("<tableColumn ").or_else(|| table[at..].find("</tableColumns>")).unwrap();
        table[start..at + end].to_string()
    };
    actor.set(info.doc, sheet, 33, 0, "Suma");
    actor.set(info.doc, sheet, 33, 1, "5");
    actor.set(info.doc, sheet, 33, 3, "=SUM(D4:D33)*2");
    actor.set(info.doc, sheet, 33, 4, "");
    actor.set(info.doc, sheet, 33, 6, "=SUBTOTAL(104,Ventas[Doble])");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    assert!(column("Fecha").contains(r#"totalsRowLabel="Suma""#));
    assert!(column("Región").contains("<totalsRowFormula>5</totalsRowFormula>"));
    assert!(column("Unidades").contains(r#"totalsRowFunction="custom""#) && column("Unidades").contains("<totalsRowFormula>SUM(D4:D33)*2</totalsRowFormula>"));
    assert!(!column("Precio").contains("totalsRowFunction"));
    assert!(column("Doble").contains(r#"totalsRowFunction="max""#) && column("Doble").contains("<calculatedColumnFormula>"));
    // The ones that did not change stay as they were.
    assert!(column("Importe [€]").contains(r#"totalsRowFunction="sum""#));
}

/// A new row inside a table gets the formulas of its calculated columns, also when undone and redone.
#[test]
fn new_rows_of_a_table_are_calculated() {
    let actor = Actor::start();
    let info = actor.open(&file("31-table-totals.xlsx")).unwrap();
    let sheet = info.sheets[0].id;
    let formula = |row: u32, col: u32| actor.cell(info.doc, sheet, row, col).input;
    actor.apply(info.doc, vec![EngineOp::InsertRows { sheet, index: 33, count: 2 }]).unwrap();
    assert_eq!((formula(33, 6).as_str(), formula(34, 6).as_str()), ("=D34*2", "=D35*2"));
    let amount = formula(34, 5);
    actor.undo(info.doc);
    assert_eq!(formula(35, 5), "");
    actor.redo(info.doc);
    assert_eq!(formula(34, 5), amount);
    // A range that is all the data of the table grows with it, and one that is not does not.
    assert_eq!(formula(38, 1), "=SUM(D4:D35)");
    actor.set(info.doc, sheet, 38, 8, "=SUM(D5:D35)");
    actor.apply(info.doc, vec![EngineOp::InsertRows { sheet, index: 3, count: 1 }]).unwrap();
    assert_eq!((formula(39, 1).as_str(), formula(39, 8).as_str()), ("=SUM(D4:D36)", "=SUM(D6:D36)"));
    assert_eq!(formula(3, 6), "=D4*2");
    actor.undo(info.doc);
    assert_eq!(formula(38, 1), "=SUM(D4:D35)");
}

/// Deleting the sheet of a table leaves `#REF!` in the formulas that used it, and undoing brings them back.
#[test]
fn a_deleted_sheet_leaves_ref_errors() {
    let actor = Actor::start();
    let info = actor.open(&file("31-table-totals.xlsx")).unwrap();
    let (sales, summary) = (info.sheets[0].id, info.sheets[1].id);
    let before = actor.cell(info.doc, summary, 0, 0);
    actor.apply(info.doc, vec![EngineOp::DeleteSheet { sheet: sales }]).unwrap();
    let cell = actor.cell(info.doc, summary, 0, 0);
    assert_eq!((cell.input.as_str(), cell.value), ("=SUM(#REF!)", CellValue::Error { value: "#REF!".into() }));
    let out = scratch_dir("deleted-sheet").join("a.xlsx");
    actor.save_as(info.doc, &out, SaveFormat::Xlsx);
    assert!(part(&out, "xl/workbook.xml").contains(r#"<definedName name="Uds">#REF!</definedName>"#));
    actor.undo(info.doc);
    let again = actor.cell(info.doc, summary, 0, 0);
    assert_eq!((again.input, again.value), (before.input, before.value));
}
