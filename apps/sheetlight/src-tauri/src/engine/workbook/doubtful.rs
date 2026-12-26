//! Uses of functions that do not give here the result of Excel. In a file, its results tell; in
//! what is typed there is nothing to compare with, so they are listed here. Only those that give
//! another value: an error is already seen. The test says which ones the engine has corrected.
//!
//! What depends on the cells and not on the formula is not here: logical values joined to a text,
//! emoji in `LEN`. Nor what nobody would see, as the eighth digit of `XIRR` or the ninth of `BESSELY` (docs/qa/FINDINGS.md).

use super::outside::{names_in_english, Writing};

/// What Excel takes from Windows. The engine always does as in the USA.
#[derive(Clone, Copy)]
struct Windows {
    writing: Writing,
    english: bool,
}

/// Name of the function, and what its arguments have to be, in capitals.
type Rule = (&'static [&'static str], fn(&str, Windows) -> bool);

const RULES: [Rule; 6] = [
    // From the seventh digit.
    (&["BESSELJ"], |_, _| true),
    // Excel reads logical values and errors in its language.
    (&["COUNTIF", "COUNTIFS", "SUMIF", "SUMIFS", "AVERAGEIF", "AVERAGEIFS", "MAXIFS", "MINIFS"], |args, _| {
        texts(args).any(|text| matches!(text.trim_start_matches(['=', '<', '>']), "VERDADERO" | "FALSO" | "TRUE" | "FALSE") || text.contains("#N/"))
    }),
    (&["TEXT"], |args, windows| !windows.english && texts(args).any(|text| text.contains("MMM") || text.contains("DDD"))),
    (&["VALUE", "NUMBERVALUE"], |args, windows| {
        // With its separators said, it does not ask Windows.
        windows.writing.decimal != '.' && texts(args).count() == 1 && texts(args).any(|text| text.contains([',', '.']))
    }),
    (&["DATEVALUE"], |args, windows| !windows.writing.month_first && texts(args).any(|text| text.contains('/'))),
    (&["CELL"], |args, _| args.starts_with("\"ADDRESS\"") && args.contains('!')),
];

/// What is between quotes.
fn texts(args: &str) -> impl Iterator<Item = &str> {
    args.split('"').skip(1).step_by(2)
}

/// The functions of a formula whose result may not be the one of Excel.
pub(super) fn functions(formula: &str) -> Vec<&'static str> {
    functions_with(formula, Windows { writing: Writing::of_windows(), english: names_in_english() })
}

fn functions_with(formula: &str, windows: Windows) -> Vec<&'static str> {
    let mut found = Vec::new();
    let upper = formula.to_ascii_uppercase();
    for (names, applies) in RULES {
        for name in names {
            let calls = upper.match_indices(name).filter(|(at, _)| {
                let before = upper[..*at].chars().next_back();
                !before.is_some_and(|c| c.is_alphanumeric() || c == '.' || c == '_' || c == '"') && upper[at + name.len()..].starts_with('(')
            });
            if calls.into_iter().any(|(at, _)| applies(arguments(&upper[at + name.len() + 1..]), windows)) && !found.contains(name) {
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

    /// What Excel gives, in Spanish, with 1, 2, 3 and x in A1:A4, x, y, nothing and x in B1:B4, and TRUE and #N/A in C1:C2.
    const EXCEL: [(&str, &str, &str); 5] = [
        ("COUNTIF", "=COUNTIF(C1:C2,\"VERDADERO\")", "1"),
        ("COUNTIF", "=COUNTIF(C1:C2,\"TRUE\")", "0"),
        ("COUNTIF", "=COUNTIF(C1:C2,\"#N/A\")", "0"),
        ("COUNTIF", "=COUNTIF(C1:C2,\"#N/D\")", "1"),
        ("BESSELJ", "=BESSELJ(1.9,2)", "0.3299258286697852"),
    ];

    /// These had a rule until the engine was corrected.
    const CORRECTED: [(&str, &str); 16] = [
        ("=COUNTIF(B1:B4,\"<>x\")", "2"),
        ("=COUNTIFS(B1:B4,\"<>\"&B1)", "2"),
        ("=SUMIF(B1:B4,\"<>x\",A1:A4)", "5"),
        ("=SUMIFS(A1:A4,B1:B4,\"<>x\")", "5"),
        ("=AVERAGEIF(B1:B4,\"<>x\",A1:A4)", "2.5"),
        ("=AVERAGEIFS(A1:A4,B1:B4,\"<>x\")", "2.5"),
        ("=MAXIFS(A1:A4,B1:B4,\"<>x\")", "3"),
        ("=MINIFS(A3:A4,B3:B4,\"<>x\")", "3"),
        ("=LOOKUP(2,1/(B1:B4=\"x\"),A1:A4)", "x"),
        ("=CONVERT(68,\"F\",\"C\")", "20"),
        ("=HOUR(0.7499999)", "18"),
        ("=MINUTE(0.7499999)", "0"),
        ("=SECOND(0.7499999)", "0"),
        ("=DATEDIF(DATE(2024,2,29),DATE(2025,3,1),\"yd\")", "0"),
        ("=TEXT(1.25,\"# ?/?\")", "1 1/4"),
        ("=TEXT(\"a\",\"@@\")", "aa"),
    ];

    fn same(value: &CellValue, excel: &str) -> bool {
        match value {
            CellValue::Number { value } => excel.parse::<f64>().is_ok_and(|e| (e - value).abs() < 1e-9),
            CellValue::Text { value } => value == excel,
            _ => false,
        }
    }

    /// A rule whose function already gives the result of Excel has to be taken out.
    #[test]
    fn every_rule_is_still_needed() {
        let mut book = new_workbook().unwrap();
        let sheet = book.sheets()[0].id;
        let mut set = |row, col, input: &str| {
            let outcome = book.apply(&[EngineOp::SetCells { sheet, cells: vec![CellInput { row, col, input: input.into(), num_fmt: None, typed: None }] }]).unwrap();
            (outcome.doubtful, book.cell_details(sheet, CellAddress { row, col }).unwrap().value)
        };
        for (row, (a, b)) in [("1", "x"), ("2", "y"), ("3", ""), ("x", "x")].into_iter().enumerate() {
            set(row as u32, 0, a);
            set(row as u32, 1, b);
        }
        set(0, 2, "=TRUE()");
        set(1, 2, "=NA()");
        for (name, formula, excel) in EXCEL {
            let (doubtful, value) = set(9, 0, formula);
            assert_eq!(doubtful, [name], "{formula}");
            assert!(!same(&value, excel), "{formula} is right now: take out its rule");
        }
        for (formula, excel) in CORRECTED {
            let (doubtful, value) = set(9, 0, formula);
            assert!(doubtful.is_empty() && same(&value, excel), "{formula}: {value:?}");
        }
        for formula in ["=COUNTIF(B1:B4,\"<>\")", "=COUNTIF(A1:A4,\"<>3\")", "=COUNTIF(A:A,TRUE)", "=COUNTIF(A:A,TRUE())", "=SUMIFS(A:A,B:B,FALSE,A:A,\">1\")", "=LOOKUP(2,A1:A4)", "=CONVERT(1,\"km\",\"m\")", "=TEXT(1,\"0.00\")", "=LEN(\"HOUR(1)\")", "=DATEDIF(1,2,\"d\")"] {
            assert!(set(9, 0, formula).0.is_empty(), "{formula}");
        }
        assert_eq!(functions("=if(BesselJ(A1,2)>2,1,besselj(2,2))"), ["BESSELJ"]);
    }

    #[test]
    fn what_excel_takes_from_windows_depends_on_it() {
        let spain = Windows { writing: Writing::SPAIN, english: false };
        let usa = Windows { writing: Writing::USA, english: true };
        for (formula, name) in [
            ("=TEXT(A1,\"mmmm\")", "TEXT"),
            ("=TEXT(A1,\"dddd d\")", "TEXT"),
            ("=VALUE(\"1,234\")", "VALUE"),
            ("=NUMBERVALUE(\"1.5\")", "NUMBERVALUE"),
            ("=DATEVALUE(\"3/4/2024\")", "DATEVALUE"),
        ] {
            assert_eq!(functions_with(formula, spain), [name], "{formula}");
            assert!(functions_with(formula, usa).is_empty(), "{formula}");
        }
        for formula in ["=TEXT(A1,\"dd/mm/yyyy\")", "=VALUE(A1)", "=NUMBERVALUE(\"1.234,5\",\",\",\".\")", "=DATEVALUE(\"2024-04-03\")", "=CELL(\"address\",A1)", "=SUMIF(A1:A4,\"Madrid\")"] {
            assert!(functions_with(formula, spain).is_empty(), "{formula}");
        }
        assert_eq!(functions_with("=CELL(\"address\",Hoja2!A1)", usa), ["CELL"]);
    }
}
