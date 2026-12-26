//! What dragging the fill handle writes. `filled.json` has what Excel 16 gave for each source,
//! seven cells down and four up.

mod common;

use common::actor::Actor;
use serde_json::Value;
use sheetlight_lib::engine::types::*;

#[test]
fn series_go_on_as_in_excel() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let all: Vec<Value> = serde_json::from_str(include_str!("common/filled.json")).unwrap();
    let mut wrong = Vec::new();
    for (col, case) in all.iter().enumerate() {
        let col = col as u32;
        let list = |name: &str| case[name].as_array().unwrap().clone();
        let source = list("source");
        let last = 9 + source.len() as u32;
        for (i, value) in source.iter().enumerate() {
            let (input, num_fmt) = match value.as_str() {
                Some(text) => (format!("'{text}"), None),
                None => (value.to_string(), Some("yyyy-mm-dd".to_string())),
            };
            actor.apply(doc, vec![EngineOp::SetCells { sheet, cells: vec![CellInput { row: 10 + i as u32, col, input, num_fmt, typed: None }] }]).unwrap();
        }
        let from = CellRange { r0: 10, c0: col, r1: last, c1: col };
        actor.apply(doc, vec![EngineOp::Fill { sheet, source: from, target: CellRange { r1: last + 7, ..from }, copy: false }]).unwrap();
        actor.apply(doc, vec![EngineOp::Fill { sheet, source: from, target: CellRange { r0: 6, ..from }, copy: false }]).unwrap();
        for (name, rows) in [("down", (last + 1..=last + 7).collect::<Vec<_>>()), ("up", (6..10).rev().collect())] {
            let here: Vec<Value> = rows
                .into_iter()
                .map(|row| match actor.cell(doc, sheet, row, col).value {
                    CellValue::Number { value } => value.into(),
                    CellValue::Text { value } => value.into(),
                    other => panic!("{other:?}"),
                })
                .collect();
            if here != list(name) {
                wrong.push(format!("{source:?} {name}: Excel {:?}, here {here:?}", list(name)));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
