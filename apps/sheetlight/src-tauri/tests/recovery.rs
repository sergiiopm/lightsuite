//! The copies of the unsaved documents, for when the app ends without closing them.

mod common;

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::recovery::Recovery;
use sheetlight_lib::engine::types::*;

fn corpus(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn copy(actor: &Actor, doc: DocumentId) {
    actor.call(move |s| s.copy_document(doc)).unwrap();
}

fn found(actor: &Actor) -> Vec<Recovery> {
    actor.call(|s| Ok(s.recoveries())).unwrap()
}

fn recover(actor: &Actor, key: &str) -> EngineResult<DocumentInfo> {
    let key = key.to_string();
    let info = actor.call(move |s| s.open_recovery(&key))?;
    Ok(actor.wait_loaded(info.doc, Duration::from_secs(20)))
}

fn plain(format: SaveFormat) -> SaveOptions {
    SaveOptions { format, sheet: None, csv: None, agreed: Vec::new() }
}

/// Without those still being written.
fn files(dir: &Path) -> usize {
    std::fs::read_dir(dir).map_or(0, |all| all.flatten().filter(|f| f.path().extension().is_some_and(|e| e != "tmp")).count())
}

#[test]
fn a_workbook_comes_back_with_its_changes() {
    let dir = scratch_dir("recover-book");
    let copies = dir.join("recovery");
    let path = dir.join("Libro año.xlsm");
    std::fs::copy(corpus("06-tables.xlsx"), &path).unwrap();
    let original = std::fs::read(&path).unwrap();
    let before = Actor::start_with_recoveries(&copies);
    let info = before.open(&path).unwrap();
    before.set(info.doc, info.sheets[0].id, 40, 10, "Peña 日本");
    copy(&before, info.doc);
    let new = before.new_document();
    before.set(new.doc, new.sheets[0].id, 0, 0, "=2*3");
    copy(&before, new.doc);
    assert!(found(&before).is_empty(), "their documents are open");

    // The first app never closed anything.
    let after = Actor::start_with_recoveries(&copies);
    let list = found(&after);
    assert_eq!(list.len(), 2);
    let of = |path: Option<&str>| list.iter().find(|r| r.path.as_deref() == path).unwrap().key.clone();
    let back = recover(&after, &of(path.to_str())).unwrap();
    assert_eq!((back.path.as_deref(), back.dirty, back.source_format), (path.to_str(), true, SourceFormat::Xlsx));
    assert_eq!(after.cell(back.doc, back.sheets[0].id, 40, 10).input, "Peña 日本");
    assert_eq!(std::fs::read(&path).unwrap(), original);
    assert!(recover(&after, &of(path.to_str())).is_err(), "it is open");
    // The copy stays until the document is saved.
    assert_eq!(found(&Actor::start_with_recoveries(&copies)).len(), 2);
    assert!(after.save(back.doc, &path, plain(SaveFormat::Xlsx)).unwrap().attached);
    let left = found(&Actor::start_with_recoveries(&copies));
    assert_eq!(left.iter().map(|r| &r.path).collect::<Vec<_>>(), [&None]);

    let untitled = recover(&after, &left[0].key).unwrap();
    assert_eq!((untitled.path, untitled.dirty), (None, true));
    assert_eq!(after.cell(untitled.doc, untitled.sheets[0].id, 0, 0).input, "=2*3");
    after.close(untitled.doc);
    assert_eq!(files(&copies), 0);
    assert!(after.call(|s| s.discard_recovery("../Libro")).is_err());
}

#[test]
fn a_file_that_changed_or_is_open_is_not_written_over() {
    let dir = scratch_dir("recover-changed");
    let path = dir.join("libro.xlsx");
    std::fs::copy(corpus("06-tables.xlsx"), &path).unwrap();
    let before = Actor::start_with_recoveries(&dir.join("recovery"));
    let info = before.open(&path).unwrap();
    before.set(info.doc, info.sheets[0].id, 40, 0, "mío");
    copy(&before, info.doc);
    std::thread::sleep(Duration::from_millis(30));
    std::fs::copy(corpus("07-names.xlsx"), &path).unwrap();

    let after = Actor::start_with_recoveries(&dir.join("recovery"));
    let key = found(&after)[0].key.clone();
    let back = recover(&after, &key).unwrap();
    assert_eq!(after.save(back.doc, &path, plain(SaveFormat::Xlsx)).unwrap().question, Some(SaveQuestion::Changed));

    let other = Actor::start_with_recoveries(&dir.join("recovery"));
    other.open(&path).unwrap();
    let apart = recover(&other, &key).unwrap();
    assert_eq!((apart.path, apart.dirty), (None, true));
}

#[test]
fn a_csv_comes_back_with_its_own_texts() {
    let dir = scratch_dir("recover-csv");
    let copies = dir.join("recovery");
    let path = dir.join("gastos.csv");
    // Windows-1252, with thousands that a program without its options would read as decimals.
    let text = b"concepto|a\xf1o|importe\nAlquiler|08001|1.234\nObra|08002|2.500\n".to_vec();
    std::fs::write(&path, &text).unwrap();
    let before = Actor::start_with_recoveries(&copies);
    let info = before.open(&path).unwrap();
    before.set(info.doc, info.sheets[0].id, 2, 0, "Luz");
    copy(&before, info.doc);

    let after = Actor::start_with_recoveries(&copies);
    let back = recover(&after, &found(&after)[0].key).unwrap();
    assert_eq!((back.path.as_deref(), back.dirty, back.sheets[0].name.as_str()), (path.to_str(), true, info.sheets[0].name.as_str()));
    assert!(after.save(back.doc, &path, plain(SaveFormat::Csv)).unwrap().attached);
    assert_eq!(std::fs::read(&path).unwrap(), String::from_utf8_lossy(&text).replace("Obra", "Luz").chars().map(|c| if c == '\u{fffd}' { 0xf1 } else { c as u8 }).collect::<Vec<_>>());
    assert_eq!(files(&copies), 0);

    // With formulas it is no longer what a CSV holds: it comes back apart from its file.
    let info = after.info(back.doc);
    after.set(info.doc, info.sheets[0].id, 3, 2, "=SUM(C2:C3)");
    copy(&after, info.doc);
    let last = Actor::start_with_recoveries(&copies);
    let list = found(&last);
    assert_eq!(list[0].path.as_deref(), path.to_str());
    let book = recover(&last, &list[0].key).unwrap();
    assert_eq!((book.path, book.dirty), (None, true));
    assert_eq!(last.cell(book.doc, book.sheets[0].id, 3, 2).input, "=SUM(C2:C3)");
}

#[test]
fn a_page_that_starts_again_finds_what_the_last_one_had() {
    let dir = scratch_dir("recover-page");
    let copies = dir.join("recovery");
    let path = dir.join("libro.xlsx");
    std::fs::copy(corpus("06-tables.xlsx"), &path).unwrap();
    let actor = Actor::start_with_recoveries(&copies);
    let book = actor.open(&path).unwrap();
    let sheet = book.sheets[0].id;
    actor.set(book.doc, sheet, 40, 0, "antes");
    copy(&actor, book.doc);
    // Since its last copy, and in one that never had any.
    actor.set(book.doc, sheet, 41, 0, "después");
    let new = actor.new_document();
    actor.set(new.doc, new.sheets[0].id, 0, 0, "nuevo");
    actor.new_document();

    actor.abandon();
    let list = found(&actor);
    assert_eq!(list.len(), 2, "the one without changes has nothing to offer");
    assert!(actor.call(move |s| s.document_info(book.doc)).is_err(), "nobody has it");
    let of = |path: Option<&str>| list.iter().find(|r| r.path.as_deref() == path).unwrap().key.clone();
    let back = recover(&actor, &of(path.to_str())).unwrap();
    assert_eq!((back.path.as_deref(), back.dirty), (path.to_str(), true));
    let text = |row| actor.cell(back.doc, back.sheets[0].id, row, 0).input;
    assert_eq!((text(40).as_str(), text(41).as_str()), ("antes", "después"));
    let untitled = recover(&actor, &of(None)).unwrap();
    assert_eq!(actor.cell(untitled.doc, untitled.sheets[0].id, 0, 0).input, "nuevo");
}

#[test]
fn copies_are_made_when_the_engine_rests() {
    let dir = scratch_dir("recover-alone");
    let copies = dir.join("recovery");
    let actor = Actor::start_with_recoveries(&copies);
    let info = actor.new_document();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(files(&copies), 0);
    actor.set(info.doc, info.sheets[0].id, 0, 0, "hola");
    let end = Instant::now() + Duration::from_secs(20);
    while files(&copies) < 2 {
        assert!(Instant::now() < end, "no copy");
        std::thread::sleep(Duration::from_millis(50));
    }
    let other = Actor::start_with_recoveries(&copies);
    let back = recover(&other, &found(&other)[0].key).unwrap();
    assert_eq!(other.cell(back.doc, back.sheets[0].id, 0, 0).input, "hola");
}
