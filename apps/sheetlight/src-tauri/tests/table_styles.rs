//! What tables look like, against Excel. `common/table_styles.xlsx` has the 60 styles with several
//! options, and `table_styles.json` what a PDF made by Excel has in each cell: its fill, and the lines
//! under it and at its right (`fill/under/right`, with nothing for what is white or is not there).

mod common;

use std::collections::BTreeMap;
use std::path::PathBuf;

use common::actor::Actor;
use common::parse_a1;
use sheetlight_lib::engine::types::*;

const HIDDEN_ROWS: [u32; 4] = [4, 7, 8, 31];
const HIDDEN_COLS: [u32; 2] = [17, 22];

fn file(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/common").join(name)
}

fn open() -> (Actor, DocumentInfo) {
    let actor = Actor::start();
    let info = actor.open(&file("table_styles.xlsx")).unwrap();
    (actor, info)
}

/// The styles of the first cells of a sheet, by row and column.
fn looks(actor: &Actor, doc: DocumentId, sheet: SheetId) -> Vec<Vec<CellStyle>> {
    let mut out = vec![vec![CellStyle::default(); 64]; 64];
    for bc in 0..64u32.div_ceil(BLOCK_COLS) {
        for br in 0..64u32.div_ceil(BLOCK_ROWS) {
            for (index, style) in actor.block_styles(doc, sheet, BlockKey { br, bc }).into_iter().enumerate() {
                let (row, col) = (br * BLOCK_ROWS + index as u32 / BLOCK_COLS, bc * BLOCK_COLS + index as u32 % BLOCK_COLS);
                if row < 64 && col < 64 {
                    out[row as usize][col as usize] = style;
                }
            }
        }
    }
    out
}

fn near(got: Option<&str>, want: &str, by: i32) -> bool {
    let parts = |color: &str| [0, 2, 4].map(|at| i32::from_str_radix(&color[at..at + 2], 16).unwrap());
    let got = got.map_or("ffffff", |c| c.trim_start_matches('#'));
    parts(got).iter().zip(parts(if want.is_empty() { "ffffff" } else { want })).all(|(a, b)| (a - b).abs() <= by)
}

#[test]
fn every_style_is_the_one_of_excel() {
    let measured: BTreeMap<String, Vec<String>> = serde_json::from_str(&std::fs::read_to_string(file("table_styles.json")).unwrap()).unwrap();
    let (actor, info) = open();
    let (mut wrong, mut lines) = (Vec::new(), 0);
    for (name, rows) in measured {
        let sheet = info.sheets.iter().find(|s| s.name == name).unwrap().id;
        let looks = looks(&actor, info.doc, sheet);
        let is_partial = name == "Ocultas";
        let after = |at: usize, hidden: &[u32]| (at + 1..).find(|n| !is_partial || !hidden.contains(&(*n as u32))).unwrap();
        for (r, row) in rows.iter().enumerate() {
            for (c, want) in row.split(',').enumerate() {
                if is_partial && (HIDDEN_ROWS.contains(&(r as u32)) || HIDDEN_COLS.contains(&(c as u32))) {
                    continue;
                }
                let mut want = want.split('/').chain(std::iter::repeat(""));
                let own = &looks[r][c];
                let (under, right) = (&looks[after(r, &HIDDEN_ROWS)][c], &looks[r][after(c, &HIDDEN_COLS)]);
                let fill = want.next().unwrap();
                if !near(own.fill.as_deref(), fill, 6) {
                    wrong.push(format!("{name} {r},{c}: fill {:?}, not {fill}", own.fill));
                }
                for (what, line, next) in [("under", &own.border_bottom, under), ("right", &own.border_right, right)] {
                    let other = if what == "under" { &next.border_top } else { &next.border_left };
                    let want = want.next().unwrap();
                    let options: Vec<&str> = [line, other].into_iter().flatten().map(|l| l.color.as_str()).collect();
                    lines += usize::from(!want.is_empty());
                    // A line of the color of what it has at a side is not seen in a page.
                    let beside = |line: &str| [&own.fill, &next.fill].iter().any(|f| near(Some(line), f.as_deref().map_or("", |f| &f[1..]), 30));
                    let same = if want.is_empty() { options.iter().all(|line| beside(line)) } else { options.iter().any(|l| near(Some(l), want, 40)) };
                    if !same {
                        wrong.push(format!("{name} {r},{c}: {what} {options:?}, not {want}"));
                    }
                }
            }
        }
    }
    assert!(lines > 5000, "{lines}");
    assert!(wrong.is_empty(), "{}\n{:#?}", wrong.len(), &wrong[..wrong.len().min(20)]);
}

#[test]
fn stripes_follow_what_is_seen_and_what_is_added() {
    let (actor, info) = open();
    let (doc, sheet) = (info.doc, info.sheets.iter().find(|s| s.name == "Filas").unwrap().id);
    // The first table: headers in row 2, six rows and totals. Gray in the odd ones.
    let fills = |rows: std::ops::RangeInclusive<u32>| rows.map(|row| actor.drawn(doc, sheet, row - 1, 1).0.fill.is_some()).collect::<Vec<_>>();
    assert_eq!(fills(3..=8), [true, false, true, false, true, false]);
    let _ = actor.take_events();
    let hide = |hidden| actor.apply(doc, vec![EngineOp::SetHidden { sheet, axis: Axis::Row, indices: vec![3], hidden }]).unwrap();
    hide(true);
    assert_eq!(fills(5..=8), [false, true, false, true]);
    // The rows that change are read again.
    assert!(actor.take_events().iter().any(|e| matches!(e, EngineEvent::SheetData { sheet: s, .. } if *s == sheet)));
    actor.undo(doc);
    assert_eq!(fills(3..=8), [true, false, true, false, true, false]);
    actor.apply(doc, vec![EngineOp::InsertRows { sheet, index: 3, count: 1 }]).unwrap();
    assert_eq!(fills(3..=10), [true, false, true, false, true, false, true, false]);
    let totals = actor.drawn(doc, sheet, 9, 1).0;
    assert_eq!((totals.bold, totals.border_bottom.is_some()), (Some(true), true));
}

#[test]
fn the_format_of_a_cell_goes_over_its_table() {
    let (actor, info) = open();
    let (doc, sheet) = (info.doc, info.sheets.iter().find(|s| s.name == "Ocultas").unwrap().id);
    let look = |cell: &str| {
        let at = parse_a1(cell);
        actor.drawn(doc, sheet, at.row, at.col).0
    };
    // Over a dark style, a fill of its own has a letter that is read.
    assert_eq!((look("AV4").fill.as_deref(), look("AV4").color), (Some("#ffff00"), None));
    assert_eq!(look("C6").color.as_deref(), Some("#ff0000"));
    // The letter of the header is white, and the usual one is that of the theme of the app.
    assert_eq!(look("Q2").color.as_deref(), Some("#ffffff"));
    assert_eq!((look("B4").color, look("B4").fill), (None, None));
    // It is only drawn: the cell has no format.
    let at = parse_a1("Q2");
    let own = actor.cell(doc, sheet, at.row, at.col).format.style;
    assert_eq!((own.fill, own.color), (None, None));
}

/// `common/table_rules.xlsx`: a table with Medium 9 in B2:D6, and rules over its cells.
#[test]
fn a_rule_goes_over_the_table() {
    let actor = Actor::start();
    let info = actor.open(&file("table_rules.xlsx")).unwrap();
    let look = |cell: &str| {
        let at = parse_a1(cell);
        actor.drawn(info.doc, info.sheets[0].id, at.row, at.col).0
    };
    // C4 is 20 and C5 is 30: the first keeps the look of the table.
    assert_eq!(look("C4").fill, look("B4").fill);
    assert_eq!((look("C5").fill.as_deref(), look("C5").color.as_deref()), (Some("#ffc7ce"), Some("#9c0006")));
    assert_ne!(look("B5").fill, look("C5").fill);
    // A rule that only has a letter leaves the fill of the table.
    assert_eq!((look("D3").bold, look("D3").fill), (Some(true), look("B3").fill));
}
