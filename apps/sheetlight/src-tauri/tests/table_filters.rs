//! The filter buttons of the tables of a workbook. The rows and the totals are those of Excel 16
//! with the same commands on the same file.

mod common;

use std::io::Read;
use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

/// `Pedidos` in A1:F22 with its totals, and `Claves` beside it, in L1:M4.
struct Book {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

fn values(list: &[&str]) -> Option<FilterCriteria> {
    Some(FilterCriteria { values: list.iter().map(|v| v.to_string()).collect() })
}

impl Book {
    fn corpus() -> Book {
        Self::open(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/06-tables.xlsx"))
    }

    fn open(path: &Path) -> Book {
        let actor = Actor::start();
        let info = actor.open(path).unwrap();
        Book { doc: info.doc, sheet: info.sheets[0].id, actor }
    }

    fn apply(&self, op: EngineOp) {
        self.actor.apply(self.doc, vec![op]).unwrap();
    }

    fn filter(&self, col: u32, criteria: Option<FilterCriteria>) {
        self.apply(EngineOp::FilterTable { sheet: self.sheet, row: 0, col, criteria });
    }

    fn info(&self) -> SheetInfo {
        self.actor.sheet_info(self.doc, self.sheet)
    }

    /// The rows that are not seen, counted from 1 as in Excel.
    fn hidden(&self) -> Vec<u32> {
        self.info().row_overrides.iter().filter(|o| o.hidden == Some(true)).map(|o| o.index + 1).collect()
    }

    fn save(&self, name: &str) -> PathBuf {
        let path = scratch_dir("table-filters").join(name);
        self.actor.save_as(self.doc, &path, SaveFormat::Xlsx);
        path
    }
}

/// The filter of a table in the file.
fn written(path: &Path, table: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut text = String::new();
    zip.by_name(&format!("xl/tables/{table}.xml")).unwrap().read_to_string(&mut text).unwrap();
    let Some(from) = text.find("<autoFilter") else { return String::new() };
    let rest = &text[from..];
    let open = &rest[..rest.find('>').unwrap() + 1];
    let end = if open.ends_with("/>") { open.len() } else { rest.find("</autoFilter>").unwrap() };
    let at = open.find(" xr:uid").map_or(end, |p| p);
    rest[..at].to_string() + &rest[open.len().min(end)..end]
}

const NORTH: [u32; 13] = [3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 21];

#[test]
fn a_table_is_filtered_by_its_own_buttons() {
    let book = Book::corpus();
    let info = book.info();
    let ranges: Vec<CellRange> = info.table_filters.iter().map(|f| f.range).collect();
    assert_eq!(ranges.len(), 2);
    assert!(ranges.contains(&CellRange { r0: 0, c0: 0, r1: 20, c1: 5 }), "{ranges:?}");
    assert!(ranges.contains(&CellRange { r0: 0, c0: 11, r1: 3, c1: 12 }), "{ranges:?}");

    let (doc, sheet) = (book.doc, book.sheet);
    let list = book.actor.call(move |s| s.filter_values(doc, sheet, Some(0), 1, 10)).unwrap();
    assert_eq!(list.iter().map(|v| (v.value.as_str(), v.count)).collect::<Vec<_>>(), [("Este", 6), ("Norte", 7), ("Sur", 7)]);

    book.filter(1, values(&["Norte"]));
    assert_eq!(book.hidden(), NORTH);
    let total = book.actor.cell(doc, sheet, 21, 5);
    assert!(matches!(total.value, CellValue::Number { value } if (value - 5672.7).abs() < 1e-6), "{total:?}");

    // The last one decides over the rows that both have.
    book.filter(11, values(&["b"]));
    assert_eq!(book.hidden(), [vec![2], NORTH[1..].to_vec()].concat());
    book.filter(1, None);
    assert_eq!(book.hidden(), [0u32; 0]);
    book.actor.undo(doc);
    book.actor.undo(doc);
    assert_eq!(book.hidden(), NORTH);
}

#[test]
fn it_is_kept_in_the_file_and_comes_back() {
    let book = Book::corpus();
    book.filter(1, values(&["Norte"]));
    let path = book.save("filtrada.xlsx");
    let again = Book::open(&path);
    assert_eq!(again.hidden(), NORTH);
    let filtered = |book: &Book| book.info().table_filters.iter().map(|f| f.filtered_cols.clone()).filter(|c| !c.is_empty()).collect::<Vec<_>>();
    assert_eq!(filtered(&again), [[1]]);
    // What is done to a range is done to the rows in sight, as in a list of the sheet.
    let range = CellRange { r0: 1, c0: 3, r1: 6, c1: 3 };
    again.apply(EngineOp::Clear { sheet: again.sheet, ranges: vec![range], what: ClearWhat::Contents });
    let units: Vec<String> = (1..7).map(|row| again.actor.cell(again.doc, again.sheet, row, 3).input).collect();
    assert_eq!(units, ["", "14", "8", "", "13", "7"]);

    again.filter(1, None);
    assert_eq!(again.hidden(), [0u32; 0]);
    let tables = [1, 2].map(|n| written(&again.save("entera.xlsx"), &format!("table{n}")));
    assert!(tables.iter().all(|t| !t.contains("filterColumn")), "{tables:?}");
}

#[test]
fn it_goes_with_its_rows_and_columns() {
    let book = Book::corpus();
    let sheet = book.sheet;
    book.filter(1, values(&["Norte"]));
    // Before the totals, and in the middle of its columns.
    book.apply(EngineOp::InsertRows { sheet, index: 21, count: 1 });
    book.apply(EngineOp::InsertCols { sheet, index: 1, count: 1 });
    let find = |book: &Book| book.info().table_filters.iter().find(|f| f.range.c0 == 0).cloned().unwrap();
    let filter = find(&book);
    assert_eq!((filter.range, filter.filtered_cols), (CellRange { r0: 0, c0: 0, r1: 21, c1: 6 }, vec![2]));
    let path = book.save("movida.xlsx");
    let text = [1, 2].map(|n| written(&path, &format!("table{n}"))).concat();
    assert!(text.contains(r#"ref="A1:G22""#) && text.contains(r#"<filterColumn colId="2"><filters><filter val="Norte"/></filters>"#), "{text}");
    assert_eq!(find(&Book::open(&path)).filtered_cols, [2]);

    book.apply(EngineOp::DeleteRows { sheet, index: 0, count: 1 });
    assert!(book.info().table_filters.is_empty());
}

#[test]
fn the_buttons_are_put_and_removed() {
    let book = Book::corpus();
    let sheet = book.sheet;
    book.filter(1, values(&["Norte"]));
    let set = |on| book.apply(EngineOp::SetTableFilter { sheet, row: 5, col: 2, on });
    set(false);
    assert_eq!(book.hidden(), [0u32; 0]);
    assert_eq!((book.info().table_filters.len(), book.info().tables.len()), (1, 2));
    let path = book.save("sin-botones.xlsx");
    let both = |path: &Path| [1, 2].map(|n| written(path, &format!("table{n}"))).iter().filter(|t| !t.is_empty()).count();
    assert_eq!(both(&path), 1);
    let again = Book::open(&path);
    again.apply(EngineOp::SetTableFilter { sheet: again.sheet, row: 21, col: 0, on: true });
    let path = again.save("con-botones.xlsx");
    assert_eq!(both(&path), 2);
    assert!(Book::open(&path).info().table_filters.iter().any(|f| f.range == CellRange { r0: 0, c0: 0, r1: 20, c1: 5 }));
    let outside = again.actor.apply(again.doc, vec![EngineOp::SetTableFilter { sheet: again.sheet, row: 30, col: 0, on: true }]);
    assert!(outside.is_err());
}
