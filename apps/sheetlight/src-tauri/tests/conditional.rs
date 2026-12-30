//! Conditional formats: what they do to each cell, against what Excel shows in `36-rules.xlsx`
//! (`rules.json`, from `qa.ps1 rules`), and what the list of the panel does with them.

mod common;

use std::collections::BTreeMap;
use std::path::PathBuf;

use common::actor::{scratch_dir, Actor};
use common::parse_a1;
use serde::Deserialize;
use sheetlight_lib::engine::types::*;

#[derive(Deserialize)]
struct Case {
    sheet: String,
    col: u32,
    name: String,
    fills: Vec<Option<String>>,
}

#[derive(Deserialize, Default, PartialEq, Debug)]
#[serde(default)]
struct Look {
    fill: Option<String>,
    color: Option<String>,
    bold: bool,
    italic: bool,
    strike: bool,
    underline: bool,
    border: bool,
}

#[derive(Deserialize)]
struct Measured {
    today: f64,
    cases: Vec<Case>,
    together: BTreeMap<String, Look>,
}

fn corpus(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tools/excel-qa/corpus").join(name)
}

fn measured() -> Measured {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/corpus/rules.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// In a color scale, a color that falls exactly in a unit is sometimes the one beside it in Excel.
fn same_color(shown: &Option<String>, wanted: &Option<String>, scale: bool) -> bool {
    let parts = |c: &Option<String>| c.as_ref().map(|c| [1, 3, 5].map(|at| i32::from_str_radix(&c[at..at + 2], 16).unwrap()));
    shown == wanted || scale && parts(shown).zip(parts(wanted)).is_some_and(|(a, b)| a.iter().zip(b).all(|(a, b)| (a - b).abs() <= 1))
}

fn differences(actor: &Actor, doc: DocumentId) -> Vec<String> {
    let measured = measured();
    let sheets: BTreeMap<String, SheetId> = actor.info(doc).sheets.iter().map(|s| (s.name.clone(), s.id)).collect();
    let mut out = Vec::new();
    for case in &measured.cases {
        let styles: Vec<_> = (0..1).map(|br| actor.block_styles(doc, sheets[&case.sheet], BlockKey { br, bc: case.col / BLOCK_COLS })).collect();
        for (i, wanted) in case.fills.iter().enumerate() {
            let row = i as u32 + 1;
            let shown = &styles[(row / BLOCK_ROWS) as usize][((row % BLOCK_ROWS) * BLOCK_COLS + case.col % BLOCK_COLS) as usize].fill;
            if !same_color(shown, wanted, case.name.starts_with("scale")) {
                out.push(format!("{} {} row {}: {shown:?}, and Excel {wanted:?}", case.sheet, case.name, row + 1));
            }
        }
    }
    for (cell, wanted) in &measured.together {
        let CellAddress { row, col } = parse_a1(cell);
        let (style, _) = actor.drawn(doc, sheets["Juntas"], row, col);
        let mut shown = Look {
            fill: style.fill,
            color: style.color,
            bold: style.bold.is_some(),
            italic: style.italic.is_some(),
            strike: style.strike.is_some(),
            underline: style.underline.is_some(),
            border: style.border_left.is_some(),
        };
        // Excel says that a cell has the border of the one under it.
        shown.border |= wanted.border && actor.drawn(doc, sheets["Juntas"], row + 1, col).0.border_top.is_some();
        if shown != *wanted {
            out.push(format!("Juntas {cell}: {shown:?}, and Excel {wanted:?}"));
        }
    }
    out
}

#[test]
fn every_rule_shows_what_excel_shows() {
    let actor = Actor::start();
    let info = actor.open(&corpus("36-rules.xlsx")).unwrap();
    let doc = info.doc;
    let Measured { today, cases, .. } = measured();
    actor.call(move |s| s.set_today(doc, today)).unwrap();
    // In a formula `TODAY()` is the day of the clock, so the dates of that rule go on as many days as have gone by.
    let case = cases.iter().find(|case| case.name == "greater than today").unwrap();
    let sheet = info.sheets.iter().find(|s| s.name == case.sheet).unwrap().id;
    let number = |row, col| match actor.cell(doc, sheet, row, col).value {
        CellValue::Number { value } => Some(value),
        _ => None,
    };
    actor.set(doc, sheet, 60, 0, "=TODAY()");
    let gone = number(60, 0).unwrap() - today;
    for row in 1..=case.fills.len() as u32 {
        if let Some(date) = number(row, case.col).filter(|date| *date > 40_000.0) {
            actor.set(doc, sheet, row, case.col, &(date + gone).to_string());
        }
    }
    let found = differences(&actor, doc);
    assert!(found.is_empty(), "{} differences:\n{}", found.len(), found.join("\n"));
}

fn rules(actor: &Actor, doc: DocumentId, sheet: SheetId) -> Vec<FormatRuleItem> {
    actor.call(move |s| s.format_rules(doc, sheet)).unwrap()
}

fn range(text: &str) -> CellRange {
    let (a, b) = text.split_once(':').unwrap_or((text, text));
    let (a, b) = (parse_a1(a), parse_a1(b));
    CellRange { r0: a.row, c0: a.col, r1: b.row, c1: b.col }
}

fn red() -> FormatLook {
    FormatLook { fill: Some("#ff0000".into()), ..FormatLook::default() }
}

fn cell(operator: &str, values: &[&str]) -> FormatKind {
    FormatKind::Cell { operator: operator.into(), values: values.iter().map(|v| v.to_string()).collect() }
}

fn rule(ranges: &[&str], kind: FormatKind) -> FormatRule {
    FormatRule { ranges: ranges.iter().map(|r| range(r)).collect(), kind, stop: false, look: red() }
}

fn limit(kind: &str, value: &str) -> FormatLimit {
    FormatLimit { kind: kind.into(), value: value.into(), above: false }
}

fn numbers(actor: &Actor, doc: DocumentId, sheet: SheetId) {
    let cells = (0..10).map(|row| CellInput { row, col: 0, input: (row + 1).to_string(), num_fmt: None, typed: None }).collect();
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).unwrap();
}

fn filled(actor: &Actor, doc: DocumentId, sheet: SheetId, col: u32) -> Vec<u32> {
    (0..20).filter(|row| actor.drawn(doc, sheet, *row, col).0.fill.is_some()).collect()
}

#[test]
fn a_rule_is_made_changed_moved_and_deleted_and_each_thing_is_undone_alone() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    numbers(&actor, doc, sheet);
    actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["A1:A10"], cell("greaterThan", &["7"])) }]).unwrap();
    assert_eq!(filled(&actor, doc, sheet, 0), [7, 8, 9]);
    let blue = FormatRule { look: FormatLook { fill: Some("#0000ff".into()), bold: Some(true), ..FormatLook::default() }, ..rule(&["A1:A10"], cell("lessThan", &["=$A$3"])) };
    actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: blue.clone() }]).unwrap();
    let list = rules(&actor, doc, sheet);
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].rule, blue);
    assert!(list.iter().all(|r| r.editable));
    assert_eq!(filled(&actor, doc, sheet, 0), [0, 1, 7, 8, 9]);

    let changed = FormatRule { kind: cell("between", &["2", "3"]), ..list[1].rule.clone() };
    actor.apply(doc, vec![EngineOp::ChangeFormatRule { sheet, index: 1, rule: changed.clone() }]).unwrap();
    assert_eq!(rules(&actor, doc, sheet)[1].rule, changed);
    assert_eq!(filled(&actor, doc, sheet, 0), [0, 1, 2]);
    assert_eq!(actor.drawn(doc, sheet, 1, 0).0.fill.as_deref(), Some("#0000ff"));
    actor.apply(doc, vec![EngineOp::MoveFormatRule { sheet, index: 1, to: 0 }]).unwrap();
    assert_eq!(actor.drawn(doc, sheet, 1, 0).0.fill.as_deref(), Some("#ff0000"));
    actor.apply(doc, vec![EngineOp::DeleteFormatRules { sheet, indices: vec![0, 1] }]).unwrap();
    assert!(filled(&actor, doc, sheet, 0).is_empty() && rules(&actor, doc, sheet).is_empty());

    actor.undo(doc);
    assert_eq!(actor.drawn(doc, sheet, 1, 0).0.fill.as_deref(), Some("#ff0000"));
    actor.undo(doc);
    assert_eq!(actor.drawn(doc, sheet, 1, 0).0.fill.as_deref(), Some("#0000ff"));
    actor.undo(doc);
    assert_eq!(rules(&actor, doc, sheet), list);
    actor.redo(doc);
    assert_eq!(rules(&actor, doc, sheet)[1].rule, changed);
}

#[test]
fn a_preview_leaves_nothing() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    numbers(&actor, doc, sheet);
    let op = EngineOp::AddFormatRule { sheet, rule: rule(&["A1:A10"], cell("greaterThan", &["7"])) };
    let shown = op.clone();
    actor.call(move |s| s.preview_formats(doc, sheet, Some(&shown))).unwrap();
    assert_eq!(filled(&actor, doc, sheet, 0), [7, 8, 9]);
    assert!(rules(&actor, doc, sheet).is_empty());
    // What is wrong shows nothing.
    let wrong = EngineOp::AddFormatRule { sheet, rule: rule(&["A1:A10"], cell("greaterThan", &["=SUM("])) };
    assert_eq!(actor.call(move |s| s.preview_formats(doc, sheet, Some(&wrong))).unwrap_err().code, EngineErrorCode::InvalidFormula);
    assert!(filled(&actor, doc, sheet, 0).is_empty());
    let shown = op.clone();
    actor.call(move |s| s.preview_formats(doc, sheet, Some(&shown))).unwrap();
    actor.call(move |s| s.preview_formats(doc, sheet, None)).unwrap();
    assert!(filled(&actor, doc, sheet, 0).is_empty());
    actor.undo(doc);
    assert!(actor.cell(doc, sheet, 0, 0).input.is_empty(), "the last step is the one of the numbers");
}

/// Every kind that the panel makes.
fn all_kinds() -> Vec<FormatKind> {
    let text = |operator: &str, value: &str| FormatKind::Text { operator: operator.into(), value: value.into() };
    let stop = |kind: &str, value: &str, color: &str| FormatStop { limit: limit(kind, value), color: color.into() };
    let bar = |gradient, border, hide_value| FormatKind::Bar { min: limit("autoMin", ""), max: limit("autoMax", ""), color: "#638ec6".into(), gradient, border, hide_value };
    let mut out: Vec<FormatKind> = ["greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual", "equal", "notEqual"].iter().map(|o| cell(o, &["4"])).collect();
    out.extend([cell("between", &["3", "=$A$6"]), cell("notBetween", &["3", "6"]), cell("equal", &["ana"])]);
    out.extend([text("contains", "a&b"), text("notContains", "1"), text("beginsWith", "1"), text("endsWith", "=$A$1")]);
    out.extend(["yesterday", "today", "tomorrow", "last7Days", "lastWeek", "thisWeek", "nextWeek", "lastMonth", "thisMonth", "nextMonth"].map(|p| FormatKind::Date { period: p.into() }));
    out.extend([true, false].map(|unique| FormatKind::Repeated { unique }));
    out.extend([true, false].map(|not| FormatKind::Blank { not }));
    out.extend([true, false].map(|not| FormatKind::Error { not }));
    out.extend([(false, false, 3), (true, false, 2), (false, true, 20), (true, true, 30)].map(|(bottom, percent, rank)| FormatKind::Top { bottom, percent, rank }));
    out.extend([true, false].map(|below| FormatKind::Average { below, equal: false, deviations: 0 }));
    out.push(FormatKind::Formula { formula: "=MOD($A1,2)=0".into() });
    out.push(FormatKind::Scale { stops: vec![stop("min", "", "#ffffff"), stop("max", "", "#00ff00")] });
    out.push(FormatKind::Scale { stops: vec![stop("num", "2", "#f8696b"), stop("percentile", "50", "#ffeb84"), stop("formula", "=$A$9", "#63be7b")] });
    out.extend([bar(true, true, false), bar(false, false, true)]);
    out.push(FormatKind::Bar { min: limit("num", "2"), max: limit("percent", "80"), color: "#63c384".into(), gradient: true, border: false, hide_value: false });
    for (set, steps) in [("3Arrows", 3), ("3TrafficLights1", 3), ("3Flags", 3), ("3Signs", 3), ("5Arrows", 5), ("5Rating", 5)] {
        let limits = (1..steps).map(|i| limit("percent", &(i * 100 / steps).to_string())).collect();
        out.push(FormatKind::Icons { set: set.into(), limits, reverse: steps == 5, hide_value: set == "3Signs" });
    }
    out
}

#[test]
fn every_kind_is_the_same_after_saving_and_opening() {
    for (name, format) in [("todas.xlsx", SaveFormat::Xlsx), ("macros.xlsm", SaveFormat::Xlsx)] {
        let actor = Actor::start();
        let info = actor.new_document();
        let (doc, sheet) = (info.doc, info.active_sheet);
        numbers(&actor, doc, sheet);
        let ops = all_kinds().into_iter().map(|kind| {
            let draws = matches!(kind, FormatKind::Scale { .. } | FormatKind::Bar { .. } | FormatKind::Icons { .. });
            let rule = rule(&["A1:A10"], kind);
            EngineOp::AddFormatRule { sheet, rule: if draws { FormatRule { look: FormatLook::default(), ..rule } } else { rule } }
        });
        actor.apply(doc, ops.collect()).unwrap();
        let made = rules(&actor, doc, sheet);
        let kinds: Vec<FormatKind> = made.iter().rev().map(|r| r.rule.kind.clone()).collect();
        assert_eq!(kinds, all_kinds());
        assert!(made.iter().all(|r| r.editable), "{:?}", made.iter().find(|r| !r.editable));
        let path = scratch_dir("kinds").join(name);
        actor.save_as(doc, &path, format);
        actor.close(doc);
        let again = actor.open(&path).unwrap();
        assert_eq!(rules(&actor, again.doc, again.active_sheet), made);
        // Over the file, with one less.
        actor.apply(again.doc, vec![EngineOp::DeleteFormatRules { sheet: again.active_sheet, indices: vec![3] }]).unwrap();
        actor.save_as(again.doc, &path, format);
        let mut left = made;
        left.remove(3);
        actor.close(again.doc);
        let again = actor.open(&path).unwrap();
        assert_eq!(rules(&actor, again.doc, again.active_sheet), left);
    }
}

#[test]
fn rules_follow_the_cells() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    numbers(&actor, doc, sheet);
    actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["A1:A10"], FormatKind::Formula { formula: "=$A1>7".into() }) }]).unwrap();
    actor.apply(doc, vec![EngineOp::InsertRows { sheet, index: 0, count: 2 }]).unwrap();
    assert_eq!(filled(&actor, doc, sheet, 0), [9, 10, 11]);
    let moved = &rules(&actor, doc, sheet)[0].rule;
    assert_eq!((moved.ranges.clone(), moved.kind.clone()), (vec![range("A3:A12")], FormatKind::Formula { formula: "=$A3>7".into() }));
    actor.apply(doc, vec![EngineOp::DuplicateSheet { sheet }]).unwrap();
    let copy = actor.info(doc).active_sheet;
    assert_eq!(filled(&actor, doc, copy, 0), [9, 10, 11]);
    // Another edit after that, and what was edited goes where it has to.
    actor.apply(doc, vec![EngineOp::AddFormatRule { sheet: copy, rule: rule(&["A3:A12"], cell("equal", &["1"])) }]).unwrap();
    actor.apply(doc, vec![EngineOp::DeleteRows { sheet: copy, index: 0, count: 1 }]).unwrap();
    let path = scratch_dir("follow").join("sigue.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    let again = actor.open(&path).unwrap();
    let (one, two) = (again.sheets[0].id, again.sheets[1].id);
    assert_eq!(rules(&actor, again.doc, one).len(), 1);
    assert_eq!(rules(&actor, again.doc, two)[0].rule.ranges, [range("A2:A11")]);
    assert_eq!(filled(&actor, again.doc, two, 0), [1, 8, 9, 10]);
    let moved = FormatRule { ranges: vec![range("A5:A12")], ..rules(&actor, again.doc, one)[0].rule.clone() };
    actor.apply(again.doc, vec![EngineOp::ChangeFormatRule { sheet: one, index: 0, rule: moved }]).unwrap();
    assert_eq!(rules(&actor, again.doc, one)[0].rule.kind, FormatKind::Formula { formula: "=$A5>7".into() });
}

/// The formula is said from the corner of all the areas, which here is none of their cells.
#[test]
fn a_rule_of_several_areas_goes_on_looking_at_the_same_cells() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    let cells = (0..12).flat_map(|row| [(2, row + 1), (3, (row + 1) * 10)].map(|(col, n)| CellInput { row, col, input: n.to_string(), num_fmt: None, typed: None })).collect();
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).unwrap();
    actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["D4:D8", "C6:C10"], FormatKind::Formula { formula: "=C4>7".into() }) }]).unwrap();
    let seen = |sheet: SheetId, by: u32| (filled(&actor, doc, sheet, 2 + by), filled(&actor, doc, sheet, 3 + by));
    assert_eq!(seen(sheet, 0), (vec![7, 8, 9], vec![3, 4, 5, 6, 7]));
    actor.apply(doc, vec![EngineOp::InsertRows { sheet, index: 0, count: 1 }]).unwrap();
    assert_eq!(seen(sheet, 0), (vec![8, 9, 10], vec![4, 5, 6, 7, 8]));
    actor.apply(doc, vec![EngineOp::InsertCols { sheet, index: 0, count: 1 }]).unwrap();
    assert_eq!(seen(sheet, 1), (vec![8, 9, 10], vec![4, 5, 6, 7, 8]));
    // Without the row of the corner, and then without the first area.
    actor.apply(doc, vec![EngineOp::DeleteRows { sheet, index: 4, count: 1 }]).unwrap();
    assert_eq!(seen(sheet, 1), (vec![7, 8, 9], vec![4, 5, 6, 7]));
    actor.apply(doc, vec![EngineOp::DeleteCols { sheet, index: 4, count: 1 }]).unwrap();
    assert_eq!(filled(&actor, doc, sheet, 3), [7, 8, 9]);
}

#[test]
fn the_other_rules_of_a_file_stay_as_they_were() {
    let actor = Actor::start();
    let info = actor.open(&corpus("36-rules.xlsx")).unwrap();
    let (doc, sheet) = (info.doc, info.sheets.iter().find(|s| s.name == "Reglas").unwrap().id);
    let before = rules(&actor, doc, sheet);
    actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["B40:B50"], cell("equal", &["1"])) }]).unwrap();
    actor.apply(doc, vec![EngineOp::DeleteFormatRules { sheet, indices: vec![1] }]).unwrap();
    let path = scratch_dir("others").join("36.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    let cf = |path: &std::path::Path| {
        let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
        let mut text = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("xl/worksheets/sheet2.xml").unwrap(), &mut text).unwrap();
        let mut out: Vec<String> = text.split("<conditionalFormatting").skip(1).map(|p| p.split("</conditionalFormatting>").next().unwrap().to_string()).collect();
        // Their order in the text says nothing, and each one is one place further on.
        out.iter_mut().for_each(|p| *p = p.split(" priority=\"").enumerate().map(|(i, part)| if i == 0 { part } else { part.split_once('"').unwrap().1 }).collect());
        out
    };
    let (old, new) = (cf(&corpus("36-rules.xlsx")), cf(&path));
    assert_eq!(old.len(), new.len());
    assert_eq!(new.iter().filter(|p| !old.contains(p)).count(), 1);
    let again = actor.open(&path).unwrap();
    let after = rules(&actor, again.doc, again.sheets.iter().find(|s| s.name == "Reglas").unwrap().id);
    assert_eq!(after[1..], before[1..]);
}

/// What a sheet says in the file.
fn sheet_text(path: &std::path::Path, part: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut zip.by_name(part).unwrap(), &mut text).unwrap();
    text
}

/// In a workbook that counts from 1904, 1 June 2026 is 44712.
#[test]
fn a_date_in_a_rule_counts_from_1904_when_the_workbook_does() {
    let actor = Actor::start();
    let info = actor.open(&corpus("24-1904-dates.xlsx")).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    // In C the 15th of each month of 2026, in D the same as plain numbers of the file.
    let days = [46_037, 46_068, 46_096, 46_127, 46_157, 46_188, 46_218, 46_249, 46_280, 46_310];
    let cells = days.iter().enumerate().flat_map(|(row, day)| {
        [(2, day.to_string(), Some("dd/mm/yyyy".to_string())), (3, (day - 1462).to_string(), None)].map(|(col, input, num_fmt)| CellInput { row: row as u32, col, input, num_fmt, typed: None })
    });
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells: cells.collect() }]).unwrap();
    let june = "2026-06-01";
    let after = |range: &str| EngineOp::AddFormatRule { sheet, rule: rule(&[range], cell("greaterThan", &[june])) };
    let icons = |value: &str| FormatKind::Icons { set: "3Arrows".into(), limits: vec![limit("num", "2026-03-01"), limit("num", value)], reverse: false, hide_value: false };
    let drawn = EngineOp::AddFormatRule { sheet, rule: FormatRule { look: FormatLook::default(), ..rule(&["C1:C10"], icons(june)) } };
    actor.apply(doc, vec![after("D1:D10"), after("C1:C10"), drawn]).unwrap();
    let steps = |doc: DocumentId, sheet: SheetId| (0..10).map(|row| actor.drawn(doc, sheet, row, 2).1.unwrap().icon.unwrap().index).collect::<Vec<_>>();
    let path = scratch_dir("dates-1904").join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    let text = sheet_text(&path, "xl/worksheets/sheet1.xml");
    assert_eq!(text.matches("<formula>44712</formula>").count(), 2, "{text}");
    assert!(text.contains(r#"val="44620""#) && text.contains(r#"val="44712""#), "{text}");
    let again = actor.open(&path).unwrap();
    for (doc, sheet) in [(doc, sheet), (again.doc, again.sheets[0].id)] {
        assert_eq!(filled(&actor, doc, sheet, 2), [5, 6, 7, 8, 9]);
        assert_eq!(filled(&actor, doc, sheet, 3), [5, 6, 7, 8, 9]);
        assert_eq!(steps(doc, sheet), [0, 0, 1, 1, 1, 2, 2, 2, 2, 2]);
        // The one of the dates says the date again.
        assert_eq!(rules(&actor, doc, sheet)[1].rule.kind, cell("greaterThan", &[june]));
    }
    let early = EngineOp::AddFormatRule { sheet, rule: rule(&["C1:C10"], cell("greaterThan", &["1903-06-01"])) };
    assert_eq!(actor.apply(doc, vec![early]).unwrap_err().code, EngineErrorCode::InvalidOp);
}

#[derive(Deserialize)]
struct Asked {
    formula: String,
    refused: Vec<String>,
}

#[derive(Deserialize)]
struct Refused {
    formulas: BTreeMap<String, Asked>,
}

/// What Excel does not open in each place of a rule (`qa.ps1 refused`) is refused when it is typed.
#[test]
fn what_excel_does_not_open_in_a_rule_is_not_accepted() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/corpus/refused-rules.json");
    let asked: Refused = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let actor = Actor::start();
    // It has the table of the formulas, and its name.
    let info = actor.open(&corpus("06-tables.xlsx")).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let text = |operator: &str, value: &str| FormatKind::Text { operator: operator.into(), value: value.into() };
    let kind = |place: &str, value: String| {
        let stop = |of: &str| FormatStop { limit: limit(of, &value), color: "#ffffff".into() };
        let scale = |of: &str| FormatKind::Scale { stops: vec![stop(of), FormatStop { limit: limit("max", ""), color: "#000000".into() }] };
        match place {
            "formula" => FormatKind::Formula { formula: value },
            "value" => cell("equal", &[&value]),
            "text" => text("contains", &value),
            "begins" => text("beginsWith", &value),
            "scale" => scale("formula"),
            "number" => scale("num"),
            "percent" => scale("percent"),
            "bar" => FormatKind::Bar { min: limit("formula", &value), max: limit("max", ""), color: "#638ec6".into(), gradient: true, border: true, hide_value: false },
            "icons" => FormatKind::Icons { set: "3Arrows".into(), limits: vec![limit("formula", &value), limit("percent", "67")], reverse: false, hide_value: false },
            other => panic!("{other}"),
        }
    };
    // These are written in another way than they are typed, and that one Excel opens.
    let mended = ["tab", "equals"];
    let mut taken = Vec::new();
    for (name, Asked { formula, refused }) in &asked.formulas {
        let typed = format!("={}", formula.replace("_xlfn._xlws.", "").replace("_xlfn.", ""));
        for place in refused.iter().filter(|_| !mended.contains(&name.as_str())) {
            let rule = rule(&["Z50:Z60"], kind(place, typed.clone()));
            if actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule }]).is_ok() {
                taken.push(format!("{name} in {place}"));
            }
        }
    }
    assert!(taken.is_empty(), "{taken:?}");
    // And what it opens goes on being accepted.
    for name in ["spaces", "space before parenthesis", "text of 255 inside", "texts joined", "255 of emoji", "255 arguments", "empty arguments", "new with prefix", "own sheet", "whole column", "mixed cell", "big number", "volatile", "text with line break", "dot after"] {
        let Asked { formula, refused } = &asked.formulas[name];
        assert!(refused.is_empty(), "{name}");
        let typed = format!("={}", formula.replace("_xlfn.", "").replace("Hoja1", "Z"));
        if name == "own sheet" {
            continue;
        }
        actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["Z50:Z60"], kind("formula", typed)) }]).unwrap_or_else(|e| panic!("{name}: {e:?}"));
    }
    // A plain text goes in a formula too.
    for (value, good) in [("a".repeat(255), true), ("a".repeat(256), false), ("\u{1f600}".repeat(128), false), ("a\u{7}".to_string(), false)] {
        for kind in [text("contains", &value), text("endsWith", &value), cell("greaterThan", &[&value])] {
            assert_eq!(actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["Z50:Z60"], kind) }]).is_ok(), good);
        }
    }
}

/// A value that the file has, as the panel gets it and gives it back, in a cell of dates and in a plain one.
#[test]
fn values_are_the_same_in_every_region() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    let days = [(0, "46188", "dd/mm/yyyy"), (1, "0.5", "hh:mm")].map(|(col, input, format)| CellInput { row: 0, col, input: input.into(), num_fmt: Some(format.into()), typed: None });
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells: days.to_vec() }]).unwrap();
    let made = [
        ("A1:A5", "2026-06-15"), ("A1:A5", "2026-06-15 08:30:00"), ("B1:B5", "08:30:00"), ("C1:C5", "1000"), ("C1:C5", "10.5"), ("C1:C5", "-1E-7"),
        ("C1:C5", "TRUE"), ("C1:C5", "ana"), ("C1:C5", "10,5"), ("C1:C5", "'10.5"), ("C1:C5", "'2026-06-15"), ("C1:C5", "'=A1"), ("C1:C5", "=A1"),
    ];
    for (range, value) in made {
        actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&[range], cell("greaterThan", &[value])) }]).unwrap();
        assert_eq!(rules(&actor, doc, sheet)[0].rule.kind, cell("greaterThan", &[value]));
    }
    let path = scratch_dir("regions").join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    let text = sheet_text(&path, "xl/worksheets/sheet1.xml");
    for formula in ["46188", "1000", "10.5", "TRUE", "\"ana\"", "\"10,5\"", "\"10.5\"", "\"2026-06-15\"", "\"=A1\""] {
        assert!(text.replace("&quot;", "\"").contains(&format!("<formula>{formula}</formula>")), "{formula}");
    }
}

#[test]
fn what_is_wrong_is_said() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    let code = |kind: FormatKind| actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: rule(&["A1:A10"], kind) }]).err().map(|e| e.code);
    assert_eq!(code(cell("equal", &["=SUM("])), Some(EngineErrorCode::InvalidFormula));
    assert_eq!(code(cell("equal", &["=NOSUCH(1)"])), Some(EngineErrorCode::InvalidFormula));
    assert_eq!(code(cell("equal", &[""])), Some(EngineErrorCode::InvalidOp));
    let scale = |value: &str| FormatKind::Scale { stops: vec![FormatStop { limit: limit("num", value), color: "#ffffff".into() }, FormatStop { limit: limit("max", ""), color: "#000000".into() }] };
    assert_eq!(code(scale("=B1")), Some(EngineErrorCode::InvalidFormula));
    assert_eq!(code(scale("=$B$1")), None);
    assert_eq!(code(FormatKind::Other { name: "x".into() }), Some(EngineErrorCode::InvalidOp));
}

/// The middle time, in milliseconds, of asking for every block of a column in another place of the sheet,
/// and of typing in a cell and asking for the block that is seen.
fn times(actor: &Actor, doc: DocumentId, sheet: SheetId) -> (f64, f64) {
    let middle = |mut all: Vec<f64>| {
        all.sort_by(f64::total_cmp);
        all[all.len() / 2]
    };
    let ask = |br: u32| {
        actor.block_styles(doc, sheet, BlockKey { br, bc: 0 });
    };
    let timed = |work: &dyn Fn(u32)| {
        middle((0..9).map(|n| {
            let from = std::time::Instant::now();
            work(n);
            from.elapsed().as_secs_f64() * 1000.0
        }).collect())
    };
    ask(0);
    let scroll = timed(&|n| ask(20 + n * 130));
    let typing = timed(&|n| {
        actor.set(doc, sheet, 5, 0, &(n + 1000).to_string());
        ask(0);
    });
    (scroll, typing)
}

/// As Excel does it (`qa.ps1 made`): the end of a text is a text, and a cell with a number is not one.
#[test]
fn the_end_of_a_text_is_never_a_number() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.active_sheet);
    let cells = ["5", "15", "a5"].iter().enumerate().flat_map(|(row, text)| [(0, *text), (1, *text), (2, *text)].map(|(col, input)| CellInput { row: row as u32, col, input: input.into(), num_fmt: None, typed: None })).collect();
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).unwrap();
    let ends = |range: &str, operator: &str, value: &str| EngineOp::AddFormatRule { sheet, rule: rule(&[range], FormatKind::Text { operator: operator.into(), value: value.into() }) };
    actor.apply(doc, vec![ends("A1:A3", "endsWith", "5"), ends("B1:B3", "endsWith", "=$A$1"), ends("C1:C3", "contains", "=$A$1")]).unwrap();
    assert_eq!([0, 1, 2].map(|col| filled(&actor, doc, sheet, col)), [vec![0, 1, 2], vec![], vec![0, 1, 2]]);
}

/// With `--nocapture` it says the times without rules and with each one.
#[test]
fn a_rule_on_a_whole_column_of_100000_rows_stays_quick() {
    let actor = Actor::start();
    let info = actor.new_document();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let cells = (0..100_000).map(|row| CellInput { row, col: 0, input: ((row * 7919) % 100_003).to_string(), num_fmt: None, typed: None }).collect();
    actor.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).unwrap();
    println!("no rules: scroll and typing {:.2?} ms", times(&actor, doc, sheet));
    let mut seen = Vec::new();
    for kind in all_kinds() {
        // One of each.
        let which = std::mem::discriminant(&kind);
        if seen.contains(&which) {
            continue;
        }
        seen.push(which);
        let name = format!("{kind:?}").chars().take(60).collect::<String>();
        let look = if matches!(kind, FormatKind::Scale { .. } | FormatKind::Bar { .. } | FormatKind::Icons { .. }) { FormatLook::default() } else { red() };
        actor.apply(doc, vec![EngineOp::AddFormatRule { sheet, rule: FormatRule { look, ..rule(&["A1:A1048576"], kind) } }]).unwrap();
        let (scroll, typing) = times(&actor, doc, sheet);
        println!("{scroll:7.2} {typing:7.2} ms  {name}");
        // Far more than it takes, for a PC in use and a build without optimizing.
        assert!(scroll < 500.0 && typing < 1500.0, "{name}: scrolling {scroll:.0} ms, typing {typing:.0} ms");
        actor.apply(doc, vec![EngineOp::DeleteFormatRules { sheet, indices: vec![0] }]).unwrap();
    }
}
