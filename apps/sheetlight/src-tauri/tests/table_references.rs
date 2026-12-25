//! References to tables, read and written as Excel does. `32-table-references.xlsx` is made by Excel:
//! column A of `Formas` has formulas as they are typed, and column B those formulas.

mod common;

use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;
use sheetlight_lib::xlsx_package::xml;

fn file() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/32-table-references.xlsx")
}

fn part(path: &Path, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    std::io::read_to_string(zip.by_name(name).unwrap()).unwrap()
}

/// The formula of a cell in the XML of its sheet.
fn formula(sheet: &str, cell: &str) -> String {
    let from = sheet.find(&format!("<c r=\"{cell}\"")).unwrap_or_else(|| panic!("no {cell}"));
    let one = &sheet[from..from + sheet[from..].find("</c>").unwrap()];
    let start = one.find("<f").unwrap_or_else(|| panic!("no formula in {cell}: {one}"));
    let start = start + one[start..].find('>').unwrap() + 1;
    xml::unescape(&one[start..one.find("</f>").unwrap()]).into_owned()
}

fn text(value: CellValue) -> String {
    match value {
        CellValue::Text { value } => value,
        other => panic!("{other:?}"),
    }
}

#[test]
fn what_is_typed_is_saved_as_excel_writes_it() {
    let actor = Actor::start();
    let info = actor.open(&file()).unwrap();
    let (doc, sheet) = (info.doc, info.sheets.iter().find(|s| s.name == "Formas").unwrap().id);
    let rows = actor.sheet_info(doc, sheet).used_range.unwrap().r1;
    let mut typed = Vec::new();
    for row in 0..=rows {
        let input = text(actor.cell(doc, sheet, row, 0).value);
        if input.starts_with("rechazada") {
            continue;
        }
        actor.set(doc, sheet, row, 3, &input);
        // Several cells spill; what counts there is the first one.
        assert_eq!(actor.cell(doc, sheet, row, 3).value, actor.cell(doc, sheet, row, 1).value, "{input}");
        // And what the formula bar shows can be typed again.
        let seen = actor.cell(doc, sheet, row, 3).input;
        actor.set(doc, sheet, row, 5, &seen);
        typed.push((row + 1, input));
    }
    assert!(typed.len() > 50);
    let out = scratch_dir("table-references").join("a.xlsx");
    actor.save_as(doc, &out, SaveFormat::Xlsx);
    let saved = part(&out, "xl/worksheets/sheet1.xml");
    let original = part(&file(), "xl/worksheets/sheet1.xml");
    let mut wrong = Vec::new();
    for (row, input) in typed {
        let excel = formula(&original, &format!("B{row}"));
        for col in ["D", "F"] {
            let here = formula(&saved, &format!("{col}{row}"));
            // Excel keeps some of the spaces that were typed, and the parentheses that mean nothing.
            let plain = |f: &str| f.replace("\r\n", "\n").replace("[ [", "[[").replace(", [", ",[").replace("] ]", "]]").replace("((", "(").replace("))", ")");
            if plain(&here) != plain(&excel) {
                wrong.push(format!("{input} in {col}: Excel {excel}, here {here}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn names_that_stand_for_a_table_follow_it() {
    let actor = Actor::start();
    let info = actor.open(&file()).unwrap();
    let named = |name| info.sheets.iter().find(|s| s.name == name).unwrap().id;
    let (doc, data, sheet) = (info.doc, named("Datos"), named("Formas"));
    let number = |row, col| match actor.cell(doc, sheet, row, col).value {
        CellValue::Number { value } => value,
        other => panic!("{other:?}"),
    };
    actor.set(doc, sheet, 0, 7, "=SUM(UnaColumna)");
    actor.set(doc, sheet, 1, 7, "=ROWS(TodaLaTabla)");
    actor.set(doc, sheet, 2, 7, "=ROWS(INDIRECT(\"Tabla1\"))");
    let before = [number(0, 7), number(1, 7), number(2, 7)];
    assert_eq!(before[1..], [4.0, 4.0]);
    actor.apply(doc, vec![EngineOp::InsertRows { sheet: data, index: 5, count: 1 }]).unwrap();
    actor.set(doc, data, 5, 1, "1000");
    let after = [before[0] + 1000.0, 5.0, 5.0];
    assert_eq!([number(0, 7), number(1, 7), number(2, 7)], after);
    let out = scratch_dir("table-names").join("a.xlsx");
    actor.save_as(doc, &out, SaveFormat::Xlsx);
    let workbook = part(&out, "xl/workbook.xml");
    assert!(workbook.contains(">Tabla1[]</definedName>") && workbook.contains(">Tabla1[Uno dos]</definedName>"), "{workbook}");
    actor.undo(doc);
    actor.undo(doc);
    assert_eq!([number(0, 7), number(1, 7), number(2, 7)], before);
    actor.redo(doc);
    actor.redo(doc);
    assert_eq!([number(0, 7), number(1, 7), number(2, 7)], after);
}

#[test]
fn a_column_named_in_two_lines_is_still_named_after_moving_its_formula() {
    let actor = Actor::start();
    let info = actor.open(&file()).unwrap();
    let (doc, sheet) = (info.doc, info.sheets.iter().find(|s| s.name == "Formas").unwrap().id);
    let rows = actor.sheet_info(doc, sheet).used_range.unwrap().r1;
    let row = (0..=rows).find(|row| actor.cell(doc, sheet, *row, 1).input.contains('\n')).unwrap();
    let before = actor.cell(doc, sheet, row, 1).input;
    actor.apply(doc, vec![EngineOp::InsertRows { sheet, index: 2, count: 1 }]).unwrap();
    assert_eq!(actor.cell(doc, sheet, row + 1, 1).input, before);
    let out = scratch_dir("table-references").join("two-lines.xlsx");
    actor.save_as(doc, &out, SaveFormat::Xlsx);
    assert_eq!(formula(&part(&out, "xl/worksheets/sheet1.xml"), &format!("B{}", row + 2)).replace("\r\n", "\n"), before.trim_start_matches('='));
}
