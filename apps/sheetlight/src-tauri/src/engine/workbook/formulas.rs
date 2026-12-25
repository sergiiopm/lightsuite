//! Formulas the engine reads in a way that would give wrong results, put right before it works
//! them out:
//!
//! - `Table[[#This Row],[Price]]` becomes `$E$9`, and a copy of it in another row would go on
//!   reading row 9. The row is made relative.
//! - Names that stand for a constant (`VAT` = 0.21) are not known. The constant takes their place.
//! - The holidays of `WORKDAY` and what is inside `SUMPRODUCT` are taken as a single cell.

use std::collections::HashMap;

use ironcalc_base::types::{Cell, Workbook};

use crate::xlsx_package::package::Package;
use crate::xlsx_package::{a1, xml};

const THIS_ROW: &str = "[#This Row]";

pub(super) fn fix(bytes: &[u8], workbook: &mut Workbook) {
    if !workbook.tables.is_empty() {
        if let Ok(pkg) = Package::read(bytes) {
            for (index, (_, path)) in pkg.worksheets().iter().enumerate() {
                if let Some(text) = pkg.text(path) {
                    relative_rows(&text, workbook, index);
                }
            }
        }
    }
    let ids: Vec<u32> = workbook.worksheets.iter().map(|ws| ws.sheet_id).collect();
    for (index, id) in ids.into_iter().enumerate() {
        let constants = Constants::of(workbook, id);
        for formula in &mut workbook.worksheets[index].shared_formulas {
            if let Some(new) = constants.put_in(formula) {
                *formula = new;
            }
            if let Some(new) = whole_ranges(formula) {
                *formula = new;
            }
        }
    }
}

/// Cells (1-based) whose formula names the row it is in.
fn cells_of_this_row(sheet: &str) -> Vec<(i32, i32)> {
    let mut out = Vec::new();
    let cell_at = |at: usize| {
        let start = sheet[..at].rfind("<c ")?;
        let tag = &sheet[start..start + sheet[start..].find('>')? + 1];
        let cell = a1::parse_range(&xml::elements(&format!("{}/>", tag.trim_end_matches(['/', '>']))).first()?.attr("r")?)?;
        Some((cell.r0 as i32 + 1, cell.c0 as i32 + 1))
    };
    let mut shared: Vec<&str> = Vec::new();
    let mut from = 0;
    while let Some(at) = sheet[from..].find(THIS_ROW).map(|p| p + from) {
        out.extend(cell_at(at));
        let formula = sheet[..at].rfind("<f").unwrap_or(at);
        let tag = &sheet[formula..at];
        let tag = &tag[..tag.find('>').unwrap_or(0)];
        shared.extend(tag.find("si=\"").and_then(|p| tag[p + 4..].split('"').next()));
        from = sheet[at..].find("</f>").map_or(at + THIS_ROW.len(), |p| at + p);
    }
    for si in shared {
        let mark = format!("si=\"{si}\"");
        out.extend(sheet.match_indices(&mark).filter_map(|(at, _)| cell_at(at)));
    }
    out.sort_unstable();
    out.dedup();
    out
}

fn relative_rows(sheet: &str, workbook: &mut Workbook, index: usize) {
    let cells = cells_of_this_row(sheet);
    let Some(ws) = workbook.worksheets.get_mut(index).filter(|_| !cells.is_empty()) else { return };
    let mut known: HashMap<String, i32> = ws.shared_formulas.iter().enumerate().map(|(i, f)| (f.clone(), i as i32)).collect();
    for (row, col) in cells {
        let Some(old) = ws.sheet_data.cell(row, col).and_then(|c| c.get_formula()) else { continue };
        let Some(new) = ws.shared_formulas.get(old as usize).and_then(|f| relative_r1c1(f, row)) else { continue };
        let formulas = &mut ws.shared_formulas;
        let at = *known.entry(new).or_insert_with_key(|new| {
            formulas.push(new.clone());
            formulas.len() as i32 - 1
        });
        if let Some(Cell::CellFormula { f, .. } | Cell::ArrayFormula { f, .. }) = ws.sheet_data.cell_mut(row, col) {
            *f = at;
        }
    }
}

/// Goes through a formula outside its texts and quoted names, calling `f` at each place that a
/// word can start: it returns how much it takes and what goes there.
fn replace(formula: &str, mut f: impl FnMut(&str, Option<char>) -> Option<(usize, String)>) -> Option<String> {
    let mut out = String::with_capacity(formula.len());
    let mut previous: Option<char> = None;
    let mut quote: Option<char> = None;
    let mut changed = false;
    let mut at = 0;
    while let Some(c) = formula[at..].chars().next() {
        if let Some(q) = quote {
            quote = (c != q).then_some(q);
        } else if c == '"' || c == '\'' {
            quote = Some(c);
        } else if !previous.is_some_and(word) {
            if let Some((len, new)) = f(&formula[at..], previous) {
                out.push_str(&new);
                previous = formula[at..at + len].chars().last();
                at += len;
                changed = true;
                continue;
            }
        }
        out.push(c);
        previous = Some(c);
        at += c.len_utf8();
    }
    changed.then_some(out)
}

fn word(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | '\\')
}

fn digits(text: &str) -> usize {
    text.bytes().take_while(u8::is_ascii_digit).count()
}

/// `R9C4` as `R[0]C4`, in the notation the engine keeps.
fn relative_r1c1(formula: &str, row: i32) -> Option<String> {
    replace(formula, |rest, _| {
        let number = rest.strip_prefix('R')?;
        let len = digits(number);
        let same = number[..len].parse::<i32>().ok()? == row;
        (same && number[len..].starts_with('C')).then(|| (1 + len, "R[0]".to_string()))
    })
}

/// `$D$9` as `$D9`, in a formula of row 9.
pub(super) fn relative_a1(formula: &str, row: i32) -> Option<String> {
    replace(formula, |rest, _| {
        let column = rest.strip_prefix('$')?;
        let letters = column.bytes().take_while(u8::is_ascii_uppercase).count();
        let number = column[letters..].strip_prefix('$')?;
        let len = digits(number);
        let same = letters > 0 && number[..len].parse::<i32>().ok()? == row;
        same.then(|| (letters + len + 2, format!("${}{}", &column[..letters], &number[..len])))
    })
}

/// `Table[@Price]` and, inside the table, `[@Price]` written in full, as the engine wants them.
pub(super) fn long_this_row(formula: &str, own: Option<&str>) -> String {
    let mut out = String::new();
    let mut rest = formula;
    while let Some(at) = rest.find("[@") {
        let body = &rest[at + 2..];
        let mut depth = 0;
        let end = body.char_indices().find(|(_, c)| {
            depth += i32::from(*c == '[') - i32::from(*c == ']');
            depth < 0
        });
        let Some((end, _)) = end else { break };
        out.push_str(&rest[..at]);
        if !rest[..at].ends_with(word) {
            out.push_str(own.unwrap_or_default());
        }
        let column = &body[..end];
        out.push_str(&match column {
            "" => THIS_ROW.to_string(),
            c if c.starts_with('[') => format!("[{THIS_ROW},{c}]"),
            c => format!("[{THIS_ROW},[{c}]]"),
        });
        rest = &body[end + 1..];
    }
    out + rest
}

/// The names that stand for a constant in the formulas of a sheet, in lower case.
pub(super) struct Constants(HashMap<String, String>);

impl Constants {
    pub fn of(workbook: &Workbook, sheet_id: u32) -> Self {
        let mut out: HashMap<String, Option<String>> = HashMap::new();
        for name in &workbook.defined_names {
            let own = name.sheet_id == Some(sheet_id);
            if own || (name.sheet_id.is_none() && !out.contains_key(&name.name.to_lowercase())) {
                out.insert(name.name.to_lowercase(), constant(&name.formula));
            }
        }
        Constants(out.into_iter().filter_map(|(name, value)| Some((name, value?))).collect())
    }

    pub fn put_in(&self, formula: &str) -> Option<String> {
        if self.0.is_empty() {
            return None;
        }
        replace(formula, |rest, previous| {
            if matches!(previous, Some('!' | '[' | '@' | '#')) || !rest.starts_with(|c: char| c.is_alphabetic() || matches!(c, '_' | '\\')) {
                return None;
            }
            let len = rest.find(|c| !word(c)).unwrap_or(rest.len());
            let value = self.0.get(&rest[..len].to_lowercase())?;
            (!rest[len..].starts_with(['(', '!', '[', ':'])).then(|| (len, value.clone()))
        })
    }
}

/// The text of a name's formula when it is only a number, a text or a logical value.
fn constant(formula: &str) -> Option<String> {
    let formula = formula.trim_start_matches('=').trim();
    if let Some(text) = formula.strip_prefix('"').and_then(|t| t.strip_suffix('"')) {
        return (!text.replace("\"\"", "").contains('"')).then(|| formula.to_string());
    }
    if matches!(formula, "TRUE" | "FALSE") {
        return Some(formula.to_string());
    }
    let number = formula.strip_suffix('%').unwrap_or(formula);
    let written = number.starts_with(|c: char| c.is_ascii_digit() || matches!(c, '-' | '+' | '.'));
    (written && number.parse::<f64>().is_ok()).then(|| if number == formula && !number.starts_with(['-', '+']) { formula.to_string() } else { format!("({formula})") })
}

/// `WORKDAY(a,b,@R1C1:R3C1)` without the `@`, and the same inside `SUMPRODUCT`, which always works
/// with whole ranges.
fn whole_ranges(formula: &str) -> Option<String> {
    let mut out = formula.to_string();
    let mut from = 0;
    while let Some(start) = out[from..].find("SUMPRODUCT(").map(|p| p + from + "SUMPRODUCT(".len()) {
        from = start;
        let (mut depth, mut quote) = (0, None);
        let end = out[start..].char_indices().find(|(_, c)| {
            match (quote, c) {
                (Some(q), c) if *c == q => quote = None,
                (Some(_), _) => {}
                (None, '"' | '\'') => quote = Some(*c),
                (None, '(') => depth += 1,
                (None, ')') => depth -= 1,
                _ => {}
            }
            depth < 0
        });
        let end = start + end.map_or(out.len() - start, |e| e.0);
        // The engine puts them before the ranges and nowhere else.
        if let Some(inside) = replace(&out[start..end], |rest, _| rest.starts_with('@').then(|| (1, String::new()))) {
            out.replace_range(start..end, &inside);
        }
    }
    for (name, position) in [("WORKDAY(", 2), ("WORKDAY.INTL(", 3)] {
        let mut from = 0;
        while let Some(start) = out[from..].find(name).map(|p| p + from + name.len()) {
            from = start;
            let (mut depth, mut argument, mut quoted) = (0, 0, false);
            for (at, c) in out[start..].char_indices().collect::<Vec<_>>() {
                match c {
                    '"' => quoted = !quoted,
                    _ if quoted => {}
                    '(' | '{' => depth += 1,
                    ')' | '}' if depth == 0 => break,
                    ')' | '}' => depth -= 1,
                    ',' if depth == 0 => {
                        argument += 1;
                        if argument == position {
                            if out[start + at + 1..].starts_with('@') {
                                out.remove(start + at + 1);
                            }
                            break;
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    (out != formula).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_become_relative() {
        assert_eq!(relative_r1c1("R9C4*SUM(R9C5:R9C6)+R10C4&\"R9C4\"", 9).unwrap(), "R[0]C4*SUM(R[0]C5:R[0]C6)+R10C4&\"R9C4\"");
        assert_eq!(relative_r1c1("Datos!R9C4+'R9C4'!R9C1", 9).unwrap(), "Datos!R[0]C4+'R9C4'!R[0]C1");
        assert_eq!(relative_r1c1("VAR9C4+R[1]C4", 9), None);
        assert_eq!(relative_a1("=$D$9*$E$19+D9", 9).unwrap(), "=$D9*$E$19+D9");
    }

    #[test]
    fn short_forms_of_this_row() {
        assert_eq!(long_this_row("=[@Uds]*T[@[Precio neto]]", Some("P")), "=P[[#This Row],[Uds]]*T[[#This Row],[Precio neto]]");
        assert_eq!(long_this_row("=SUM(T[@[a]:[b]])", None), "=SUM(T[[#This Row],[a]:[b]])");
    }

    #[test]
    fn names_of_constants() {
        let names = Constants(HashMap::from([("iva".to_string(), "0.21".to_string())]));
        assert_eq!(names.put_in("SUM(A1)*(1+IVA)").unwrap(), "SUM(A1)*(1+0.21)");
        assert_eq!(names.put_in("\"IVA\"&IVA(1)&IVA2&'IVA'!A1&IVA!A1&T[IVA]"), None);
        for (formula, value) in [("0.21", Some("0.21")), ("=-5", Some("(-5)")), ("21%", Some("(21%)")), ("\"a \"\"b\"\"\"", Some("\"a \"\"b\"\"\"")), ("Datos!$A$1", None), ("\"a\"&\"b\"", None), ("inf", None)] {
            assert_eq!(constant(formula).as_deref(), value, "{formula}");
        }
    }

    #[test]
    fn ranges_stay_whole() {
        assert_eq!(whole_ranges("WORKDAY(R1C1,MAX(1,2),@R1C1:R3C1)").unwrap(), "WORKDAY(R1C1,MAX(1,2),R1C1:R3C1)");
        assert_eq!(whole_ranges("WORKDAY.INTL(1,2,\"0,1\",@R1C1:R3C1)+1").unwrap(), "WORKDAY.INTL(1,2,\"0,1\",R1C1:R3C1)+1");
        assert_eq!(whole_ranges("WORKDAY(1,@A,3)"), None);
        assert_eq!(whole_ranges("SUMPRODUCT((WEEKDAY(@R3C1:R9C1,2)<6)*(R3C2:R9C2=\"@)\"))+@R1C1:R2C1").unwrap(), "SUMPRODUCT((WEEKDAY(R3C1:R9C1,2)<6)*(R3C2:R9C2=\"@)\"))+@R1C1:R2C1");
    }

    #[test]
    fn cells_that_name_their_row() {
        let sheet = r#"<c r="A2" s="1"><f>T[[#This Row],[x]]*T[[#This Row],[y]]</f><v>1</v></c><c r="B2"><f>SUM(T[x])</f></c><c r="C2"><f t="shared" ref="C2:C3" si="4">T[[#This Row],[x]]</f></c><c r="C3"><f t="shared" si="4"/></c>"#;
        assert_eq!(cells_of_this_row(sheet), [(2, 1), (2, 3), (3, 3)]);
    }
}
