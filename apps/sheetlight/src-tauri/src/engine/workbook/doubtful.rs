//! Uses of functions that do not give here the result of Excel. In a file, its results tell; in
//! what is typed there is nothing to compare with, so they are listed here. Only those that give
//! another value: an error is already seen. The test says which ones the engine has corrected.

/// Name of the function, and what its arguments have to be.
type Rule = (&'static [&'static str], fn(&str) -> bool);

const RULES: [Rule; 7] = [
    // It leaves out the empty cells.
    (&["COUNTIF", "COUNTIFS", "SUMIF", "SUMIFS", "AVERAGEIF", "AVERAGEIFS", "MAXIFS", "MINIFS"], is_not_text),
    (&["LOOKUP"], |args| args.contains("1/(")),
    (&["CONVERT"], |args| ["\"F\"", "\"fah\"", "\"Rank\"", "\"Reau\""].iter().any(|unit| args.contains(unit))),
    // They round down the parts of a second.
    (&["HOUR", "MINUTE", "SECOND"], |_| true),
    (&["DATEDIF"], |args| args.to_ascii_lowercase().contains("\"yd\"")),
    (&["TEXT"], |args| ["?/", "#/", "@@"].iter().any(|format| args.contains(format))),
    (&["BESSELJ", "BESSELY"], |_| true),
];

/// `"<>text"` or `"<>"&A1`.
fn is_not_text(args: &str) -> bool {
    args.match_indices("\"<>").any(|(at, found)| {
        let rest = &args[at + found.len()..];
        match rest.strip_prefix('"') {
            Some(after) => after.trim_start().starts_with('&'),
            None => !rest.starts_with(|c: char| c.is_ascii_digit() || c == '-'),
        }
    })
}

/// The functions of a formula whose result may not be the one of Excel.
pub(super) fn functions(formula: &str) -> Vec<&'static str> {
    let mut found = Vec::new();
    let upper = formula.to_ascii_uppercase();
    for (names, applies) in RULES {
        for name in names {
            let calls = upper.match_indices(name).filter(|(at, _)| {
                let before = upper[..*at].chars().next_back();
                !before.is_some_and(|c| c.is_alphanumeric() || c == '.' || c == '_' || c == '"') && upper[at + name.len()..].starts_with('(')
            });
            if calls.into_iter().any(|(at, _)| applies(arguments(&formula[at + name.len() + 1..]))) && !found.contains(name) {
                found.push(*name);
            }
        }
    }
    found
}

/// Until the parenthesis that closes the function.
fn arguments(text: &str) -> &str {
    let (mut depth, mut quoted) = (0, false);
    for (at, c) in text.char_indices() {
        match c {
            '"' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted && depth == 0 => return &text[..at],
            ')' if !quoted => depth -= 1,
            _ => {}
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::super::io::new_workbook;
    use super::super::DocumentBackend;
    use super::*;
    use crate::engine::types::*;

    /// What Excel gives with 1, 2, 3 and x in A1:A4, and x, y, nothing and x in B1:B4.
    const EXCEL: [(&str, &str, &str); 18] = [
        ("COUNTIF", "=COUNTIF(B1:B4,\"<>x\")", "2"),
        ("COUNTIFS", "=COUNTIFS(B1:B4,\"<>\"&B1)", "2"),
        ("SUMIF", "=SUMIF(B1:B4,\"<>x\",A1:A4)", "5"),
        ("SUMIFS", "=SUMIFS(A1:A4,B1:B4,\"<>x\")", "5"),
        ("AVERAGEIF", "=AVERAGEIF(B1:B4,\"<>x\",A1:A4)", "2.5"),
        ("AVERAGEIFS", "=AVERAGEIFS(A1:A4,B1:B4,\"<>x\")", "2.5"),
        ("MAXIFS", "=MAXIFS(A1:A4,B1:B4,\"<>x\")", "3"),
        ("MINIFS", "=MINIFS(A3:A4,B3:B4,\"<>x\")", "3"),
        ("LOOKUP", "=LOOKUP(2,1/(B1:B4=\"x\"),A1:A4)", "x"),
        ("CONVERT", "=CONVERT(68,\"F\",\"C\")", "20"),
        ("HOUR", "=HOUR(0.7499999)", "18"),
        ("MINUTE", "=MINUTE(0.7499999)", "0"),
        ("SECOND", "=SECOND(0.7499999)", "0"),
        ("DATEDIF", "=DATEDIF(DATE(2024,2,29),DATE(2025,3,1),\"yd\")", "0"),
        ("TEXT", "=TEXT(1.25,\"# ?/?\")", "1 1/4"),
        ("TEXT", "=TEXT(\"a\",\"@@\")", "aa"),
        ("BESSELJ", "=BESSELJ(1.9,2)", "0.3299258286697852"),
        ("BESSELY", "=BESSELY(2.5,1)", "0.14591813750831"),
    ];

    /// A rule whose function already gives the result of Excel has to be taken out.
    #[test]
    fn every_rule_is_still_needed() {
        let mut book = new_workbook().unwrap();
        let sheet = book.sheets()[0].id;
        let mut set = |row, col, input: &str| {
            let outcome = book.apply(&[EngineOp::SetCells { sheet, cells: vec![CellInput { row, col, input: input.into(), num_fmt: None }] }]).unwrap();
            (outcome.doubtful, book.cell_details(sheet, CellAddress { row, col }).unwrap().value)
        };
        for (row, (a, b)) in [("1", "x"), ("2", "y"), ("3", ""), ("x", "x")].into_iter().enumerate() {
            set(row as u32, 0, a);
            set(row as u32, 1, b);
        }
        for (name, formula, excel) in EXCEL {
            let (doubtful, value) = set(9, 0, formula);
            assert_eq!(doubtful, [name], "{formula}");
            let same = match &value {
                CellValue::Number { value } => excel.parse::<f64>().is_ok_and(|e| (e - value).abs() < 1e-9),
                CellValue::Text { value } => value == excel,
                _ => false,
            };
            assert!(!same, "{formula} is right now: take out its rule");
        }
        for formula in ["=COUNTIF(B1:B4,\"<>\")", "=COUNTIF(A1:A4,\"<>3\")", "=LOOKUP(2,A1:A4)", "=CONVERT(1,\"km\",\"m\")", "=TEXT(1,\"0.00\")", "=LEN(\"HOUR(1)\")", "=DATEDIF(1,2,\"d\")"] {
            assert!(set(9, 0, formula).0.is_empty(), "{formula}");
        }
        assert_eq!(functions("=if(hour(A1)>2,SUMIF(A:A,\"<>\"&b1),Hour(2))"), ["SUMIF", "HOUR"]);
    }
}
