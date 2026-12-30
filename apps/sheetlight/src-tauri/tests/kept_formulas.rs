//! A formula goes on being the same one when it is saved, opened and moved. The results are those of Excel 16.

mod common;

use common::actor::{scratch_dir, Actor};
use common::book::book;
use sheetlight_lib::engine::types::*;

/// With 3 in A1, 4 in B1 and 60 in C1. A minus before a product, which is where the parentheses were lost.
const FORMULAS: [(&str, f64); 8] = [
    ("=(-(A1*B1))^2", 144.0),
    ("=C1/-(A1*B1)", -5.0),
    ("=C1/(-(A1/B1))", -80.0),
    ("=2^-(A1*B1)", 0.000244140625),
    ("=(-(A1*B1))%", -0.12),
    ("=C1-(-(A1*B1))^2/B1", 24.0),
    ("=-(A1*B1)", -12.0),
    ("=-A1*B1^2", -48.0),
];

fn number(actor: &Actor, doc: DocumentId, sheet: SheetId, row: u32, col: u32) -> f64 {
    match actor.cell(doc, sheet, row, col).value {
        CellValue::Number { value } => value,
        other => panic!("{other:?} in row {row}"),
    }
}

/// What is wrong with the formulas in a column, from a row down.
fn wrong(actor: &Actor, doc: DocumentId, sheet: SheetId, (row, col): (u32, u32), when: &str) -> Vec<String> {
    let mut wrong = Vec::new();
    for (index, (formula, excel)) in FORMULAS.iter().enumerate() {
        let at = row + index as u32;
        let here = number(actor, doc, sheet, at, col);
        if (here - excel).abs() > 1e-12 {
            wrong.push(format!("{when}: {formula} is {} and gives {here}, not {excel}", actor.cell(doc, sheet, at, col).input));
        }
    }
    wrong
}

/// Whatever is done with them. The first cell has its row and column in `at`.
fn after_everything(actor: &Actor, doc: DocumentId, sheet: SheetId, at: (u32, u32), name: &str) -> Vec<String> {
    let last = FORMULAS.len() as u32 - 1;
    let mut found = wrong(actor, doc, sheet, at, name);
    // What the formula bar shows is what is typed again when the cell is edited.
    for row in at.0..=at.0 + last {
        let seen = actor.cell(doc, sheet, row, at.1).input;
        actor.set(doc, sheet, row, at.1, &seen);
    }
    found.extend(wrong(actor, doc, sheet, at, &format!("{name}, typed again")));

    actor.apply(doc, vec![EngineOp::InsertRows { sheet, index: 0, count: 2 }]).unwrap();
    let at = (at.0 + 2, at.1);
    found.extend(wrong(actor, doc, sheet, at, &format!("{name}, with two more rows")));

    // The cells that they use go with them.
    let all = CellRange { r0: 2, c0: 0, r1: at.0 + last, c1: at.1 };
    let clip_id = actor.call(move |state| state.copy(doc, sheet, all)).unwrap().clip_id;
    let target = CellRange { r0: 5, c0: 4, r1: 5, c1: 4 };
    actor.apply(doc, vec![EngineOp::Paste { sheet, target, source: PasteSource::Internal { clip_id, cut: true }, mode: PasteMode::All }]).unwrap();
    let at = (at.0 + 3, at.1 + 4);
    found.extend(wrong(actor, doc, sheet, at, &format!("{name}, cut")));

    let path = scratch_dir("kept-formulas").join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    let again = actor.open(&path).unwrap();
    // Opened, a formula has the result that was saved until it is worked out again.
    actor.set(again.doc, again.sheets[0].id, 5, 4, "5");
    actor.set(again.doc, again.sheets[0].id, 5, 4, "3");
    found.extend(wrong(actor, again.doc, again.sheets[0].id, at, &format!("{name}, saved and opened")));
    found
}

#[test]
fn what_is_typed_goes_on_being_the_same() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    for (col, value) in ["3", "4", "60"].into_iter().enumerate() {
        actor.set(doc, sheet, 0, col as u32, value);
    }
    for (row, (formula, _)) in FORMULAS.iter().enumerate() {
        actor.set(doc, sheet, row as u32 + 1, 0, formula);
    }
    let found = after_everything(&actor, doc, sheet, (1, 0), "typed");
    assert!(found.is_empty(), "{}", found.join("\n"));
}

/// The same formulas in a file of another program, each one with its result.
#[test]
fn what_is_in_a_file_goes_on_being_the_same() {
    let rows: String = FORMULAS
        .iter()
        .enumerate()
        .map(|(index, (formula, value))| format!("<row r=\"{0}\"><c r=\"A{0}\"><f>{1}</f><v>{value}</v></c></row>", index + 2, &formula[1..]))
        .collect();
    let cells = "<row r=\"1\"><c r=\"A1\"><v>3</v></c><c r=\"B1\"><v>4</v></c><c r=\"C1\"><v>60</v></c></row>";
    let actor = Actor::start();
    let info = actor.open(&book("kept", &format!("<sheetData>{cells}{rows}</sheetData>"))).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    actor.set(doc, sheet, 0, 0, "5");
    actor.set(doc, sheet, 0, 0, "3");
    let found = after_everything(&actor, doc, sheet, (1, 0), "in the file");
    assert!(found.is_empty(), "{}", found.join("\n"));
}
