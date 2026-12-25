//! Formulas the engine reads in a way that would give wrong results, put right before it works
//! them out:
//!
//! - `Table[[#This Row],[Price]]` becomes `$E$9`, and a copy of it in another row would go on
//!   reading row 9. The row is made relative.
//! - Names that stand for a constant (`VAT` = 0.21) are not known. The constant takes their place.
//! - The holidays of `WORKDAY` and what is inside `SUMPRODUCT` are taken as a single cell.

use std::collections::HashMap;

use ironcalc_base::expressions::utils::{column_to_number, number_to_column};
use ironcalc_base::types::{Cell, StoredFormula, Workbook};

use crate::engine::types::{MAX_COLS, MAX_ROWS};
use crate::xlsx_package::package::Package;
use crate::xlsx_package::{a1, xml};

const THIS_ROW: &str = "[#This Row]";

pub(super) fn fix(pkg: &Package, workbook: &mut Workbook) {
    if !workbook.tables.is_empty() {
        for (index, (_, path)) in pkg.worksheets().iter().enumerate() {
            if let Some(text) = pkg.view(path) {
                relative_rows(&text, workbook, index);
            }
        }
    }
    let ids: Vec<u32> = workbook.worksheets.iter().map(|ws| ws.sheet_id).collect();
    for (index, id) in ids.into_iter().enumerate() {
        let constants = Constants::of(workbook, id);
        for formula in &mut workbook.worksheets[index].shared_formulas {
            let StoredFormula::Valid(formula) = formula else { continue };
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

/// A formula in the notation the engine keeps, unless it could not be read.
pub(super) fn text(formula: &StoredFormula) -> Option<&str> {
    match formula {
        StoredFormula::Valid(text) => Some(text),
        StoredFormula::Invalid(_) => None,
    }
}

fn relative_rows(sheet: &str, workbook: &mut Workbook, index: usize) {
    let cells = cells_of_this_row(sheet);
    let Some(ws) = workbook.worksheets.get_mut(index).filter(|_| !cells.is_empty()) else { return };
    let mut known: HashMap<StoredFormula, i32> = ws.shared_formulas.iter().enumerate().map(|(i, f)| (f.clone(), i as i32)).collect();
    for (row, col) in cells {
        let Some(old) = ws.sheet_data.cell(row, col).and_then(|c| c.get_formula()) else { continue };
        let Some(new) = ws.shared_formulas.get(old as usize).and_then(|f| relative_r1c1(text(f)?, row)).map(StoredFormula::Valid) else { continue };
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

/// One corner of a reference (`$AA41`, `AA`, `41`): column and row, each with its `$`.
#[derive(Clone, Copy)]
struct Corner {
    col: Option<(i32, bool)>,
    row: Option<(i32, bool)>,
}

impl Corner {
    /// The corner that `text` starts with, and its length.
    fn read(text: &str) -> Option<(Corner, usize)> {
        let part = |at: usize, is: fn(&u8) -> bool| {
            let fixed = text[at..].starts_with('$');
            let start = at + usize::from(fixed);
            let len = text.as_bytes()[start..].iter().take_while(|b| is(b)).count();
            (len > 0).then(|| (&text[start..start + len], fixed, start + len))
        };
        let col = part(0, u8::is_ascii_uppercase);
        let after = col.map_or(0, |c| c.2);
        let row = part(after, u8::is_ascii_digit);
        let end = row.map_or(after, |r| r.2);
        let corner = Corner {
            col: match col {
                Some((name, fixed, _)) => Some((column_to_number(name).ok()?, fixed)),
                None => None,
            },
            row: match row {
                Some((number, fixed, _)) => Some((number.parse().ok().filter(|r| (1..=MAX_ROWS as i32).contains(r))?, fixed)),
                None => None,
            },
        };
        (end > 0).then_some((corner, end))
    }

    fn is_cell(&self) -> bool {
        self.col.is_some() && self.row.is_some()
    }

    fn is_relative(&self) -> bool {
        self.col.is_none_or(|c| !c.1) && self.row.is_none_or(|r| !r.1)
    }

    fn moved(&self, by: (i32, i32)) -> Option<String> {
        let mut out = String::new();
        if let Some((col, fixed)) = self.col {
            let col = if fixed { col } else { col + by.1 };
            out += if fixed { "$" } else { "" };
            out += &(1..=MAX_COLS as i32).contains(&col).then(|| number_to_column(col))??;
        }
        if let Some((row, fixed)) = self.row {
            let row = if fixed { row } else { row + by.0 };
            out += if fixed { "$" } else { "" };
            out += &(1..=MAX_ROWS as i32).contains(&row).then(|| row.to_string())?;
        }
        Some(out)
    }

    /// The corner as far from `to` in rows as it is from `from` in columns, and the other way.
    fn turned(&self, from: (i32, i32), to: (i32, i32)) -> Option<String> {
        let mut out = String::new();
        if let Some((row, fixed)) = self.row {
            let col = row - from.0 + to.1;
            out += if fixed { "$" } else { "" };
            out += &(1..=MAX_COLS as i32).contains(&col).then(|| number_to_column(col))??;
        }
        if let Some((col, fixed)) = self.col {
            let row = col - from.1 + to.0;
            out += if fixed { "$" } else { "" };
            out += &(1..=MAX_ROWS as i32).contains(&row).then(|| row.to_string())?;
        }
        Some(out)
    }
}

/// A formula of the cell `from` pasted transposed in the cell `to` (row, column). As in Excel, a
/// reference turns when one of its corners is relative, and stays as it is otherwise.
pub(super) fn transposed(formula: &str, from: (i32, i32), to: (i32, i32)) -> String {
    let turned = change(formula, |first, second| {
        let corners = [Some(first), second];
        let turns = match second {
            Some(last) if !first.is_cell() => first.is_relative() && last.is_relative(),
            _ => corners.iter().flatten().any(Corner::is_relative),
        };
        turns.then(|| corners.iter().flatten().map(|c| c.turned(from, to)).collect())
    });
    turned.unwrap_or_else(|| formula.to_string())
}

/// A formula pasted `by` (rows, columns) away: what is relative moves, and what falls out of the
/// sheet is `#REF!`.
pub(super) fn moved(formula: &str, by: (i32, i32)) -> String {
    let new = change(formula, |first, second| Some([Some(first), second].iter().flatten().map(|c| c.moved(by)).collect()));
    new.unwrap_or_else(|| formula.to_string())
}

/// The formula with other references. `to` gives the corners of the new one: `None` when it stays,
/// and a corner that is `None` when it is out of the sheet.
fn change(formula: &str, to: impl Fn(Corner, Option<Corner>) -> Option<Option<Vec<String>>>) -> Option<String> {
    replace(formula, |rest, previous| {
        if matches!(previous, Some('$' | '[' | '@' | '#')) {
            return None;
        }
        let (first, len) = Corner::read(rest)?;
        let second = rest[len..].strip_prefix(':').and_then(Corner::read);
        let second = second.filter(|(c, _)| c.col.is_some() == first.col.is_some() && c.row.is_some() == first.row.is_some());
        if second.is_none() && !first.is_cell() {
            return None;
        }
        let end = len + second.map_or(0, |(_, l)| l + 1);
        if rest[end..].starts_with(|c| word(c) || matches!(c, '(' | '!' | '[' | '$')) {
            return None;
        }
        Some((
            end,
            match to(first, second.map(|(c, _)| c)) {
                // Taken whole, so that its second half is not looked at on its own.
                None => rest[..end].to_string(),
                Some(corners) => corners.map_or_else(|| "#REF!".to_string(), |c| c.join(":")),
            },
        ))
    })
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
    fn references_move_with_a_copy() {
        assert_eq!(moved("=B3*2+$B$3+B$3&\"B3\"+SUM(A1:B2,C:C,$4:5)+LOG10(A9)", (10, 1)), "=C13*2+$B$3+C$3&\"B3\"+SUM(B11:C12,D:D,$4:15)+LOG10(B19)");
        assert_eq!(moved("=A1+B5+SUM(A2:B9)", (-2, 0)), "=#REF!+B3+SUM(#REF!)");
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

    /// Every line checked in Excel: a formula of AD40 pasted transposed in BF80, or as noted.
    #[test]
    fn transposes_references_as_excel_does() {
        let turn = |f: &str, row: i32| transposed(f, (row, 30), (80, 58 + row - 40));
        assert_eq!(turn("=$AA41+AA$41", 40), "=$AA41+AA$41");
        assert_eq!(turn("=SUM(AA41:AC42)", 42), "=SUM(BG77:BH79)");
        assert_eq!(turn("=SUM(AA41:$AC42)", 43), "=SUM(BG77:BH$79)");
        assert_eq!(turn("=SUM($AA41:$AC42)", 44), "=SUM($AA41:$AC42)");
        assert_eq!(turn("=SUM($AA:AB)", 47), "=SUM($AA:AB)");
        assert_eq!(turn("=SUM(AA$41:AA43)", 48), "=SUM($BG77:BI77)");
        assert_eq!(turn("=SUM($AA$41:AA43)", 49), "=SUM($BG$77:BI77)");
        assert_eq!(transposed("=Hoja1!D5&\"D5\"&LOG10(D5)", (19, 6), (30, 17)), "=Hoja1!C28&\"D5\"&LOG10(C28)");
        assert_eq!(transposed("=A1+$A$1", (10, 6), (30, 8)), "=#REF!+$A$1");
        // Whole columns become whole rows (Excel leaves most of the row).
        assert_eq!(turn("=SUM(AA:AA)", 45), "=SUM(77:77)");
    }
}
