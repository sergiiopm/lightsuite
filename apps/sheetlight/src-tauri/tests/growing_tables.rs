//! Typing or pasting right under a table, or right beside it, makes it grow. What is expected here
//! was measured in Excel 16 with the same steps, except the calculated columns, which follow its
//! default options.

mod common;

use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

struct Book {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

fn corpus(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn part(path: &Path, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    std::io::read_to_string(zip.by_name(name).unwrap()).unwrap()
}

/// The place of a cell, from `C4`.
fn at(cell: &str) -> (u32, u32) {
    (cell[1..].parse::<u32>().unwrap() - 1, u32::from(cell.as_bytes()[0] - b'A'))
}

impl Book {
    /// `Tabla` in B3:E6, made as Excel writes it: a formatted column, a calculated one, a rule and a
    /// validation of whole columns, a name, and formulas that use its cells.
    fn table() -> Book {
        let actor = Actor::start();
        let info = actor.open(&corpus("33-growing-table.xlsx")).unwrap();
        Book { doc: info.doc, sheet: info.sheets[0].id, actor }
    }

    fn set(&self, cell: &str, input: &str) {
        let (row, col) = at(cell);
        self.actor.set(self.doc, self.sheet, row, col, input);
    }

    fn paste(&self, cell: &str, text: &str) {
        let (r, c) = at(cell);
        let target = CellRange { r0: r, c0: c, r1: r, c1: c };
        self.actor.apply(self.doc, vec![EngineOp::Paste { sheet: self.sheet, target, source: PasteSource::Text { text: text.into() }, mode: PasteMode::All }]).unwrap();
    }

    fn get(&self, cell: &str) -> CellDetails {
        let (row, col) = at(cell);
        self.actor.cell(self.doc, self.sheet, row, col)
    }

    fn input(&self, cell: &str) -> String {
        self.get(cell).input
    }

    /// How many rows and columns the table has, as formulas see it.
    fn size(&self) -> (f64, f64) {
        let number = |cell| match self.get(cell).value {
            CellValue::Number { value } => value,
            other => panic!("{other:?}"),
        };
        (number("K1"), number("K2"))
    }

    fn save(&self, name: &str) -> PathBuf {
        let path = scratch_dir("growing-tables").join(name);
        self.actor.save_as(self.doc, &path, SaveFormat::Xlsx);
        path
    }
}

/// The table that xlsxwriter makes of `=[@Unidades]*[@Precio]`: Excel reads its formula, the engine does not.
#[test]
fn a_calculated_column_of_another_program_goes_on() {
    let actor = Actor::start();
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/app/files/day.xlsx");
    let info = actor.open(&file).unwrap();
    let book = Book { doc: info.doc, sheet: info.sheets[0].id, actor };
    book.set("C8", "12");
    book.set("D8", "10");
    assert_eq!(book.get("E8").value, CellValue::Number { value: 120.0 });
    assert_eq!(book.input("E8"), "=[@Unidades]*[@Precio]");
}

#[test]
fn a_row_typed_under_it_is_of_the_table() {
    let book = Book::table();
    assert_eq!(book.size(), (3.0, 4.0));
    book.set("B7", "nuevo");
    assert_eq!(book.size(), (4.0, 4.0));
    book.set("C7", "10");
    // Its calculated column, the format of the ones above, and what refers to all its rows.
    assert_eq!(book.input("E7"), "=[@Uds]*[@Precio]");
    assert_eq!(book.get("D7").format.num_fmt, book.get("D6").format.num_fmt);
    assert_ne!(book.get("D7").format.num_fmt.to_lowercase(), "general");
    let formulas: Vec<String> = (20..=27).map(|r| book.input(&format!("J{r}"))).collect();
    assert_eq!(formulas, ["=SUM(C4:C7)", "=SUM(C3:C7)", "=SUM(C2:C6)", "=SUM(C5:C6)", "=SUM(B4:E7)", "=SUM($C$4:$C$7)", "=C6", "=SUM(Tabla[Uds])"]);
    assert_eq!(book.get("J20").value, CellValue::Number { value: 16.0 });
    assert_eq!(book.get("J27").value, CellValue::Number { value: 16.0 });
    let filter = book.actor.sheet_info(book.doc, book.sheet).table_filters[0].range;
    assert_eq!(filter, CellRange { r0: 2, c0: 1, r1: 6, c1: 4 });

    let path = book.save("row.xlsx");
    let table = part(&path, "xl/tables/table1.xml");
    assert_eq!(table.matches("ref=\"B3:E7\"").count(), 2, "{table}");
    let sheet = part(&path, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains("<conditionalFormatting sqref=\"D4:D7\">"), "{sheet}");
    assert!(sheet.contains("sqref=\"C4:C7\""), "{sheet}");
    assert!(part(&path, "xl/workbook.xml").contains("$C$4:$C$7"));

    for _ in 0..2 {
        book.actor.undo(book.doc);
    }
    assert_eq!(book.size(), (3.0, 4.0));
    assert_eq!((book.input("E7"), book.input("J20")), (String::new(), "=SUM(C4:C6)".into()));
    assert_eq!(book.get("D7").format.num_fmt.to_lowercase(), "general");
    book.actor.redo(book.doc);
    assert_eq!((book.size(), book.input("J20")), ((4.0, 4.0), "=SUM(C4:C7)".into()));
}

#[test]
fn several_rows_pasted() {
    let book = Book::table();
    book.paste("B7", "a\t1\t2\nb\t3\t4");
    assert_eq!(book.size(), (5.0, 4.0));
    assert_eq!(book.get("E8").value, CellValue::Number { value: 12.0 });
    // A block that begins inside it, and one that has more columns than it.
    let book = Book::table();
    book.paste("C6", "1\n2\n3");
    assert_eq!(book.size(), (5.0, 4.0));
    let book = Book::table();
    book.paste("B7", "a\t1\t2\t3\t4");
    assert_eq!(book.size(), (3.0, 4.0));
}

#[test]
fn a_new_column_beside_it() {
    let book = Book::table();
    book.set("F4", "5");
    assert_eq!((book.size(), book.input("F3")), ((3.0, 5.0), "Columna1".into()));
    assert_eq!(book.input("J20"), "=SUM(C4:C6)");
    book.set("J28", "=SUM(Tabla[Columna1])");
    assert_eq!(book.get("J28").value, CellValue::Number { value: 5.0 });
    let path = book.save("column.xlsx");
    let table = part(&path, "xl/tables/table1.xml");
    assert!(table.contains("ref=\"B3:F6\"") && table.contains("name=\"Columna1\"") && table.contains("count=\"5\""), "{table}");

    for (typed, name) in [("Nota", "Nota"), ("Uds", "Uds2"), ("2026", "2026")] {
        let book = Book::table();
        book.set("F3", typed);
        assert_eq!(book.size(), (3.0, 5.0));
        assert_eq!(book.get("F3").value, CellValue::Text { value: name.into() });
        let table = part(&book.save("header.xlsx"), "xl/tables/table1.xml");
        assert!(table.contains(&format!("name=\"{name}\"")), "{table}");
    }
}

#[test]
fn a_formula_that_names_the_table_from_its_new_cells() {
    let book = Book::table();
    book.set("C7", "=SUM(C4:C6)");
    assert_eq!((book.size(), book.input("C7")), ((4.0, 4.0), "=SUM(C4:C6)".into()));
    let book = Book::table();
    book.set("F4", "=Tabla[@Uds]*2");
    assert_eq!((book.size(), book.input("F4")), ((3.0, 5.0), "=[@Uds]*2".into()));
    assert_eq!(book.get("F4").value, CellValue::Number { value: 2.0 });
    let book = Book::table();
    book.set("C7", "7");
    book.set("D7", "=Tabla[@Uds]*2");
    assert_eq!(book.get("D7").value, CellValue::Number { value: 14.0 });
    book.actor.undo(book.doc);
    assert_eq!(book.input("D7"), "");
}

#[test]
fn when_it_does_not_grow() {
    for cell in ["B8", "F7", "A4", "G4", "B2", "F2"] {
        let book = Book::table();
        book.set(cell, "1");
        assert_eq!(book.size(), (3.0, 4.0), "{cell}");
    }
    let book = Book::table();
    book.set("B7", "");
    assert_eq!(book.size(), (3.0, 4.0));
    book.actor.apply(book.doc, vec![EngineOp::Merge { sheet: book.sheet, range: CellRange { r0: 6, c0: 1, r1: 6, c1: 2 }, mode: MergeMode::Merge }]).unwrap();
    book.set("B7", "1");
    assert_eq!(book.size(), (3.0, 4.0));
    // With a row of totals it only grows to the side.
    let actor = Actor::start();
    let info = actor.open(&corpus("06-tables.xlsx")).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let range = || actor.sheet_info(doc, sheet).table_filters.iter().find(|f| f.range.c0 == 0).unwrap().range;
    let before = range();
    actor.set(doc, sheet, 22, 0, "x");
    assert_eq!(range(), before);
    actor.set(doc, sheet, 4, 6, "x");
    assert_eq!(range().c1, before.c1 + 1);
}

#[test]
fn cutting_cells_leaves_the_format_of_the_formulas_that_use_them() {
    let book = Book::table();
    let format = || book.get("E4").format.num_fmt;
    assert_eq!(format(), "General");
    let actor = &book.actor;
    let (doc, sheet) = (book.doc, book.sheet);
    let clip_id = actor.call(move |state| state.copy(doc, sheet, CellRange { r0: 3, c0: 1, r1: 5, c1: 2 })).unwrap().clip_id;
    let target = CellRange { r0: 59, c0: 7, r1: 59, c1: 7 };
    actor.apply(book.doc, vec![EngineOp::Paste { sheet: book.sheet, target, source: PasteSource::Internal { clip_id, cut: true }, mode: PasteMode::All }]).unwrap();
    assert_eq!(format(), "General");
    actor.undo(book.doc);
    assert_eq!(format(), "General");
    actor.redo(book.doc);
    assert_eq!(format(), "General");
}

#[test]
fn rows_inserted_after_a_rule_have_it_too() {
    let actor = Actor::start();
    let info = actor.open(&corpus("34-validations.xlsx")).unwrap();
    let book = Book { doc: info.doc, sheet: info.sheets[0].id, actor };
    let rule = |row: u32| {
        let (doc, sheet) = (book.doc, book.sheet);
        book.actor.call(move |state| state.cell_rule(doc, sheet, CellAddress { row, col: 1 })).unwrap().map(|r| r.kind)
    };
    let after = rule(2);
    book.actor.apply(book.doc, vec![EngineOp::InsertRows { sheet: book.sheet, index: 2, count: 2 }]).unwrap();
    assert_eq!((rule(1), rule(2), rule(3), rule(4)), (Some(RuleKind::Whole), Some(RuleKind::Whole), Some(RuleKind::Whole), after));
    let saved = part(&book.save("rows-after-a-rule.xlsx"), "xl/worksheets/sheet1.xml");
    assert!(saved.contains(r#"sqref="B2:B4""#), "{saved}");
}

#[test]
fn columns_inserted_after_a_conditional_format_have_it_too() {
    let book = Book::table();
    let bold = |cell: &str| {
        let (row, col) = at(cell);
        book.actor.drawn(book.doc, book.sheet, row, col).0.bold == Some(true)
    };
    book.set("F4", "5");
    assert!(!bold("F4"));
    book.actor.undo(book.doc);
    book.actor.apply(book.doc, vec![EngineOp::InsertCols { sheet: book.sheet, index: 4, count: 1 }]).unwrap();
    book.set("E4", "5");
    assert!(bold("E4"));
}
