//! Ctrl+D, Ctrl+R and Alt+= against Excel. `common/keys.xlsx` has a case in each sheet, and `keys.json`
//! what its button left in it.

mod common;

use std::collections::BTreeMap;
use std::path::PathBuf;

use common::actor::Actor;
use common::parse_range;
use serde::Deserialize;
use sheetlight_lib::engine::types::*;

#[derive(Deserialize)]
struct Case {
    key: String,
    cells: String,
    editing: bool,
    left: BTreeMap<String, String>,
}

/// Where the totals are not those of Excel, and why.
const OWN: [(&str, &str, &str); 5] = [
    // Excel adds the total of the row above in the second row.
    ("sum column, above and left", "C2", "=SUM(A2:B2)"),
    ("sum column, above and left", "C3", "=SUM(A3:B3)"),
    // Excel measures how much to add in the first column only, and leaves out a number of the second.
    ("sum booleans", "B4", "=SUM(B2:B3)"),
    ("sum booleans", "A4", "=SUM(A2:A3)"),
    // Excel writes in the last row of the sheet.
    ("sum whole columns", "A4", "=SUM(A1:A3)"),
];

fn file(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/common").join(name)
}

fn contents(actor: &Actor, doc: DocumentId, sheet: SheetId) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for (row, col) in (0..14u32).flat_map(|row| (0..8u32).map(move |col| (row, col))) {
        let input = actor.cell(doc, sheet, row, col).input;
        if !input.is_empty() {
            out.insert(format!("{}{}", (b'A' + col as u8) as char, row + 1), input);
        }
    }
    out
}

/// As the interface asks for it.
fn fills(sheet: SheetId, range: CellRange, down: bool) -> Option<EngineOp> {
    let (from, to) = if down { (range.r0, range.r1) } else { (range.c0, range.c1) };
    let first = if from == to { from.checked_sub(1)? } else { from };
    let source = if down { CellRange { r0: first, r1: first, ..range } } else { CellRange { c0: first, c1: first, ..range } };
    Some(EngineOp::Fill { sheet, source, target: range, copy: true })
}

#[test]
fn filling_and_adding_are_those_of_excel() {
    let mut cases: BTreeMap<String, Case> = serde_json::from_str(&std::fs::read_to_string(file("keys.json")).unwrap()).unwrap();
    assert!(cases.len() > 65);
    for (name, cell, input) in OWN {
        cases.get_mut(name).unwrap().left.insert(cell.into(), input.into());
    }
    cases.get_mut("sum whole columns").unwrap().left.insert("B4".into(), "=SUM(B1:B3)".into());
    let actor = Actor::start();
    let info = actor.open(&file("keys.xlsx")).unwrap();
    let doc = info.doc;
    let mut wrong = Vec::new();
    for (name, case) in cases {
        let sheet = info.sheets.iter().find(|s| s.name == name).unwrap().id;
        let before = contents(&actor, doc, sheet);
        let mut ops = Vec::new();
        for range in case.cells.split(',').map(|part| if part == "A:B" { "A1:B1048576" } else { part }).map(|part| parse_range(&if part.contains(':') { part.into() } else { format!("{part}:{part}") })) {
            if case.key == "AutoSum" {
                let found = actor.call(move |s| s.sums_at(doc, sheet, range)).unwrap();
                if found.edit != case.editing {
                    // Only the cell of another area is written without asking.
                    assert!(name == "sum two areas", "{name}: {found:?}");
                }
                ops.push(EngineOp::SetCells { sheet, cells: found.cells });
            } else {
                ops.extend(fills(sheet, range, case.key == "FillDown"));
            }
        }
        let done = !ops.is_empty() && actor.apply(doc, ops).unwrap().affected > 0;
        // Excel gives dates by their number, and logical values in its own case.
        let same = |text: &String| text.parse::<f64>().map_or(text.to_uppercase(), |n| n.to_string());
        let after = contents(&actor, doc, sheet);
        let (ours, excel): (Vec<_>, Vec<_>) = (after.iter().map(|(c, t)| (c.clone(), same(t))).collect(), case.left.iter().map(|(c, t)| (c.clone(), same(t))).collect());
        if ours != excel {
            wrong.push(format!("{name}\n    ours  {ours:?}\n    excel {excel:?}"));
        }
        if done {
            actor.undo(doc);
        }
        assert_eq!(contents(&actor, doc, sheet), before, "{name}");
    }
    assert!(wrong.is_empty(), "{} wrong\n{}", wrong.len(), wrong.join("\n"));
}

/// A CSV has no formulas: with the first one, it is a workbook.
#[test]
fn the_totals_of_a_csv() {
    let actor = Actor::start();
    let path = common::actor::scratch_dir("sums").join("list.csv");
    std::fs::write(&path, "k;v;d\r\na;1,5;01/02/2025\r\nb;2;02/02/2025\r\n").unwrap();
    let info = actor.open(&path).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    actor.wait_loaded(doc, std::time::Duration::from_secs(10));
    let found = actor.call(move |s| s.sums_at(doc, sheet, parse_range("A4:C4"))).unwrap();
    assert_eq!(found.cells.iter().map(|c| (c.col, c.input.as_str())).collect::<Vec<_>>(), [(1, "=SUM(B2:B3)")]);
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells: found.cells }]).unwrap();
    assert_eq!(actor.cell(doc, sheet, 3, 1).value, CellValue::Number { value: 3.5 });
}
