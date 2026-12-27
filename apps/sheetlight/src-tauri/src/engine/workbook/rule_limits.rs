//! What Excel does not open in the formula of a conditional format, although a cell can have it.
//! Asked to Excel (`qa.ps1 refused`); the answer is in `tests/corpus/refused-rules.json`.

use std::collections::HashMap;
use std::sync::LazyLock;

/// How many arguments each function takes, asked to Excel too (`qa.ps1 counts`): the least, the most,
/// the step between them when they go in pairs, and one number more that is right too.
static COUNTS: LazyLock<HashMap<String, Vec<usize>>> = LazyLock::new(|| serde_json::from_str(include_str!("../../../../src/editor/excel-counts.json")).unwrap_or_default());

/// Of a text in a formula, in UTF-16 units.
pub(super) const MAX_TEXT: usize = 255;
/// Of a whole formula, as it is written in the file.
pub(super) const MAX_FORMULA: usize = 8192;

pub(super) const LONG_TEXT: &str = "Un texto no puede tener más de 255 caracteres aquí, como en Excel.";
pub(super) const LONG_FORMULA: &str = "La fórmula es demasiado larga. El máximo son 8192 caracteres, como en Excel.";
const UNION: &str = "Excel no admite aquí uniones de celdas, como (A1;B1).";
const INTERSECTION: &str = "Excel no admite aquí intersecciones de celdas, como A1:B2 B1:B3.";
const NOT_CELLS: &str = "Hay unas celdas mal escritas en esta fórmula.";
const NOT_NUMBER: &str = "Hay un número demasiado grande o demasiado pequeño en esta fórmula.";
const NOT_TEXT: &str = "Hay caracteres que Excel no admite.";
pub(super) const NO_NAME: &str = "Hay un nombre o una función que no existe en esta fórmula.";
const ARGUMENTS: &str = "Una función tiene argumentos de más o de menos en esta fórmula.";
const LAMBDAS: &str = "Aquí no se pueden usar LET ni LAMBDA.";
pub(super) const FOREIGN: &str = "Excel no admite aquí tablas, matrices escritas a mano ni otros libros.";

#[derive(Clone, Copy, PartialEq)]
enum Before {
    /// The beginning, an operator, a comma or an opened parenthesis.
    Open,
    /// A name, a reference or a number, whose parenthesis would be the one of a function.
    Word,
    /// A text or a closed parenthesis.
    Closed,
}

/// A parenthesis that is open.
#[derive(Default)]
struct Opened {
    /// Empty when it is not the one of a function.
    function: String,
    commas: usize,
    filled: bool,
}

impl Opened {
    fn is_right(&self) -> bool {
        let Some(count) = COUNTS.get(&self.function) else { return true };
        let (least, most) = (count[0], count[1]);
        let (step, given) = (count.get(2).copied().unwrap_or(1), if self.filled || self.commas > 0 { self.commas + 1 } else { 0 });
        count.get(3) == Some(&given) || (given >= least && given <= most && (given - least) % step == 0)
    }
}

/// What no workbook can have in a text. Excel does not open it in the formula of a rule.
pub(super) fn bad_characters(text: &str) -> Option<&'static str> {
    text.chars().any(|c| c.is_control() && c != '\n' && c != '\t' || matches!(c, '\u{fffe}' | '\u{ffff}')).then_some(NOT_TEXT)
}

/// Whether a name is one that only means something in the macros of Excel 4, or a cell as `R1C1`.
fn foreign_name(word: &str, function: bool) -> bool {
    let upper = word.to_ascii_uppercase();
    if function {
        return upper.starts_with("GET.") || upper == "EVALUATE";
    }
    let numbers = |text: &str| text.bytes().all(|b| b.is_ascii_digit());
    upper.strip_prefix('R').is_some_and(|rest| rest.split_once('C').is_some_and(|(row, col)| !row.is_empty() && numbers(row) && numbers(col)))
}

/// Whether a formula says one of these names, outside texts and quoted sheets.
pub(super) fn says_one_of(formula: &str, names: &[String]) -> bool {
    let mut quote = None;
    let bare: String = formula
        .chars()
        .map(|c| match quote {
            Some(q) => {
                quote = Some(q).filter(|q| *q != c);
                ' '
            }
            None if matches!(c, '"' | '\'') => {
                quote = Some(c);
                ' '
            }
            None => c,
        })
        .collect();
    let words = bare.split(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '.' | '\\' | '?' | '!')));
    words.into_iter().any(|word| names.iter().any(|name| name.to_lowercase() == word.to_lowercase()))
}

/// Why Excel would not open a formula, written as in the file.
pub(super) fn problem(formula: &str) -> Option<&'static str> {
    if formula.encode_utf16().count() > MAX_FORMULA {
        return Some(LONG_FORMULA);
    }
    let (mut open, mut last): (Vec<Opened>, String) = (Vec::new(), String::new());
    if let Some(problem) = bad_characters(formula) {
        return Some(problem);
    }
    let (mut before, mut spaced) = (Before::Open, false);
    // The last sign of a range that has not been followed by an operator.
    let mut in_range = false;
    let mut chars = formula.chars().peekable();
    while let Some(c) = chars.next() {
        // Two operands with only a space between them.
        let starts = c.is_alphanumeric() || matches!(c, '_' | '\\' | '$' | '\'' | '"' | '(');
        if starts && spaced && before != Before::Open {
            return Some(INTERSECTION);
        }
        spaced = false;
        if let Some(inside) = open.last_mut().filter(|_| !c.is_whitespace() && !matches!(c, ')' | ',')) {
            inside.filled = true;
        }
        match c {
            '"' | '\'' => {
                let mut units = 0;
                while let Some(inside) = chars.next() {
                    if inside == c && chars.next_if_eq(&c).is_none() {
                        break;
                    }
                    units += inside.len_utf16();
                }
                if c == '"' && units > MAX_TEXT {
                    return Some(LONG_TEXT);
                }
                // After the name of a sheet comes its reference.
                before = if c == '"' { Before::Closed } else { Before::Open };
            }
            '[' | '{' | '#' => return Some(FOREIGN),
            '(' => {
                open.push(Opened { function: if before == Before::Word { std::mem::take(&mut last) } else { String::new() }, ..Opened::default() });
                before = Before::Open;
            }
            ')' => {
                if open.pop().is_some_and(|of| !of.is_right()) {
                    return Some(ARGUMENTS);
                }
                before = Before::Closed;
            }
            ',' => match open.last_mut().filter(|of| !of.function.is_empty()) {
                Some(of) => {
                    of.commas += 1;
                    before = Before::Open;
                }
                None => return Some(UNION),
            },
            ':' if before == Before::Closed || in_range => return Some(NOT_CELLS),
            ':' => {
                in_range = true;
                before = Before::Open;
                continue;
            }
            c if c.is_whitespace() => {
                spaced = true;
                continue;
            }
            c if c.is_ascii_digit() || c == '.' => {
                let mut number = String::from(c);
                while let Some(more) = chars.next_if(|n| n.is_ascii_digit() || *n == '.' || (matches!(n, 'e' | 'E'))) {
                    number.push(more);
                    if matches!(more, 'e' | 'E') {
                        number.extend(chars.next_if(|n| matches!(n, '+' | '-')));
                    }
                }
                if number.parse::<f64>().is_ok_and(|n| n.is_infinite() || n.is_subnormal()) {
                    return Some(NOT_NUMBER);
                }
                before = Before::Word;
                continue;
            }
            c if starts => {
                let mut word = String::from(c);
                while let Some(more) = chars.next_if(|n| n.is_alphanumeric() || matches!(n, '_' | '.' | '$' | '\\' | '?')) {
                    word.push(more);
                }
                let function = word.to_ascii_uppercase().replace("_XLFN.", "");
                if chars.peek() == Some(&'(') && matches!(&*function, "LET" | "LAMBDA") {
                    return Some(LAMBDAS);
                }
                if chars.peek() != Some(&'!') && foreign_name(&word, chars.peek() == Some(&'(')) {
                    return Some(NO_NAME);
                }
                // A range that ends in what a function gives.
                if in_range && chars.peek() == Some(&'(') {
                    return Some(NOT_CELLS);
                }
                last = function.replace("_XLWS.", "");
                before = Before::Word;
                continue;
            }
            '%' => before = Before::Closed,
            '!' => {
                before = Before::Open;
                continue;
            }
            _ => before = Before::Open,
        }
        in_range = false;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unions_and_intersections_are_found_and_nothing_else() {
        for good in ["SUM( A1 , B1 ) + 1", "(A1) + (B1)", "IF(A1,,1)", "'a, b (c)'!$A$1", "\"a b, (c\"", "\"a\"\"b c\"&\"d\"", "COUNTIF($A:$A, A1) > 1", "50% + 1", "'It''s'!A1 = 1", "MOD(ROW(),2)=0", "_xlfn.IFS(A1,1)", "SUM($A$1:$B$2,C1:C2)", "Hoja1!A1:B2", "1E-5+2.5e3", "SUM(1:1)", "RC10+1"] {
            assert_eq!(problem(good), None, "{good}");
        }
        for (bad, why) in [
            ("SUM((A1,B1))", UNION), ("(A1,B1)", UNION), ("A1,B1", UNION), ("INDEX((A1:A2,B1:B2),1,1,2)", UNION), ("SUM(A1:B2 B1:B3)", INTERSECTION), ("SUM((A1:B2) (B1:B3))", INTERSECTION),
            ("SUM(OFFSET(A1,0,0,2,2) $B$1)", INTERSECTION), ("SUM(Uno 'Hoja 1'!A1)", INTERSECTION), ("SUM({1,2})", FOREIGN), ("SUM(Tabla1[Uno])", FOREIGN), ("ISNA(#N/A)", FOREIGN),
            ("SUM(A1:A2:B3)", NOT_CELLS), ("SUM((A1):(B2))", NOT_CELLS), ("SUM(A1:INDEX(A1:A5,2))", NOT_CELLS), ("ABS()", ARGUMENTS), ("ABS(1,2)", ARGUMENTS), ("SUMIFS(A1:A2,A1:A2)", ARGUMENTS), ("_xlfn.IFS(1)", ARGUMENTS), ("1E-320", NOT_NUMBER), ("SUM(R1C1)", NO_NAME), ("GET.CELL(1,A1)", NO_NAME), ("\"a\u{7}\"", NOT_TEXT),
        ] {
            assert_eq!(problem(bad), Some(why), "{bad}");
        }
        let text = |units: usize| format!("LEN(\"{}\")", "a".repeat(units));
        assert_eq!((problem(&text(255)), problem(&text(256))), (None, Some(LONG_TEXT)));
    }
}
