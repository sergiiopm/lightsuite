//! Whole rows and columns, and blocks that are repeated.

mod common;

use common::actor::Actor;
use sheetlight_lib::engine::types::*;

const ROW: CellRange = CellRange { r0: 0, c0: 0, r1: 0, c1: MAX_COLS - 1 };
const COLUMN: CellRange = CellRange { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: 0 };

struct Book {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

impl Book {
    fn new(cells: impl Iterator<Item = (u32, u32)>) -> Book {
        let actor = Actor::start();
        let info = actor.new_document();
        let book = Book { doc: info.doc, sheet: info.sheets[0].id, actor };
        cells.for_each(|(row, col)| _ = book.actor.set(book.doc, book.sheet, row, col, "x"));
        book
    }

    fn paste(&self, from: CellRange, target: CellRange) -> EngineResult<ApplyResult> {
        let (doc, sheet) = (self.doc, self.sheet);
        let clip_id = self.actor.call(move |s| s.copy(doc, sheet, from)).unwrap().clip_id;
        let source = PasteSource::Internal { clip_id, cut: false };
        self.actor.apply(doc, vec![EngineOp::Paste { sheet, target, source, mode: PasteMode::All }])
    }

    fn full(&self, row: u32, col: u32) -> bool {
        self.actor.cell(self.doc, self.sheet, row, col).value != CellValue::Empty
    }
}

/// Eight columns fit an exact number of times in a row, and used to be repeated to its end.
#[test]
fn a_whole_row_goes_once_on_another() {
    let book = Book::new((0..8).map(|c| (0, c)));
    assert_eq!(book.paste(ROW, CellRange { r0: 4, r1: 6, ..ROW }).unwrap().affected, 24);
    assert_eq!([book.full(4, 7), book.full(4, 8), book.full(6, 7), book.full(7, 0)], [true, false, true, false]);
}

#[test]
fn a_whole_column_goes_once_on_another() {
    let book = Book::new((0..128).map(|r| (r, 0)));
    assert_eq!(book.paste(COLUMN, CellRange { c0: 3, c1: 3, ..COLUMN }).unwrap().affected, 128);
    assert_eq!([book.full(127, 3), book.full(128, 3)], [true, false]);
}

#[test]
fn a_cell_goes_to_all_the_selected_ones_or_to_none() {
    let book = Book::new([(0, 0)].into_iter());
    let one = CellRange { r0: 0, c0: 0, r1: 0, c1: 0 };
    book.paste(one, CellRange { r0: 0, c0: 1, r1: 14_999, c1: 1 }).unwrap();
    assert_eq!([book.full(14_999, 1), book.full(15_000, 1)], [true, false]);
    assert_eq!(book.paste(one, CellRange { c0: 2, c1: 2, ..COLUMN }).unwrap_err().code, EngineErrorCode::TooLarge);
    assert!(!book.full(0, 2));
}
