//! Formulas that name a table, copied, dragged and sorted. The results are those of Excel 16.

mod common;

use std::io::Read;
use std::path::PathBuf;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn at(row: u32, col: u32) -> CellRange {
    CellRange { r0: row, c0: col, r1: row, c1: col }
}

struct Book {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

impl Book {
    /// `Pedidos` in A1:F22, with `Unidades` in D, `Precio` in E and `Importe` in F, and its totals.
    fn open() -> Book {
        let actor = Actor::start();
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/06-tables.xlsx");
        let info = actor.open(&path).unwrap();
        Book { doc: info.doc, sheet: info.sheets[0].id, actor }
    }

    fn copy(&self, from: CellRange, sheet: SheetId, to: CellRange, mode: PasteMode) {
        let (doc, own) = (self.doc, self.sheet);
        let clip_id = self.actor.call(move |state| state.copy(doc, own, from)).unwrap().clip_id;
        let source = PasteSource::Internal { clip_id, cut: false };
        self.actor.apply(self.doc, vec![EngineOp::Paste { sheet, target: to, source, mode }]).unwrap();
    }

    fn value(&self, row: u32, col: u32) -> CellValue {
        self.actor.cell(self.doc, self.sheet, row, col).value
    }

    /// The formulas of a sheet in the file, by cell.
    fn saved(&self, part: &str) -> impl Fn(&str) -> String {
        let path = scratch_dir("copied-tables").join("libro.xlsx");
        self.actor.save_as(self.doc, &path, SaveFormat::Xlsx);
        let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
        let mut text = String::new();
        zip.by_name(part).unwrap().read_to_string(&mut text).unwrap();
        move |cell| {
            let rest = &text[text.find(&format!("<c r=\"{cell}\"")).unwrap_or_else(|| panic!("no {cell}"))..];
            let rest = &rest[..rest.find("</c>").unwrap()];
            rest.split("<f>").nth(1).unwrap_or_else(|| panic!("{rest}")).split("</f>").next().unwrap().to_string()
        }
    }
}

const SHEET: &str = "xl/worksheets/sheet1.xml";

#[test]
fn a_copy_names_the_table_too() {
    let book = Book::open();
    book.actor.set(book.doc, book.sheet, 1, 7, "=Pedidos[[#This Row],[Precio]]*2");
    book.copy(at(1, 9), book.sheet, at(9, 9), PasteMode::All);
    book.copy(at(1, 7), book.sheet, at(4, 7), PasteMode::All);
    book.copy(at(1, 7), book.sheet, at(5, 8), PasteMode::All);
    book.copy(at(1, 7), book.sheet, at(6, 7), PasteMode::Transpose);
    book.copy(at(1, 7), book.sheet, at(40, 7), PasteMode::Formulas);
    assert_eq!(book.value(9, 9), book.value(1, 9));
    let price = |row| match book.value(row, 4) {
        CellValue::Number { value } => value,
        other => panic!("{other:?}"),
    };
    assert_eq!(book.value(4, 7), CellValue::Number { value: price(4) * 2.0 });
    assert_eq!(book.value(5, 8), CellValue::Number { value: price(5) * 2.0 });
    assert_eq!(book.value(6, 7), CellValue::Number { value: price(6) * 2.0 });
    assert_eq!(book.value(40, 7), CellValue::Error { value: "#VALUE!".into() });
    let formula = book.saved(SHEET);
    assert_eq!(formula("J10"), "SUM(Pedidos[Importe])");
    for cell in ["H5", "I6", "H7", "H41"] {
        assert_eq!(formula(cell), "Pedidos[[#This Row],[Precio]]*2", "{cell}");
    }
}

#[test]
fn a_copy_in_another_sheet_looks_at_the_table() {
    let book = Book::open();
    book.actor.apply(book.doc, vec![EngineOp::AddSheet { name: Some("Otra".into()), index: None }]).unwrap();
    let other = book.actor.info(book.doc).sheets.iter().find(|s| s.name == "Otra").unwrap().id;
    book.copy(at(1, 9), other, at(0, 0), PasteMode::All);
    assert_eq!(book.actor.cell(book.doc, other, 0, 0).value, book.value(1, 9));
    book.actor.undo(book.doc);
    assert_eq!(book.actor.cell(book.doc, other, 0, 0).value, CellValue::Empty);
    book.actor.redo(book.doc);
    assert_eq!(book.actor.cell(book.doc, other, 0, 0).value, book.value(1, 9));
}

#[test]
fn dragging_to_the_side_goes_on_to_the_next_columns() {
    let book = Book::open();
    book.actor.set(book.doc, book.sheet, 40, 0, "=SUM(Pedidos[Unidades])");
    book.actor.set(book.doc, book.sheet, 41, 0, "=SUM(Pedidos[[#All],[Precio]])");
    book.actor.set(book.doc, book.sheet, 42, 0, "=SUM(Pedidos[[Unidades]:[Precio]])");
    for row in 40..43 {
        let target = CellRange { r0: row, c0: 0, r1: row, c1: 2 };
        book.actor.apply(book.doc, vec![EngineOp::Fill { sheet: book.sheet, source: at(row, 0), target, copy: false }]).unwrap();
    }
    assert_eq!(book.value(40, 2), book.value(1, 9));
    let formula = book.saved(SHEET);
    assert_eq!([formula("B41"), formula("C41")], ["SUM(Pedidos[Precio])", "SUM(Pedidos[Importe])"]);
    assert_eq!(formula("B42"), "SUM(Pedidos[[#All],[Importe]])");
    assert_eq!(formula("C43"), "SUM(Pedidos[[Unidades]:[Precio]])");
}

#[test]
fn a_copy_of_a_sheet_says_that_it_has_no_slicers() {
    let actor = Actor::start();
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/13-slicers.xlsx");
    let info = actor.open(&path).unwrap();
    let lost = |sheet: SheetId| actor.apply(info.doc, vec![EngineOp::DuplicateSheet { sheet }]).unwrap().lost;
    let said: Vec<_> = info.sheets.iter().map(|s| lost(s.id)).collect();
    assert!(said.iter().all(|l| *l == [FidelityFeature::Slicers]), "{said:?}");
    let copy = actor.info(info.doc).sheets.iter().find(|s| info.sheets.iter().all(|o| o.id != s.id)).unwrap().id;
    assert!(lost(copy).is_empty());
}

#[test]
fn sorting_keeps_the_names() {
    let book = Book::open();
    let range = CellRange { r0: 0, c0: 0, r1: 20, c1: 5 };
    let keys = vec![SortKey { col: 3, ascending: true }];
    book.actor.apply(book.doc, vec![EngineOp::Sort { sheet: book.sheet, range, keys, has_header: true }]).unwrap();
    let formula = book.saved(SHEET);
    for row in 2..=21 {
        assert_eq!(formula(&format!("F{row}")), "Pedidos[[#This Row],[Unidades]]*Pedidos[[#This Row],[Precio]]");
    }
}
