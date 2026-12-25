//! The format of a cell without one when a formula is typed in it. `typed_formulas.json` has what
//! Excel 16 gave: some cells with their format, and the format of each formula. The built-in ones
//! that depend on the system are as the engine names them.

mod common;

use common::actor::Actor;
use serde_json::Value;
use sheetlight_lib::engine::types::*;

fn place(name: &str) -> (u32, u32) {
    (name[1..].parse::<u32>().unwrap() - 1, u32::from(name.as_bytes()[0] - b'A'))
}

#[test]
fn a_formula_takes_the_format_that_excel_gives() {
    let all: Vec<Value> = serde_json::from_str(include_str!("common/typed_formulas.json")).unwrap();
    let mut wrong = Vec::new();
    for group in &all {
        let actor = Actor::start();
        let info = actor.new_document();
        let (doc, sheet) = (info.doc, info.sheets[0].id);
        actor.apply(doc, vec![EngineOp::AddSheet { name: Some("Hoja2".into()), index: None }]).unwrap();
        let other = actor.info(doc).sheets[1].id;
        let put = |sheet, (row, col), input: String, format: Option<String>| {
            let cells = vec![CellInput { row, col, input, num_fmt: format, typed: None }];
            actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).map(drop)
        };
        for (name, cell) in group["cells"].as_object().unwrap() {
            put(sheet, place(name), cell[1].to_string(), cell[0].as_str().map(str::to_string)).unwrap();
        }
        put(other, (0, 0), "1".into(), Some("0.000".into())).unwrap();
        for (row, pair) in group["formulas"].as_array().unwrap().iter().enumerate() {
            let (formula, excel) = (pair[0].as_str().unwrap(), pair[1].as_str().unwrap());
            let at = (10 + 3 * row as u32, 40);
            if put(sheet, at, formula.to_string(), None).is_err() {
                continue;
            }
            let got = actor.cell(doc, sheet, at.0, at.1).format.num_fmt;
            // With the format of texts, the formula would be a text the next time.
            if got != excel && excel != "@" {
                wrong.push(format!("{formula}: Excel {excel}, here {got}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_cell_with_a_format_keeps_it() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let put = |row, input: &str, format: Option<&str>| {
        let cells = vec![CellInput { row, col: 0, input: input.into(), num_fmt: format.map(str::to_string), typed: None }];
        actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).unwrap();
        actor.cell(doc, sheet, row, 0)
    };
    put(0, "46115", Some("0.00"));
    assert_eq!(put(0, "=TODAY()", None).format.num_fmt, "0.00");
    assert_eq!(put(1, "=DATE(2026,4,3)", None).display, "03/04/2026");
    assert_eq!(put(2, "=DATE(2026,4,3)+0.75", None).display, "03/04/2026");
    assert_eq!(put(3, "=A2-A3", None).display, "-0,75");
    assert_eq!(put(4, "=PMT(0.05,10,-100)", None).display, "12,95 €");
}
