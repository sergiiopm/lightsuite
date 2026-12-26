//! S4 of the review: with a filter on, what is done to a range is done to the rows in sight.
//! The results are those of Excel 16 with the same list and the same commands.

mod common;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

/// `R`, `N` and eight records: `b` 1, `a` 2, `b` 3… filtered by `b`, so that 1, 3, 5 and 7 are seen.
struct List {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

impl List {
    fn workbook() -> List {
        let actor = Actor::start();
        let info = actor.new_document();
        let list = List { doc: info.doc, sheet: info.sheets[0].id, actor };
        let mut cells = vec![(0, 0, "R".to_string()), (0, 1, "N".to_string())];
        for i in 1..=8u32 {
            cells.push((i, 0, if i % 2 == 1 { "b" } else { "a" }.to_string()));
            cells.push((i, 1, i.to_string()));
        }
        let cells = cells.into_iter().map(|(row, col, input)| CellInput { row, col, input, num_fmt: None, typed: None }).collect();
        list.apply(vec![EngineOp::SetCells { sheet: list.sheet, cells }]);
        list.filtered()
    }

    fn csv() -> List {
        let path = scratch_dir("filtered-csv").join("lista.csv");
        std::fs::write(&path, "R;N\r\nb;1\r\na;2\r\nb;3\r\na;4\r\nb;5\r\na;6\r\nb;7\r\na;8\r\n").unwrap();
        let actor = Actor::start();
        let info = actor.open(&path).unwrap();
        actor.wait_loaded(info.doc, std::time::Duration::from_secs(20));
        List { doc: info.doc, sheet: info.sheets[0].id, actor }.filtered()
    }

    fn filtered(self) -> List {
        let sheet = self.sheet;
        let range = Some(CellRange { r0: 0, c0: 0, r1: 8, c1: 1 });
        let criteria = Some(FilterCriteria { values: vec!["b".into()] });
        self.apply(vec![EngineOp::SetAutoFilter { sheet, range }, EngineOp::FilterColumn { sheet, col: 0, criteria }]);
        self
    }

    fn apply(&self, ops: Vec<EngineOp>) {
        self.actor.apply(self.doc, ops).unwrap();
    }

    /// Column B under the header, as far as row 10.
    fn numbers(&self) -> Vec<String> {
        (1..10).map(|row| self.actor.cell(self.doc, self.sheet, row, 1).input).collect()
    }

    fn check(&self, expected: &str) {
        assert_eq!(self.numbers().iter().map(|v| if v.is_empty() { "-" } else { v }).collect::<Vec<_>>().join(" "), expected);
    }
}

fn b(r0: u32, r1: u32) -> CellRange {
    CellRange { r0, c0: 1, r1, c1: 1 }
}

fn both() -> [List; 2] {
    [List::workbook(), List::csv()]
}

#[test]
fn clearing_leaves_the_hidden_rows() {
    for list in both() {
        let sheet = list.sheet;
        list.apply(vec![EngineOp::Clear { sheet, ranges: vec![b(1, 7)], what: ClearWhat::Contents }]);
        list.check("- 2 - 4 - 6 - 8 -");
        list.actor.undo(list.doc);
        list.check("1 2 3 4 5 6 7 8 -");
        list.apply(vec![EngineOp::Clear { sheet, ranges: vec![b(0, MAX_ROWS - 1)], what: ClearWhat::All }]);
        list.check("- 2 - 4 - 6 - 8 -");
    }
}

#[test]
fn deleting_rows_leaves_the_hidden_ones() {
    for list in both() {
        list.apply(vec![EngineOp::DeleteRows { sheet: list.sheet, index: 1, count: 7 }]);
        list.check("2 4 6 8 - - - - -");
        list.actor.undo(list.doc);
        list.check("1 2 3 4 5 6 7 8 -");
        list.actor.redo(list.doc);
        list.check("2 4 6 8 - - - - -");
    }
}

#[test]
fn filling_and_typing_in_a_selection_skip_the_hidden_rows() {
    for list in both() {
        let sheet = list.sheet;
        list.apply(vec![EngineOp::Fill { sheet, source: b(1, 1), target: b(1, 7), copy: false }]);
        list.check("1 2 1 4 1 6 1 8 -");
        list.actor.undo(list.doc);
        let cells = (1..=7).map(|row| CellInput { row, col: 1, input: "9".into(), num_fmt: None, typed: None }).collect();
        list.apply(vec![EngineOp::SetCells { sheet, cells }]);
        list.check("9 2 9 4 9 6 9 8 -");
    }
}

#[test]
fn copying_takes_only_what_is_seen_and_pasting_one_cell_goes_only_there() {
    for list in both() {
        let (doc, sheet) = (list.doc, list.sheet);
        list.actor.set(doc, sheet, 3, 2, "=B4*10");
        let copy = |range: CellRange| list.actor.call(move |s| s.copy(doc, sheet, range)).unwrap();
        let clip = copy(CellRange { r0: 1, c0: 1, r1: 5, c1: 2 });
        assert_eq!(clip.text, "1\t\r\n3\t30\r\n5\t\r\n");
        let paste = |clip: &ClipboardData, target: CellRange| {
            list.apply(vec![EngineOp::Paste { sheet, target, source: PasteSource::Internal { clip_id: clip.clip_id, cut: false }, mode: PasteMode::All }]);
        };
        paste(&clip, CellRange { r0: 11, c0: 4, r1: 11, c1: 4 });
        let input = |row: u32, col: u32| list.actor.cell(doc, sheet, row, col).input;
        assert_eq!([input(11, 4), input(12, 4), input(13, 4), input(14, 4)], ["1", "3", "5", ""]);
        // The formula was in the second of the copied rows, and looks at the cell on its left.
        assert_eq!(input(12, 5), "=E13*10");
        paste(&copy(b(7, 7)), b(1, 5));
        list.check("7 2 7 4 7 6 7 8 -");
        // Several rows are pasted together, over the hidden ones too, as Excel does.
        list.actor.set(doc, sheet, 20, 1, "101");
        list.actor.set(doc, sheet, 21, 1, "102");
        paste(&copy(b(20, 21)), b(3, 3));
        list.check("7 2 101 102 7 6 7 8 -");
    }
}

#[test]
fn a_cut_moves_everything() {
    let list = List::workbook();
    let (doc, sheet) = (list.doc, list.sheet);
    let clip = list.actor.call(move |s| s.copy(doc, sheet, b(1, 5))).unwrap();
    let target = CellRange { r0: 11, c0: 1, r1: 11, c1: 1 };
    list.apply(vec![EngineOp::Paste { sheet, target, source: PasteSource::Internal { clip_id: clip.clip_id, cut: true }, mode: PasteMode::All }]);
    list.check("- - - - - 6 7 8 -");
    assert_eq!((11..16).map(|r| list.actor.cell(doc, sheet, r, 1).input).collect::<String>(), "12345");
}

#[test]
fn formats_replacing_and_heights_skip_the_hidden_rows() {
    let list = List::workbook();
    let (doc, sheet) = (list.doc, list.sheet);
    let patch = StylePatch { bold: Some(true), ..StylePatch::default() };
    list.apply(vec![EngineOp::SetStyle { sheet, ranges: vec![b(1, 7)], patch }]);
    let bold: Vec<bool> = (1..8).map(|r| list.actor.cell(doc, sheet, r, 1).format.style.bold == Some(true)).collect();
    assert_eq!(bold, [true, false, true, false, true, false, true]);
    let query = |text: &str| FindQuery { text: text.into(), sheet: Some(sheet), limit: 100, ..serde_json::from_str(r#"{"text":"","matchCase":false,"wholeCell":true,"lookIn":"formulas","byColumns":false,"limit":10}"#).unwrap() };
    for text in ["1", "2"] {
        list.apply(vec![EngineOp::Replace { query: query(text), replacement: "x".into(), all: true, at: None }]);
    }
    list.check("x 2 3 4 5 6 7 8 -");
    list.apply(vec![EngineOp::SetRowHeights { sheet, rows: (1..8).collect(), size: Some(40.0) }]);
    let info = list.actor.sheet_info(doc, sheet);
    let tall = |row: u32| info.row_overrides.iter().any(|o| o.index == row && o.size == Some(40.0));
    assert!(tall(1) && !tall(2) && tall(3));
}

#[test]
fn cells_of_a_filtered_list_are_not_shifted() {
    for list in both() {
        let op = EngineOp::InsertCells { sheet: list.sheet, range: b(1, 5), shift: ShiftDir::Down };
        assert_eq!(list.actor.apply(list.doc, vec![op]).unwrap_err().code, EngineErrorCode::InvalidOp);
        list.check("1 2 3 4 5 6 7 8 -");
    }
}

#[test]
fn a_cut_in_a_csv_moves_the_cells() {
    let list = List::csv();
    let (doc, sheet) = (list.doc, list.sheet);
    let clip = list.actor.call(move |s| s.copy(doc, sheet, b(1, 5))).unwrap();
    let target = CellRange { r0: 11, c0: 1, r1: 11, c1: 1 };
    list.apply(vec![EngineOp::Paste { sheet, target, source: PasteSource::Internal { clip_id: clip.clip_id, cut: true }, mode: PasteMode::All }]);
    list.check("- - - - - 6 7 8 -");
}

/// Rows hidden by hand are like the others.
#[test]
fn rows_hidden_by_hand_are_changed_too() {
    let list = List::workbook();
    let sheet = list.sheet;
    list.apply(vec![EngineOp::SetAutoFilter { sheet, range: None }, EngineOp::SetHidden { sheet, axis: Axis::Row, indices: vec![2], hidden: true }]);
    list.apply(vec![EngineOp::Clear { sheet, ranges: vec![b(1, 3)], what: ClearWhat::Contents }]);
    list.check("- - - 4 5 6 7 8 -");
}
