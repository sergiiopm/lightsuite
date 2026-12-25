//! The pictures of a workbook: where they are, what they show, and that they go where the file says.

mod common;

use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn corpus() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/09-images-shapes.xlsx")
}

fn open(actor: &Actor, path: &Path) -> (DocumentId, SheetId, Vec<PictureSpec>) {
    let info = actor.open(path).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    (doc, sheet, pictures(actor, doc, sheet))
}

fn pictures(actor: &Actor, doc: DocumentId, sheet: SheetId) -> Vec<PictureSpec> {
    actor.call(move |s| s.pictures(doc, sheet)).unwrap()
}

#[test]
fn they_are_given_with_their_place_and_their_bytes() {
    let actor = Actor::start();
    let (doc, _, list) = open(&actor, &corpus());
    assert_eq!(list.len(), 2);
    let first = &list[0];
    assert_eq!((first.anchor.from.row, first.anchor.from.col, first.anchor.to.row, first.anchor.to.col), (2, 1, 7, 3));
    assert_eq!((first.crop, first.rotation, first.size), ([0.11111, 0.0, 0.0, 0.0], 0.0, None));
    assert_eq!(first.description, "Un rectángulo amarillo");
    assert_eq!(list[1].rotation, 15.0);
    let part = first.part.clone();
    let bytes = actor.call(move |s| s.picture(doc, &part)).unwrap();
    assert!(bytes.starts_with(b"\x89PNG"));
    // Only what is a picture of the document.
    assert!(actor.call(move |s| s.picture(doc, "xl/workbook.xml")).is_err());
}

#[test]
fn they_move_with_the_cells_as_in_the_file() {
    let edits = |sheet| {
        [
            EngineOp::InsertRows { sheet, index: 0, count: 2 },
            EngineOp::InsertRows { sheet, index: 4, count: 1 },
            EngineOp::DeleteRows { sheet, index: 2, count: 3 },
            EngineOp::DeleteRows { sheet, index: 6, count: 6 },
            EngineOp::InsertCols { sheet, index: 2, count: 1 },
            EngineOp::DeleteCols { sheet, index: 1, count: 1 },
        ]
    };
    for at in 0..edits(1).len() {
        let actor = Actor::start();
        let (doc, sheet, before) = open(&actor, &corpus());
        actor.apply(doc, vec![edits(sheet)[at].clone()]).unwrap();
        let path = scratch_dir("pictures").join(format!("{at}.xlsx"));
        actor.save_as(doc, &path, SaveFormat::Xlsx);
        let now = pictures(&actor, doc, sheet);
        assert_eq!(now, open(&actor, &path).2, "edit {at}");
        // They move but do not grow: a column inside of them changes nothing.
        assert_eq!(now == before, at == 4, "edit {at}");
        actor.undo(doc);
        assert_eq!(pictures(&actor, doc, sheet), before);
    }
}
