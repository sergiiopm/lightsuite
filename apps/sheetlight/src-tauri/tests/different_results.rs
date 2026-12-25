//! The warning of the formulas that give something else than in Excel.

mod common;

use common::actor::Actor;
use common::book::book;
use sheetlight_lib::engine::types::*;

fn warned(name: &str, rows: &[&str]) -> (u32, Vec<String>) {
    let rows: String = rows.iter().enumerate().map(|(i, cells)| format!("<row r=\"{}\">{cells}</row>", i + 1)).collect();
    let info = Actor::start().open(&book(name, &format!("<sheetData>{rows}</sheetData>"))).unwrap();
    let warning = info.warnings.iter().find(|w| w.feature == FidelityFeature::Formulas);
    warning.map_or((0, Vec::new()), |w| (w.count, w.cells.clone()))
}

/// The results of B1 and B2 are wrong in the file on purpose.
const WRONG: [&str; 2] = ["<c r=\"A1\"><v>2</v></c><c r=\"B1\"><f>A1+1</f><v>4</v></c>", "<c r=\"A2\"><v>3</v></c><c r=\"B2\"><f>SUM(A1:A2)</f><v>7</v></c>"];

#[test]
fn a_date_does_not_silence_the_others() {
    let both = (2, vec!["A!B1".to_string(), "A!B2".to_string()]);
    assert_eq!(warned("different", &WRONG), both);
    let today = "<c r=\"D3\"><f>TODAY()</f><v>45000</v></c><c r=\"E3\"><f>D3+1</f><v>45001</v></c>";
    let more = "<c r=\"D4\"><f>SUM($D$1:$E$3)</f><v>90001</v></c><c r=\"E4\"><f>IF(D4&gt;0,E3,1)</f><v>45001</v></c><c r=\"F4\"><f ca=\"1\">INDIRECT(\"D\"&amp;3)</f><v>45000</v></c>";
    assert_eq!(warned("different-today", &[WRONG[0], WRONG[1], today, more]), both);
    // It only reads the wrong ones, and is as wrong as them.
    assert_eq!(warned("different-chain", &[WRONG[0], WRONG[1], today, "<c r=\"D4\"><f>B1*2</f><v>8</v></c>"]).0, 3);
    assert_eq!(warned("different-none", &[today]), (0, Vec::new()));
}
