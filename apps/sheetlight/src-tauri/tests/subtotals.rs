//! `SUBTOTAL` and `AGGREGATE` with rows that are not seen. The numbers are those of Excel 16 with the
//! same commands: while something is filtered in a sheet, every hidden row of it counts as filtered.

mod common;

use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

const FORMULAS: [&str; 5] = [
    "=SUBTOTAL(9,$D$2:$D$21)",
    "=SUBTOTAL(109,$D$2:$D$21)",
    "=ROUND(AGGREGATE(1,5,$D$2:$D$21),6)",
    "=SUBTOTAL(2,$D$2:$D$50)",
    "=SUBTOTAL(9,Pedidos[Unidades])",
];
const ALL: [f64; 5] = [212.0, 212.0, 10.6, 21.0, 212.0];
const NO_ROW_3: [f64; 5] = [212.0, 198.0, 10.421053, 21.0, 212.0];
const NORTH: [f64; 5] = [102.0, 102.0, 14.571429, 7.0, 102.0];
const NORTH_TABLES: [f64; 5] = [19.0, 19.0, 9.5, 2.0, 19.0];

struct Book {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

fn is(value: &str) -> Option<FilterCriteria> {
    Some(FilterCriteria { values: vec![value.to_string()] })
}

impl Book {
    fn open(path: &Path) -> Book {
        let actor = Actor::start();
        let info = actor.open(path).unwrap();
        Book { doc: info.doc, sheet: info.sheets[0].id, actor }
    }

    /// `Pedidos` in A1:F22, and a number under it, in a row of its own.
    fn new() -> Book {
        let book = Self::open(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/06-tables.xlsx"));
        for (row, formula) in FORMULAS.iter().enumerate() {
            book.actor.set(book.doc, book.sheet, 60 + row as u32, 7, formula);
        }
        book.actor.set(book.doc, book.sheet, 44, 3, "1000");
        book
    }

    fn apply(&self, op: EngineOp) {
        self.actor.apply(self.doc, vec![op]).unwrap();
    }

    fn filter(&self, col: u32, criteria: Option<FilterCriteria>) {
        self.apply(EngineOp::FilterTable { sheet: self.sheet, row: 0, col, criteria });
    }

    fn hide(&self, row: u32) {
        self.apply(EngineOp::SetHidden { sheet: self.sheet, axis: Axis::Row, indices: vec![row], hidden: true });
    }

    fn values(&self) -> [f64; 5] {
        std::array::from_fn(|row| match self.actor.cell(self.doc, self.sheet, 60 + row as u32, 7).value {
            CellValue::Number { value } => value,
            other => panic!("{}: {other:?}", FORMULAS[row]),
        })
    }

    fn saved(&self) -> Book {
        let path = scratch_dir("subtotals").join("libro.xlsx");
        self.actor.save_as(self.doc, &path, SaveFormat::Xlsx);
        Self::open(&path)
    }
}

#[test]
fn what_a_table_hides_does_not_count() {
    let book = Book::new();
    assert_eq!(book.values(), ALL);
    book.hide(2);
    assert_eq!(book.values(), NO_ROW_3);
    book.hide(44);
    assert_eq!(book.values(), NO_ROW_3);
    book.filter(1, is("Norte"));
    assert_eq!(book.values(), NORTH);
    book.filter(2, is("Mesa"));
    assert_eq!(book.values(), NORTH_TABLES);
    assert_eq!(book.saved().values(), NORTH_TABLES);
    book.actor.undo(book.doc);
    assert_eq!(book.values(), NORTH);
    book.actor.redo(book.doc);
    assert_eq!(book.values(), NORTH_TABLES);
    book.filter(2, None);
    assert_eq!(book.values(), NORTH);
    book.filter(1, None);
    assert_eq!(book.values(), ALL);
    book.actor.undo(book.doc);
    book.actor.undo(book.doc);
    book.actor.undo(book.doc);
    book.actor.undo(book.doc);
    assert_eq!(book.values(), NO_ROW_3);
    assert_eq!(book.saved().values(), NO_ROW_3);
}

#[test]
fn nor_what_the_sheet_hides() {
    let book = Book::new();
    let to = |range| book.apply(EngineOp::SetAutoFilter { sheet: book.sheet, range });
    let filter = |col, criteria| book.apply(EngineOp::FilterColumn { sheet: book.sheet, col, criteria });
    to(Some(CellRange { r0: 0, c0: 0, r1: 20, c1: 5 }));
    book.hide(2);
    book.hide(44);
    assert_eq!(book.values(), NO_ROW_3);
    filter(1, is("Norte"));
    filter(2, is("Mesa"));
    assert_eq!(book.values(), NORTH_TABLES);
    // The first row can go: what is filtered does not depend on it.
    book.apply(EngineOp::InsertRows { sheet: book.sheet, index: 0, count: 1 });
    book.actor.undo(book.doc);
    assert_eq!(book.values(), NORTH_TABLES);
    to(None);
    assert_eq!(book.values(), ALL);
    book.actor.undo(book.doc);
    assert_eq!(book.values(), NORTH_TABLES);
}

#[test]
fn a_new_workbook_saves_only_its_filter() {
    let actor = Actor::start();
    let info = actor.new_document();
    let book = Book { doc: info.doc, sheet: info.sheets[0].id, actor };
    for (row, text) in ["n", "1", "2", "3"].into_iter().enumerate() {
        book.actor.set(book.doc, book.sheet, row as u32, 1, text);
    }
    book.actor.set(book.doc, book.sheet, 8, 1, "=SUBTOTAL(9,B2:B4)");
    book.apply(EngineOp::SetAutoFilter { sheet: book.sheet, range: Some(CellRange { r0: 0, c0: 1, r1: 3, c1: 1 }) });
    book.apply(EngineOp::FilterColumn { sheet: book.sheet, col: 1, criteria: is("2") });
    let total = |book: &Book| book.actor.cell(book.doc, book.sheet, 8, 1).display;
    assert_eq!(total(&book), "2");
    let path = scratch_dir("subtotals").join("nuevo.xlsx");
    book.actor.save_as(book.doc, &path, SaveFormat::Xlsx);
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
    for part in ["xl/worksheets/sheet1.xml", "xl/workbook.xml"] {
        let text = std::io::read_to_string(zip.by_name(part).unwrap()).unwrap();
        assert!(!text.contains("A1:A1") && !text.contains("$A$1") && text.matches("_FilterDatabase").count() <= 1, "{text}");
    }
    let again = Book::open(&path);
    assert_eq!(total(&again), "2");
    assert_eq!(again.actor.sheet_info(again.doc, again.sheet).auto_filter.unwrap().range, CellRange { r0: 0, c0: 1, r1: 3, c1: 1 });
}
