//! Data bars and icons against the ones that Excel draws. `marks.json` has what Excel did with
//! `35-bars-icons.xlsx` (`qa.ps1 marks`): `bars` and `icons`, and in `old` the same bars in a file
//! without the extensions of Excel 2010.

mod common;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use common::actor::{scratch_dir, Actor};
use common::parse_a1;
use serde::Deserialize;
use sheetlight_lib::engine::types::*;

#[derive(Deserialize)]
struct Bar {
    cell: String,
    from: Option<f64>,
    to: Option<f64>,
    axis: Option<f64>,
    negative: Option<bool>,
}

#[derive(Deserialize)]
struct Icon {
    cell: String,
    icon: Option<(String, u32)>,
}

#[derive(Deserialize)]
struct Marks {
    bars: Vec<Bar>,
    old: Vec<Bar>,
    icons: Vec<Icon>,
}

fn measured() -> Marks {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/corpus/marks.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn file() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus/35-bars-icons.xlsx")
}

/// The file with the sheets changed.
fn edited(name: &str, change: impl Fn(String) -> String) -> PathBuf {
    let path = scratch_dir("marks").join(name);
    let mut from = zip::ZipArchive::new(std::fs::File::open(file()).unwrap()).unwrap();
    let mut to = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    for i in 0..from.len() {
        let mut part = from.by_index(i).unwrap();
        let name = part.name().to_string();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut part, &mut data).unwrap();
        if name.starts_with("xl/worksheets/sheet") {
            data = change(String::from_utf8(data).unwrap()).into_bytes();
        }
        to.start_file(name, zip::write::FileOptions::default()).unwrap();
        std::io::Write::write_all(&mut to, &data).unwrap();
    }
    to.finish().unwrap();
    path
}

fn without_extensions(mut text: String) -> String {
    while let Some(start) = text.find("<extLst>") {
        let end = start + text[start..].find("</extLst>").unwrap() + "</extLst>".len();
        text.replace_range(start..end, "");
    }
    text
}

struct Book {
    actor: Actor,
    doc: DocumentId,
    /// Bars, icons, and rules together.
    sheets: [SheetId; 3],
}

impl Book {
    fn open(path: &Path) -> Book {
        let actor = Actor::start();
        let info = actor.open(path).unwrap();
        Book { doc: info.doc, sheets: ["Barras", "Iconos", "Juntas"].map(|name| info.sheets.iter().find(|s| s.name == name).unwrap().id), actor }
    }

    fn mark(&self, sheet: usize, cell: &str) -> CellMark {
        let at = parse_a1(cell);
        self.actor.drawn(self.doc, self.sheets[sheet], at.row, at.col).1.unwrap_or_default()
    }

    fn bar(&self, sheet: usize, cell: &str) -> Option<CellBar> {
        self.mark(sheet, cell).bar
    }
}

fn check_bars(book: &Book, bars: &[Bar]) {
    let mut wrong = BTreeMap::new();
    let near = |a: Option<f64>, b: Option<f64>| match (a, b) {
        // The axis takes a little of the bar, and it is measured on a page.
        (Some(a), Some(b)) => (a - b).abs() < 0.004,
        (a, b) => a == b,
    };
    for want in bars {
        let got = book.bar(0, &want.cell);
        let drawn = got.as_ref().filter(|b| b.to > b.from);
        let color = |negative: bool| if negative { "#00ff00" } else { "#ff0000" };
        let same = near(drawn.map(|b| b.from), want.from)
            && near(drawn.map(|b| b.to), want.to)
            && near(got.as_ref().and_then(|b| b.axis), want.axis)
            && drawn.zip(want.negative).is_none_or(|(b, negative)| b.color == color(negative));
        if !same {
            wrong.insert(want.cell.clone(), format!("{:?}-{:?} axis {:?} negative {:?}, got {got:?}", want.from, want.to, want.axis, want.negative));
        }
    }
    assert!(wrong.is_empty(), "{} of {}: {wrong:#?}", wrong.len(), bars.len());
}

#[test]
fn bars_are_where_excel_draws_them() {
    check_bars(&Book::open(&file()), &measured().bars);
}

#[test]
fn bars_of_excel_2007() {
    let book = Book::open(&edited("old.xlsx", without_extensions));
    check_bars(&book, &measured().old);
    assert!(book.bar(0, "B6").unwrap().gradient);
}

#[test]
fn icons_are_those_of_excel() {
    let book = Book::open(&file());
    for want in measured().icons {
        let got = book.mark(1, &want.cell).icon.map(|i| (i.set, i.index));
        assert_eq!(got, want.icon, "{}", want.cell);
    }
}

#[test]
fn rules_together() {
    // 10 to 14 in each column of the last sheet.
    let book = Book::open(&file());
    let has = |cell: &str| {
        let mark = book.mark(2, cell);
        (mark.bar.is_some(), mark.icon.is_some())
    };
    // A rule above, for more than 12, that stops the ones that follow it.
    assert_eq!((has("A4"), has("A5")), ((false, true), (false, false)));
    assert_eq!((has("B4"), has("B5")), ((true, false), (false, false)));
    // It has no format of its own: the cell stays as it was.
    let at = parse_a1("A5");
    assert_eq!(book.actor.drawn(book.doc, book.sheets[2], at.row, at.col).0, CellStyle::default());
    // One that does not.
    assert_eq!(has("C5"), (true, false));
    // Of two bars, the one with more priority.
    assert_eq!(book.bar(2, "D6").unwrap().color, "#ff0000");
    // The number hidden, also where the bar has no length.
    assert!(book.bar(2, "E2").unwrap().hide_value && book.bar(2, "E6").unwrap().hide_value);
    assert!(book.mark(2, "F2").icon.unwrap().hide_value);
    assert!(!book.bar(2, "D6").unwrap().hide_value);
}

#[test]
fn colors_and_borders() {
    let old = r#"<x14:dataBar minLength="0" maxLength="100" gradient="0">"#;
    let border = r#"<x14:borderColor rgb="FF010203"/>"#;
    let path = edited("borders.xlsx", |text| {
        let text = text.replace(old, r#"<x14:dataBar minLength="0" maxLength="100" border="1" negativeBarBorderColorSameAsPositive="0">"#);
        text.replace("<x14:negativeFillColor", &format!("{border}<x14:negativeFillColor")).replace("<x14:axisColor", r#"<x14:negativeBorderColor rgb="FF040506"/><x14:axisColor"#)
    });
    let book = Book::open(&path);
    // -5 and 10.
    let (low, high) = (book.bar(0, "B8").unwrap(), book.bar(0, "B12").unwrap());
    assert_eq!((low.border.as_deref(), high.border.as_deref()), (Some("#040506"), Some("#010203")));
    assert!(low.gradient && low.leftwards && !high.leftwards);
    assert_eq!(low.axis_color, "#0000ff");
}

#[test]
fn bars_follow_the_values() {
    let book = Book::open(&file());
    let sheet = book.sheets[0];
    assert_eq!(book.bar(0, "B5").unwrap().to, 0.5);
    let done = book.actor.set(book.doc, sheet, 5, 1, "20");
    assert_eq!(book.bar(0, "B5").unwrap().to, 0.25);
    // The whole sheet is told to be read again, because the bars of other cells change.
    assert!(done.dirty);
    assert!(book.actor.take_events().iter().any(|e| matches!(e, EngineEvent::SheetData { sheet: s, .. } if *s == sheet)));
    book.actor.undo(book.doc);
    assert_eq!(book.bar(0, "B5").unwrap().to, 0.5);
    book.actor.redo(book.doc);
    assert_eq!(book.bar(0, "B5").unwrap().to, 0.25);
    // And they move with their cells.
    book.actor.apply(book.doc, vec![EngineOp::InsertRows { sheet, index: 0, count: 3 }]).unwrap();
    assert_eq!(book.bar(0, "B8").unwrap().to, 0.25);
}
