//! What goes together around a cell, against Excel. `common/lists.xlsx` has a case in each sheet, and
//! `lists.json` what Excel did: its region, what its sort button leaves, and where its filter goes.

mod common;

use std::collections::BTreeMap;
use std::path::PathBuf;

use common::actor::Actor;
use common::{parse_a1, parse_range};
use serde::Deserialize;
use sheetlight_lib::engine::types::*;

#[derive(Deserialize)]
struct Case {
    cell: String,
    region: String,
    sorted: Option<BTreeMap<String, String>>,
    filter: Option<String>,
}

/// Where the list is not the region of Excel. It sorts a table together with what is beside it, and
/// here a table is only itself. An empty cell beside a list is not part of it either.
const OWN: [(&str, &str); 5] = [("empty cell beside", "A1:B3"), ("table", "A1:B4"), ("beside a table", "C1:D4"), ("under a table", "A5:B7"), ("table with totals", "A1:B4")];

fn file(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/common").join(name)
}

/// As the interface asks for it.
fn sort_op(sheet: SheetId, list: &ListInfo, col: u32) -> EngineOp {
    let range = CellRange { r0: list.range.r0 + list.header_rows.max(1) - 1, ..list.range };
    EngineOp::Sort { sheet, range, keys: vec![SortKey { col, ascending: true }], has_header: list.header_rows > 0 }
}

/// What the cells have, as Excel says it in `Formula`.
fn contents(actor: &Actor, doc: DocumentId, sheet: SheetId) -> BTreeMap<String, String> {
    let values = actor.call(move |s| s.range_values(doc, sheet, CellRange { r0: 0, c0: 0, r1: 13, c1: 7 })).unwrap().values;
    let mut out = BTreeMap::new();
    for (row, line) in values.into_iter().enumerate() {
        for (col, value) in line.into_iter().enumerate() {
            let input = actor.cell(doc, sheet, row as u32, col as u32).input;
            let text = match value {
                _ if input.starts_with('=') => input,
                CellValue::Empty => continue,
                CellValue::Number { value } => value.to_string(),
                CellValue::Bool { value } => value.to_string().to_uppercase(),
                CellValue::Text { value } => value,
                CellValue::Error { value } => value,
            };
            if !text.is_empty() {
                out.insert(format!("{}{}", (b'A' + col as u8) as char, row + 1), text);
            }
        }
    }
    out
}

#[test]
fn lists_headers_and_filters_are_those_of_excel() {
    let cases: BTreeMap<String, Case> = serde_json::from_str(&std::fs::read_to_string(file("lists.json")).unwrap()).unwrap();
    assert!(cases.len() > 90);
    let actor = Actor::start();
    let info = actor.open(&file("lists.xlsx")).unwrap();
    let doc = info.doc;
    let mut wrong = Vec::new();
    for (name, case) in cases {
        let sheet = info.sheets.iter().find(|s| s.name == name).unwrap().id;
        let at = parse_a1(&case.cell);
        let cell = CellRange { r0: at.row, c0: at.col, r1: at.row, c1: at.col };
        let list = actor.call(move |s| s.list_at(doc, sheet, cell)).unwrap();
        let own = OWN.iter().find(|(n, _)| *n == name);
        let region = parse_range(own.map_or(&case.region, |(_, own)| own));
        let Some(list) = list else {
            if name != "empty cell alone" {
                wrong.push(format!("{name}: nothing"));
            }
            continue;
        };
        if list.range != region {
            wrong.push(format!("{name}: {:?}, not {region:?}", list.range));
            continue;
        }
        let before = contents(&actor, doc, sheet);
        if !list.table && !name.contains("table") {
            let done = actor.apply(doc, vec![sort_op(sheet, &list, if at.col > list.range.c1 { list.range.c0 } else { at.col })]);
            let after = contents(&actor, doc, sheet);
            if after != *case.sorted.as_ref().unwrap_or(&before) {
                wrong.push(format!("{name}: {} headers\n    {after:?}\n    {:?}", list.header_rows, case.sorted));
            }
            if done.is_ok() && after != before {
                actor.undo(doc);
            }
            assert_eq!(contents(&actor, doc, sheet), before, "{name}");
            let op = EngineOp::SetAutoFilter { sheet, range: Some(cell) };
            actor.apply(doc, vec![op]).unwrap();
            let filter = actor.sheet_info(doc, sheet).auto_filter.map(|f| f.range);
            if filter != case.filter.as_deref().map(parse_range) {
                wrong.push(format!("{name}: filter {filter:?}, not {:?}", case.filter));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong\n{}", wrong.len(), wrong.join("\n"));
}

#[derive(Deserialize)]
struct Around {
    sorted: BTreeMap<String, String>,
    filter: String,
    hidden: Vec<u32>,
}

/// All that a cell has but its value, and its rule. Without `C5:E9`, which is the list, when `outside`.
fn state(actor: &Actor, doc: DocumentId, sheet: SheetId, outside: bool) -> Vec<String> {
    let mut out = Vec::new();
    for (row, col) in (0..14u32).flat_map(|row| (0..10u32).map(move |col| (row, col))) {
        if outside && (4..=8).contains(&row) && (2..=4).contains(&col) {
            continue;
        }
        let cell = actor.cell(doc, sheet, row, col);
        let rule = actor.call(move |s| s.cell_rule(doc, sheet, CellAddress { row, col })).unwrap();
        let said = serde_json::json!([cell.input, cell.format, cell.comment, rule]);
        out.push(format!("{row}:{col} {said}"));
    }
    let info = actor.sheet_info(doc, sheet);
    out.extend(info.row_overrides.iter().filter_map(|r| r.size.map(|size| format!("row {} {size}", r.index))));
    out
}

fn colours(actor: &Actor, doc: DocumentId, sheet: SheetId) -> Vec<String> {
    let styles = actor.block_styles(doc, sheet, BlockKey { br: 0, bc: 0 });
    (3..10).map(|row| format!("{:?}", styles[row * 16 + 7].fill)).collect()
}

/// `common/around.xlsx` has a list in C5:E9 with a title, a total, two other lists, loose formulas, a rule of each kind, notes,
/// formats and heights around it. `around.json` is what Excel leaves when it sorts and filters from a cell.
#[test]
fn nothing_outside_the_list_changes() {
    let excel: Around = serde_json::from_str(&std::fs::read_to_string(file("around.json")).unwrap()).unwrap();
    let actor = Actor::start();
    let info = actor.open(&file("around.xlsx")).unwrap();
    let (doc, sheet, other) = (info.doc, info.sheets[0].id, info.sheets[1].id);
    let (all, outside, fills) = (state(&actor, doc, sheet, false), state(&actor, doc, sheet, true), colours(&actor, doc, sheet));
    assert!(fills.iter().any(|f| *f != fills[0]), "the rule of the colours is not seen");
    let one = |a1: &str| parse_range(&format!("{a1}:{a1}"));

    let list = actor.call(move |s| s.list_at(doc, sheet, one("C8"))).unwrap().unwrap();
    assert_eq!(list.range, parse_range("C5:E9"));
    actor.apply(doc, vec![sort_op(sheet, &list, 2)]).unwrap();
    assert_eq!(contents(&actor, doc, sheet), excel.sorted);
    assert_eq!(state(&actor, doc, sheet, true), outside);
    assert_eq!(colours(&actor, doc, sheet), fills);

    let criteria = Some(FilterCriteria { values: vec!["Sur".into()] });
    let ops = vec![EngineOp::SetAutoFilter { sheet, range: Some(parse_range("D8:D8")) }, EngineOp::FilterColumn { sheet, col: 3, criteria }];
    actor.apply(doc, ops).unwrap();
    let after = actor.sheet_info(doc, sheet);
    assert_eq!(after.auto_filter.unwrap().range, parse_range(&excel.filter));
    let hidden: Vec<u32> = after.row_overrides.iter().filter(|r| r.hidden == Some(true)).map(|r| r.index + 1).collect();
    assert_eq!(hidden, excel.hidden);
    assert_eq!(state(&actor, doc, sheet, true), outside);
    assert_eq!(contents(&actor, doc, sheet), excel.sorted);

    let saved = common::actor::scratch_dir("around").join("around.xlsx");
    actor.save_as(doc, &saved, SaveFormat::Xlsx);
    let again = actor.open(&saved).unwrap();
    assert_eq!(state(&actor, again.doc, again.sheets[0].id, true), outside);
    assert_eq!(colours(&actor, again.doc, again.sheets[0].id), fills);

    actor.call(move |s| s.apply(doc, &[EngineOp::SetActiveSheet { sheet: other }])).unwrap();
    actor.undo(doc);
    actor.undo(doc);
    assert_eq!(state(&actor, doc, sheet, false), all);
    assert_eq!(actor.sheet_info(doc, sheet).auto_filter.map(|f| f.range), None);
}

/// Several cells: they are what is sorted, and what would be left behind is said.
#[test]
fn part_of_a_list_says_what_is_beside_it() {
    let actor = Actor::start();
    let info = actor.open(&file("around.xlsx")).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let ask = |a1: &str| {
        let range = parse_range(a1);
        let list = actor.call(move |s| s.list_at(doc, sheet, range)).unwrap().unwrap();
        (list.range, list.wider)
    };
    assert_eq!(ask("C6:C9"), (parse_range("C6:C9"), Some(parse_range("C5:E9"))));
    assert_eq!(ask("C6:E8"), (parse_range("C6:E8"), None));
    assert_eq!(ask("E1:E1048576"), (parse_range("E5:E9"), Some(parse_range("C5:E9"))));
    assert_eq!(ask("A4:A9"), (parse_range("A4:A9"), None));
}

/// The rows of a table never lose a part, whoever asks for it.
#[test]
fn a_table_is_sorted_whole() {
    let actor = Actor::start();
    let info = actor.open(&file("lists.xlsx")).unwrap();
    let (doc, sheet) = (info.doc, info.sheets.iter().find(|s| s.name == "table").unwrap().id);
    let before = contents(&actor, doc, sheet);
    let list = actor.call(move |s| s.list_at(doc, sheet, parse_range("A2:A3"))).unwrap().unwrap();
    assert_eq!((list.range, list.table, list.wider), (parse_range("A1:B4"), true, None));
    let op = EngineOp::Sort { sheet, range: parse_range("A2:A4"), keys: vec![SortKey { col: 0, ascending: true }], has_header: false };
    assert!(actor.apply(doc, vec![op]).is_err());
    assert_eq!(contents(&actor, doc, sheet), before);
}
