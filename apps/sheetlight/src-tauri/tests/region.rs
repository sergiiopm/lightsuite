//! What the cells show when the region changes.

mod common;

use common::actor::{scratch_dir, Actor};
use sheetlight_lib::engine::types::*;

fn region(decimal: &str, thousands: &str, date_order: DateOrder, date_separator: &str) -> Region {
    Region { decimal: decimal.into(), thousands: thousands.into(), date_order, date_separator: date_separator.into(), ..Region::default() }
}

fn change(actor: &Actor, region: Region) {
    actor.call(move |s| s.set_region(&region)).unwrap();
}

fn put(actor: &Actor, doc: DocumentId, sheet: SheetId, row: u32, input: &str, format: &str) {
    let cells = vec![CellInput { row, col: 0, input: input.into(), num_fmt: Some(format.into()), typed: None }];
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).unwrap();
}

/// The process keeps its last four copies, so tests that copy at once could lose theirs.
static COPYING: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[test]
fn every_open_workbook_follows_the_region() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    for (row, (input, format)) in [("46115", "mm-dd-yy"), ("46115.75", "m/d/yy h:mm"), ("1234567.5", "#,##0.00"), ("46115", "dd/mm/yyyy"), ("0.5", "General")].into_iter().enumerate() {
        put(&actor, doc, sheet, row as u32, input, format);
    }
    let shown = || (0..5).map(|row| actor.cell(doc, sheet, row, 0).display).collect::<Vec<_>>();
    assert_eq!(shown(), ["03/04/2026", "03/04/2026 18:00", "1.234.567,50", "03/04/2026", "0,5"]);
    actor.take_events();
    change(&actor, region(".", ",", DateOrder::Mdy, "/"));
    assert_eq!(shown(), ["4/3/2026", "4/3/2026 18:00", "1,234,567.50", "03/04/2026", "0.5"]);
    assert!(actor.take_events().iter().any(|e| matches!(e, EngineEvent::SheetData { doc: d, .. } if *d == doc)));
    change(&actor, region(",", " ", DateOrder::Ymd, "-"));
    assert_eq!(shown(), ["2026-04-03", "2026-04-03 18:00", "1 234 567,50", "03-04-2026", "0,5"]);
    assert!(actor.call(|s| s.set_region(&region(",", ",", DateOrder::Dmy, "/"))).is_err());
}

#[test]
fn booleans_and_errors_follow_the_language_of_the_functions() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    for (row, input) in ["Todo", "=1=1", "=1/0", "=NA()"].into_iter().enumerate() {
        put(&actor, doc, sheet, row as u32, input, "General");
    }
    let shown = || (1..4).map(|row| actor.cell(doc, sheet, row, 0).display).collect::<Vec<_>>();
    assert_eq!(shown(), ["VERDADERO", "#¡DIV/0!", "#N/D"]);
    actor.apply(doc, vec![EngineOp::SetAutoFilter { sheet, range: Some(CellRange { r0: 0, c0: 0, r1: 3, c1: 0 }) }]).unwrap();
    actor.apply(doc, vec![EngineOp::FilterColumn { sheet, col: 0, criteria: Some(FilterCriteria { values: vec!["#N/D".into()] }) }]).unwrap();
    change(&actor, Region { functions: Some("en".into()), ..region(",", ".", DateOrder::Dmy, "/") });
    assert_eq!(shown(), ["TRUE", "#DIV/0!", "#N/A"]);
    let values = actor.call(move |s| s.filter_values(doc, sheet, Some(0), 0, 100)).unwrap();
    assert_eq!(values.iter().filter(|v| v.selected).map(|v| v.value.as_str()).collect::<Vec<_>>(), ["#N/A"]);
}

#[test]
fn a_csv_and_its_filter_follow_the_region() {
    let actor = Actor::start();
    let path = scratch_dir("region").join("datos.csv");
    std::fs::write(&path, "Fecha;Importe\n03/04/2026;1234,5\n04/04/2026;2\n").unwrap();
    let info = actor.open(&path).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    actor.apply(doc, vec![EngineOp::SetAutoFilter { sheet, range: Some(CellRange { r0: 0, c0: 0, r1: 2, c1: 1 }) }]).unwrap();
    let criteria = Some(FilterCriteria { values: vec![actor.cell(doc, sheet, 1, 0).display] });
    actor.apply(doc, vec![EngineOp::FilterColumn { sheet, col: 0, criteria }]).unwrap();
    change(&actor, region(".", ",", DateOrder::Mdy, "/"));
    assert_eq!(actor.cell(doc, sheet, 1, 0).display, "4/3/2026");
    let values = actor.call(move |s| s.filter_values(doc, sheet, Some(0), 0, 100)).unwrap();
    assert_eq!(values.iter().map(|v| (v.value.as_str(), v.selected)).collect::<Vec<_>>(), [("4/3/2026", true), ("4/4/2026", false)]);
}

#[test]
fn a_paste_says_how_many_formulas_it_could_not_bring() {
    let _turn = COPYING.lock();
    let actor = Actor::start();
    let (one, two) = (actor.new_document(), actor.new_document());
    let (from, to) = (one.sheets[0].id, two.sheets[0].id);
    actor.apply(one.doc, vec![EngineOp::AddSheet { name: Some("Otra".into()), index: None }]).unwrap();
    actor.set(one.doc, from, 0, 0, "=Otra!A1*2");
    actor.set(one.doc, from, 0, 1, "7");
    let doc = one.doc;
    let clip = actor.call(move |s| s.copy(doc, from, CellRange { r0: 0, c0: 0, r1: 0, c1: 1 })).unwrap();
    let paste = |mode| {
        let source = PasteSource::Internal { clip_id: clip.clip_id, cut: false };
        actor.apply(two.doc, vec![EngineOp::Paste { sheet: to, target: CellRange { r0: 0, c0: 0, r1: 0, c1: 0 }, source, mode }]).unwrap().as_values
    };
    assert_eq!((paste(PasteMode::All), paste(PasteMode::Values), paste(PasteMode::Transpose)), (1, 0, 1));
}

#[test]
fn formulas_of_their_own_sheet_are_pasted_as_formulas() {
    let _turn = COPYING.lock();
    let actor = Actor::start();
    let (one, two) = (actor.new_document(), actor.new_document());
    let (from, to, doc) = (one.sheets[0].id, two.sheets[0].id, one.doc);
    for (row, input) in ["=B1*2", "=SUM(B$1:$C2)+LET(x,B1,x+1)", "=SEQUENCE(2)", "", "=Hoja1!B1", "=Nadie"].iter().enumerate() {
        actor.set(doc, from, row as u32, 0, input);
    }
    actor.set(doc, from, 0, 1, "4");
    actor.set(two.doc, to, 10, 2, "5");
    let copy = |r0, r1| actor.call(move |s| s.copy(doc, from, CellRange { r0, c0: 0, r1, c1: 0 })).unwrap().clip_id;
    let paste = |clip_id, row, col, mode| {
        let source = PasteSource::Internal { clip_id, cut: false };
        actor.apply(two.doc, vec![EngineOp::Paste { sheet: to, target: CellRange { r0: row, c0: col, r1: row, c1: col }, source, mode }]).unwrap().as_values
    };
    let cell = |row, col| {
        let cell = actor.cell(two.doc, to, row, col);
        (cell.input, cell.display)
    };
    let is = |input: &str, display: &str| (input.to_string(), display.to_string());
    let whole = copy(0, 5);
    assert_eq!(paste(whole, 10, 1, PasteMode::All), 2);
    assert_eq!(cell(10, 1), is("=C11*2", "10"));
    assert_eq!(cell(11, 1), is("=SUM(C$1:$C12)+LET(x,C11,x+1)", "11"));
    assert_eq!((cell(12, 1).1, cell(13, 1).1), ("1".into(), "2".into()));
    assert_eq!(cell(14, 1), is("4", "4"));
    assert_eq!(cell(15, 1).1, "#¿NOMBRE?");
    // The result of a formula that stays behind.
    assert_eq!(paste(copy(3, 3), 20, 1, PasteMode::All), 0);
    assert_eq!(cell(20, 1), is("2", "2"));
    assert_eq!(paste(copy(0, 0), 30, 1, PasteMode::Formulas), 0);
    assert_eq!(cell(30, 1).0, "=C31*2");
    assert_eq!(paste(copy(0, 1), 40, 1, PasteMode::Transpose), 0);
    assert_eq!(cell(40, 1).0, "=B42*2");
}
