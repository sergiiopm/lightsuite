//! What is asked before writing over a file (S6, S7, H5 and H6 of the review).

mod common;

use std::path::{Path, PathBuf};
use std::time::Duration;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn book(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn save(actor: &Actor, doc: DocumentId, path: &Path, format: SaveFormat, agreed: &[SaveQuestion]) -> SaveResult {
    actor.save(doc, path, SaveOptions { format, sheet: None, csv: None, agreed: agreed.to_vec() }).unwrap()
}

/// The date of a file changes in steps.
fn wait() {
    std::thread::sleep(Duration::from_millis(30));
}

#[test]
fn a_file_changed_by_another_program_is_not_overwritten() {
    let dir = scratch_dir("changed");
    let path = dir.join("libro.xlsx");
    std::fs::copy(book("06-tables.xlsx"), &path).unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    actor.set(info.doc, info.sheets[0].id, 30, 0, "mío");
    wait();
    std::fs::copy(book("07-names.xlsx"), &path).unwrap();
    let theirs = std::fs::read(&path).unwrap();
    let result = save(&actor, info.doc, &path, SaveFormat::Xlsx, &[]);
    assert_eq!((result.question, result.attached), (Some(SaveQuestion::Changed), false));
    assert_eq!(std::fs::read(&path).unwrap(), theirs);
    assert!(actor.info(info.doc).dirty);
    // Apart it needs no permission, and with permission it is written.
    let result = save(&actor, info.doc, &dir.join("aparte.xlsx"), SaveFormat::Xlsx, &[]);
    assert_eq!((result.question, result.attached), (None, true));
    actor.set(info.doc, info.sheets[0].id, 31, 0, "más");
    // Its file is now the other one, so this is any file: the dialog of Windows has asked.
    assert_eq!(save(&actor, info.doc, &path, SaveFormat::Xlsx, &[]).question, None);
    // What it wrote itself is no change.
    actor.set(info.doc, info.sheets[0].id, 32, 0, "otra vez");
    assert_eq!(save(&actor, info.doc, &path, SaveFormat::Xlsx, &[]).question, None);
    wait();
    std::fs::copy(book("07-names.xlsx"), &path).unwrap();
    assert_eq!(save(&actor, info.doc, &path, SaveFormat::Xlsx, &[SaveQuestion::Changed]).question, None);
    assert_ne!(std::fs::read(&path).unwrap(), theirs);
}

#[test]
fn a_workbook_has_the_extension_of_a_workbook() {
    let dir = scratch_dir("extension");
    let actor = Actor::start();
    let info = actor.open(&book("06-tables.xlsx")).unwrap();
    for (name, written) in [("a.xls", "a.xls.xlsx"), ("b.txt", "b.txt.xlsx"), ("Informe 3.5", "Informe 3.5.xlsx"), ("c.XLSM", "c.XLSM"), ("d", "d")] {
        let result = save(&actor, info.doc, &dir.join(name), SaveFormat::Xlsx, &[]);
        assert_eq!(Path::new(&result.path), dir.join(written));
        assert_eq!(actor.info(info.doc).path.as_deref(), dir.join(written).to_str());
        assert!(dir.join(written).exists() && (name == written || !dir.join(name).exists()));
    }
    // Nobody has been asked about that file, unless it is its own.
    let refused = actor.save(info.doc, &dir.join("a.xls"), SaveOptions { format: SaveFormat::Xlsx, sheet: None, csv: None, agreed: Vec::new() });
    assert_eq!(refused.unwrap_err().message, "Ya hay un archivo a.xls.xlsx. Elige otro nombre.");
    save(&actor, info.doc, &dir.join("e.txt"), SaveFormat::Xlsx, &[]);
    assert_eq!(save(&actor, info.doc, &dir.join("e.txt"), SaveFormat::Xlsx, &[]).question, None);
}

#[test]
fn looking_at_another_sheet_is_not_a_change() {
    let actor = Actor::start();
    let info = actor.open(&book("19-sheets.xlsx")).unwrap();
    let sheet = info.sheets.iter().map(|s| s.id).find(|id| *id != info.active_sheet).unwrap();
    let result = actor.apply(info.doc, vec![EngineOp::SetActiveSheet { sheet }]).unwrap();
    assert!(!result.dirty && !result.can_undo && !actor.info(info.doc).dirty);
    assert_eq!(actor.info(info.doc).active_sheet, sheet);
    let result = actor.apply(info.doc, vec![EngineOp::RenameSheet { sheet, name: "Otra".into() }]).unwrap();
    assert!(result.dirty);
}

#[test]
fn a_shorter_heading_stays_so_in_a_csv_with_formats() {
    let dir = scratch_dir("short");
    let path = dir.join("ventas.csv");
    std::fs::write(&path, "Informe\r\nid;zona;total\r\n1;Norte;5\r\n2;Sur;3\r\n").unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    // A formula turns it into a workbook.
    actor.set(info.doc, info.sheets[0].id, 3, 2, "=C3+1");
    actor.apply(info.doc, vec![EngineOp::InsertRows { sheet: info.sheets[0].id, index: 1, count: 1 }, EngineOp::DeleteCols { sheet: info.sheets[0].id, index: 1, count: 1 }]).unwrap();
    save(&actor, info.doc, &path, SaveFormat::Csv, &[SaveQuestion::Losses]);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "Informe\r\n;\r\nid;total\r\n1;5\r\n2;6\r\n");
}

#[test]
fn a_file_with_another_date_or_gone_is_saved() {
    let dir = scratch_dir("touched");
    let path = dir.join("libro.xlsx");
    std::fs::copy(book("06-tables.xlsx"), &path).unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    actor.set(info.doc, info.sheets[0].id, 30, 0, "mío");
    wait();
    std::fs::write(&path, std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(save(&actor, info.doc, &path, SaveFormat::Xlsx, &[]).question, None);
    std::fs::remove_file(&path).unwrap();
    assert_eq!(save(&actor, info.doc, &path, SaveFormat::Xlsx, &[]).question, None);
    assert!(path.exists());
}

#[test]
fn a_csv_changed_by_another_program_is_not_overwritten() {
    let path = scratch_dir("changed-csv").join("lista.csv");
    std::fs::write(&path, "a;b\r\n1;2\r\n").unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    actor.set(info.doc, info.sheets[0].id, 1, 1, "3");
    wait();
    std::fs::write(&path, "a;b\r\n1;2\r\n5;6\r\n").unwrap();
    assert_eq!(save(&actor, info.doc, &path, SaveFormat::Csv, &[]).question, Some(SaveQuestion::Changed));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a;b\r\n1;2\r\n5;6\r\n");
}

/// The rows that do not fit were lost when saving over the file.
#[test]
fn a_file_that_does_not_fit_is_saved_apart() {
    let dir = scratch_dir("too-long");
    let path = dir.join("larga.csv");
    std::fs::write(&path, "1\r\n".repeat(1_048_700)).unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    let sheet = info.sheets[0].id;
    actor.set(info.doc, sheet, 0, 0, "2");
    let asked = |agreed: &[SaveQuestion]| save(&actor, info.doc, &path, SaveFormat::Csv, agreed).question;
    assert_eq!(asked(&[]), Some(SaveQuestion::Incomplete));
    assert_eq!(asked(&[SaveQuestion::Changed, SaveQuestion::Losses, SaveQuestion::Incomplete]), Some(SaveQuestion::Incomplete));
    assert_eq!(std::fs::metadata(&path).unwrap().len(), 3 * 1_048_700);
    let apart = dir.join("aparte.csv");
    assert_eq!(save(&actor, info.doc, &apart, SaveFormat::Csv, &[]).question, None);
    // The new file has all of the document.
    actor.set(info.doc, sheet, 0, 0, "3");
    assert_eq!(save(&actor, info.doc, &apart, SaveFormat::Csv, &[]).question, None);
}

#[test]
fn a_workbook_saved_as_csv_is_still_the_workbook() {
    let dir = scratch_dir("losses");
    let path = dir.join("informe.xlsx");
    std::fs::copy(book("26-report.xlsx"), &path).unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    actor.set(info.doc, info.active_sheet, 40, 0, "mío");
    let csv = dir.join("informe.csv");
    let result = save(&actor, info.doc, &csv, SaveFormat::Csv, &[]);
    assert_eq!(result.question, Some(SaveQuestion::Losses));
    for feature in [FidelityFeature::Sheets, FidelityFeature::Formulas, FidelityFeature::Formatting, FidelityFeature::Charts] {
        assert!(result.lost.contains(&feature), "{feature:?} in {:?}", result.lost);
    }
    assert!(!csv.exists());
    let result = save(&actor, info.doc, &csv, SaveFormat::Csv, &[SaveQuestion::Losses]);
    assert_eq!((result.question, result.attached), (None, false));
    assert!(std::fs::read_to_string(&csv).unwrap().contains("mío"));
    let after = actor.info(info.doc);
    assert!(after.dirty);
    assert_eq!(after.path.as_deref(), Some(path.to_string_lossy().as_ref()));
}

/// A CSV with a formula: its values are written, and the formula is only in the open document.
#[test]
fn a_csv_with_a_formula_asks_too() {
    let path = scratch_dir("csv-formula").join("lista.csv");
    std::fs::write(&path, "a;b\r\n1;2\r\n").unwrap();
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    let sheet = info.sheets[0].id;
    actor.set(info.doc, sheet, 1, 2, "=A2+B2");
    let result = save(&actor, info.doc, &path, SaveFormat::Csv, &[]);
    assert_eq!((result.question, result.lost), (Some(SaveQuestion::Losses), vec![FidelityFeature::Formulas]));
    for _ in 0..2 {
        // Written twice: its own writing is not a change of another program.
        assert_eq!(save(&actor, info.doc, &path, SaveFormat::Csv, &[SaveQuestion::Losses]).question, None);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "a;b;\r\n1;2;3\r\n");
        assert!(actor.info(info.doc).dirty);
    }
    // Values alone lose nothing.
    actor.set(info.doc, sheet, 1, 2, "3");
    let result = save(&actor, info.doc, &path, SaveFormat::Csv, &[]);
    assert_eq!((result.question, result.attached), (None, true));
}

#[test]
fn a_file_open_in_another_tab_is_not_written() {
    let dir = scratch_dir("two-tabs");
    let (one, two) = (dir.join("uno.xlsx"), dir.join("dos.xlsx"));
    std::fs::copy(book("06-tables.xlsx"), &one).unwrap();
    std::fs::copy(book("07-names.xlsx"), &two).unwrap();
    let actor = Actor::start();
    let first = actor.open(&one).unwrap();
    let second = actor.open(&two).unwrap();
    let before = std::fs::read(&two).unwrap();
    let odd = dir.join("..").join(dir.file_name().unwrap()).join("DOS.xlsx");
    for path in [&two, &odd] {
        let options = SaveOptions { format: SaveFormat::Xlsx, sheet: None, csv: None, agreed: vec![SaveQuestion::Changed] };
        assert_eq!(actor.save(first.doc, path, options).unwrap_err().code, EngineErrorCode::InvalidOp);
    }
    assert_eq!(std::fs::read(&two).unwrap(), before);
    actor.close(second.doc);
    assert_eq!(save(&actor, first.doc, &two, SaveFormat::Xlsx, &[]).question, None);
}
