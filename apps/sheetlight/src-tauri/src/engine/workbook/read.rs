//! Reading an `.xlsx` fast.
//!
//! Nearly all of a big workbook is cells that hold only a number, a text or a format, and the
//! engine's importer spends most of its time on them. Here they are read directly, a sheet in
//! several threads, and the importer gets the same package without them: arrays, styles, tables
//! and whatever is not plain go through it as always. Of the formulas that are the same one in
//! many cells, it gets the first; and it gets no texts when no cell of its own needs them. The
//! result is the same workbook, and any doubt about a sheet leaves all of it to the importer.

use std::collections::HashMap;
use std::ops::Range;

use ironcalc::error::XlsxError;
use ironcalc::import::load_from_xlsx_bytes_cached;
use ironcalc_base::types::{Cell, FormulaValue, Workbook};

use super::io::{parse_error, DEFAULT_TIMEZONE, MODEL_LOCALE};
use crate::engine::types::{CellRange, EngineResult, MAX_COLS, MAX_ROWS};
use crate::xlsx_package::a1;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::xml;

const STRINGS: &str = "xl/sharedStrings.xml";

/// Text of cells that is worth a thread.
const PER_THREAD: usize = 2 << 20;
const MAX_THREADS: usize = 8;

/// The workbook of a package, as the importer reads it.
pub(super) fn workbook(pkg: &Package, name: &str) -> EngineResult<Workbook> {
    let sheets = pkg.worksheets();
    let mut plain: Vec<Option<Vec<Rows>>> = Vec::new();
    let mut rest: HashMap<&str, Vec<u8>> = HashMap::new();
    for (_, path) in &sheets {
        let split = pkg.get(path).filter(|_| !rest.contains_key(path.as_str())).and_then(split_sheet);
        plain.push(split.map(|(mut text, rows)| {
            leave_out_switches(&mut text);
            rest.insert(path, text);
            rows
        }));
    }
    // Texts and empty cells are the only thing the importer looks up in the table.
    let own_strings = plain.iter().all(|p| p.as_ref().is_some_and(|chunks| chunks.iter().all(|c| !c.needs_strings)));
    let strings = pkg.get(STRINGS).filter(|_| own_strings).and_then(shared_strings);
    if strings.is_some() {
        rest.insert(STRINGS, b"<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"/>".to_vec());
    }
    let import = |bytes: &[u8]| load_from_xlsx_bytes_cached(bytes, name, MODEL_LOCALE, DEFAULT_TIMEZONE).map_err(|e: XlsxError| parse_error(e.user_message()));
    let mut workbook = import(&pkg.write_replacing(&rest)?)?;
    // The importer may leave out a sheet that is damaged.
    if workbook.worksheets.len() != sheets.len() || workbook.worksheets.iter().zip(&sheets).any(|(ws, (name, _))| ws.name != *name) {
        return import(&pkg.write_stored()?);
    }
    if let Some(strings) = strings {
        workbook.shared_strings = strings;
    }
    for ((ws, rows), (_, path)) in workbook.worksheets.iter_mut().zip(plain).zip(&sheets) {
        let Some(chunks) = rows else { continue };
        let text = pkg.get(path).unwrap_or_default();
        for Rows { rows, cells, formulas, .. } in chunks {
            let mut known: Vec<i32> = Vec::with_capacity(formulas.len());
            for (row, col) in formulas {
                match ws.sheet_data.cell(row, col).as_deref() {
                    Some(Cell::CellFormula { f, .. }) => known.push(*f),
                    _ => return import(&pkg.write_stored()?),
                }
            }
            for row in rows {
                let plain = cells[row.cells].iter().map(|c| c.cell(text, &known));
                if row.others {
                    let others: Vec<(i32, Cell)> = ws.sheet_data.cells_in_row(row.number).into_iter().map(|(col, cell)| (col, cell.into_owned())).collect();
                    ws.sheet_data.set_row(row.number, others.into_iter().chain(plain));
                } else {
                    ws.sheet_data.set_row(row.number, plain);
                }
            }
        }
        // As the importer does: what a merged cell covers holds nothing.
        for merged in &ws.merged_cells {
            for row in merged.row..=merged.last_row() {
                for col in merged.column..=merged.last_column() {
                    if (row, col) == (merged.row, merged.column) {
                        continue;
                    }
                    if let Some(cell) = ws.sheet_data.cell_mut(row, col) {
                        *cell = Cell::EmptyCell { s: cell.get_style() };
                    }
                }
            }
        }
    }
    Ok(workbook)
}

/// The importer takes `<i val="0"/>` for an italic: here, in the rules that keep their format in the
/// sheet, and in `io` for the ones of the styles.
fn leave_out_switches(text: &mut Vec<u8>) {
    if memchr::memmem::find(text, b":dxf>").is_none() {
        return;
    }
    let Ok(said) = std::str::from_utf8(text) else { return };
    let mut out = said.to_owned();
    for off in [r#"<b val="0"/>"#, r#"<i val="0"/>"#, r#"<strike val="0"/>"#, r#"<u val="none"/>"#] {
        out = out.replace(off, "");
    }
    *text = out.into_bytes();
}

#[derive(Clone, Copy)]
enum Kind {
    Empty,
    Number,
    Text,
    Bool,
    /// A formula by its result.
    FormulaNumber,
    FormulaBool,
    FormulaText,
}

/// A cell, small: a big sheet has millions of them.
struct Plain {
    /// The number (its bits), the position of the text, or where the text is in the file.
    value: u64,
    style: i32,
    /// Position of the formula among the ones of its `Rows`.
    formula: u32,
    col: u16,
    kind: Kind,
}

impl Plain {
    /// `text` is the part of the sheet, and `known` the formulas as the importer numbered them.
    fn cell(&self, text: &[u8], known: &[i32]) -> (i32, Cell) {
        let s = self.style;
        let number = f64::from_bits(self.value);
        let formula = |v| Cell::CellFormula { f: known[self.formula as usize], s, v };
        let cell = match self.kind {
            Kind::Empty => Cell::EmptyCell { s },
            Kind::Number => Cell::NumberCell { v: number, s },
            Kind::Text => Cell::SharedString { si: self.value as i32, s },
            Kind::Bool => Cell::BooleanCell { v: self.value == 1, s },
            Kind::FormulaNumber => formula(FormulaValue::Number(number)),
            Kind::FormulaBool => formula(FormulaValue::Boolean(self.value == 1)),
            Kind::FormulaText => {
                let start = (self.value >> 32) as usize;
                let len = self.value as u32 as usize;
                formula(FormulaValue::Text(String::from_utf8_lossy(&text[start..start + len]).into_owned()))
            }
        };
        (i32::from(self.col), cell)
    }
}

struct RowOfCells {
    number: i32,
    cells: Range<usize>,
    /// The importer has more cells of this row.
    others: bool,
}

#[derive(Default)]
struct Rows {
    rows: Vec<RowOfCells>,
    cells: Vec<Plain>,
    /// Row and column of the cell where the importer reads each formula.
    formulas: Vec<(i32, i32)>,
    /// The importer has a cell that may have a text.
    needs_strings: bool,
}

/// The sheet without its plain cells, and those cells. `None` when the sheet is written in a way
/// that is not the usual one.
fn split_sheet(data: &[u8]) -> Option<(Vec<u8>, Vec<Rows>)> {
    let text = std::str::from_utf8(data).ok()?;
    let start = memchr::memmem::find(data, b"<sheetData>")? + b"<sheetData>".len();
    let end = start + memchr::memmem::find(&data[start..], b"</sheetData>")?;
    let body = &text[start..end];
    if memchr::memmem::find(body.as_bytes(), b"<!").is_some() {
        return None;
    }
    let arrays = arrays(body)?;
    let threads = (body.len() / PER_THREAD + 1).min(MAX_THREADS).min(std::thread::available_parallelism().map_or(1, |n| n.get()));
    let mut parts = Vec::new();
    let mut from = 0;
    for i in 1..=threads {
        // `<` is never text, so this is always the start of a row.
        let near = (body.len() * i / threads).max(from);
        let to = memchr::memmem::find(&body.as_bytes()[near..], b"<row").map_or(body.len(), |at| near + at);
        parts.push(start + from..start + to);
        from = to;
    }
    let read: Vec<Option<(String, Rows)>> = std::thread::scope(|scope| {
        let handles: Vec<_> = parts[1..].iter().map(|part| scope.spawn(|| split_rows(text, part.clone(), &arrays))).collect();
        std::iter::once(split_rows(text, parts[0].clone(), &arrays)).chain(handles.into_iter().map(|h| h.join().ok().flatten())).collect()
    });
    let mut out = data[..start].to_vec();
    let mut rows: Vec<Rows> = Vec::with_capacity(read.len());
    let mut last = 0;
    for part in read {
        let (text, part) = part?;
        if let (Some(first), Some(end)) = (part.rows.first(), part.rows.last()) {
            if first.number <= last {
                return None;
            }
            last = end.number;
        }
        out.extend_from_slice(text.as_bytes());
        rows.push(part);
    }
    out.extend_from_slice(&data[end..]);
    Some((out, rows))
}

/// The ranges of the array formulas, by first row: what is inside them is a result.
fn arrays(body: &str) -> Option<Vec<CellRange>> {
    let mut out = Vec::new();
    for at in memchr::memmem::find_iter(body.as_bytes(), b"array") {
        if !body[..at].ends_with(['"', '\'']) || !body[..at - 1].ends_with("t=") {
            continue;
        }
        let start = body[..at].rfind('<')?;
        let tag = &body[start..start + xml::tag_end(&body.as_bytes()[start..], 1)?];
        let attrs = tag.split_once(char::is_whitespace)?.1.trim_end_matches('/');
        out.push(a1::parse_range(&xml::attr(attrs, "ref")?)?);
    }
    out.sort_by_key(|r| r.r0);
    Some(out)
}

fn split_rows(text: &str, part: Range<usize>, arrays: &[CellRange]) -> Option<(String, Rows)> {
    let text = &text[..part.end];
    let bytes = text.as_bytes();
    // The formulas that were seen, written relative to their cell.
    let mut known: HashMap<Vec<u8>, u32> = HashMap::new();
    let mut key = Vec::new();
    let mut rest = String::new();
    let mut out = Rows::default();
    let mut next_array = 0;
    let mut open: Vec<CellRange> = Vec::new();
    let mut last_row = 0;
    let mut at = skip_space(bytes, part.start);
    while at < bytes.len() {
        if !bytes[at..].starts_with(b"<row") {
            return None;
        }
        let tag_end = xml::tag_end(bytes, at + 4)?;
        let empty = bytes[tag_end - 1] == b'/';
        let attrs = text[at + 4..tag_end].strip_suffix('/').unwrap_or(&text[at + 4..tag_end]);
        if !attrs.starts_with(|c: char| c.is_ascii_whitespace()) {
            return None;
        }
        let number = xml::attr_iter(attrs).find(|(name, _)| *name == "r")?.1.parse::<i32>().ok()?;
        if number <= last_row || number > MAX_ROWS as i32 {
            return None;
        }
        last_row = number;
        let first = out.cells.len();
        rest.push_str(&text[at..=tag_end]);
        at = tag_end + 1;
        let mut others = false;
        if !empty {
            let row = number as u32 - 1;
            open.retain(|r| r.r1 >= row);
            while let Some(range) = arrays.get(next_array).filter(|r| r.r0 <= row) {
                open.extend(Some(*range).filter(|r| r.r1 >= row));
                next_array += 1;
            }
            let mut last_col = 0;
            loop {
                at = skip_space(bytes, at);
                if bytes[at..].starts_with(b"</row>") {
                    at += b"</row>".len();
                    break;
                }
                let head = cell_head(bytes, at, number)?;
                if head.col <= last_col {
                    return None;
                }
                last_col = head.col;
                let in_array = open.iter().any(|r| (r.c0..=r.c1).contains(&(u32::from(head.col) - 1)));
                let plain = (!in_array && head.plain).then(|| plain_value(bytes, &head)).flatten();
                if let Some((kind, value, end)) = plain {
                    out.cells.push(Plain { value, style: head.style, formula: 0, col: head.col, kind });
                    at = end;
                } else {
                    let end = if head.empty { head.end } else { head.end + memchr::memmem::find(&bytes[head.end..], b"</c>")? + b"</c>".len() };
                    let formula = (!in_array && head.plain).then(|| plain_formula(bytes, &head)).flatten();
                    if let Some((formula, kind, value, end)) = formula {
                        key.clear();
                        if relative(&bytes[formula], number, i32::from(head.col), &mut key) {
                            if let Some(&formula) = known.get(&key) {
                                out.cells.push(Plain { value, style: head.style, formula, col: head.col, kind });
                                at = end;
                                continue;
                            }
                            known.insert(key.clone(), out.formulas.len() as u32);
                            out.formulas.push((number, i32::from(head.col)));
                        }
                    }
                    out.needs_strings |= memchr::memmem::find(&bytes[at..end], b"<f").is_none();
                    rest.push_str(&text[at..end]);
                    others = true;
                    at = end;
                }
            }
            rest.push_str("</row>");
        }
        out.rows.push(RowOfCells { number, cells: first..out.cells.len(), others });
        at = skip_space(bytes, at);
    }
    Some((rest, out))
}

fn skip_space(bytes: &[u8], mut at: usize) -> usize {
    while bytes.get(at).is_some_and(u8::is_ascii_whitespace) {
        at += 1;
    }
    at
}

/// The start tag of a cell.
struct Head<'a> {
    col: u16,
    style: i32,
    kind: &'a [u8],
    /// It has only the attributes that are known here.
    plain: bool,
    empty: bool,
    /// Where the tag ends.
    end: usize,
}

fn cell_head(bytes: &[u8], start: usize, row: i32) -> Option<Head<'_>> {
    if !bytes[start..].starts_with(b"<c") {
        return None;
    }
    let mut head = Head { col: 0, style: 0, kind: b"", plain: true, empty: false, end: 0 };
    let mut at = start + 2;
    loop {
        let space = skip_space(bytes, at);
        match bytes.get(space)? {
            b'>' => {
                head.end = space + 1;
                break;
            }
            b'/' if bytes.get(space + 1) == Some(&b'>') => {
                head.empty = true;
                head.end = space + 2;
                break;
            }
            _ if space == at => return None,
            _ => {}
        }
        let name_end = space + memchr::memchr(b'=', &bytes[space..])?;
        let quote = *bytes.get(name_end + 1)?;
        if quote != b'"' && quote != b'\'' {
            return None;
        }
        let value_start = name_end + 2;
        let value_end = value_start + memchr::memchr(quote, &bytes[value_start..])?;
        let value = &bytes[value_start..value_end];
        match &bytes[space..name_end] {
            b"r" => head.col = column_of(value, row)?,
            b"s" => match number_of(value) {
                Some(style) => head.style = style,
                None => head.plain = false,
            },
            b"t" => head.kind = value,
            _ => head.plain = false,
        }
        at = value_end + 1;
    }
    (head.col > 0).then_some(head)
}

/// The column of `BC12` when the row is the one given.
fn column_of(name: &[u8], row: i32) -> Option<u16> {
    let letters = name.iter().take_while(|b| b.is_ascii_uppercase()).count();
    if number_of(&name[letters..]) != Some(row) {
        return None;
    }
    column(&name[..letters])
}

fn column(letters: &[u8]) -> Option<u16> {
    if !(1..=3).contains(&letters.len()) {
        return None;
    }
    let col = letters.iter().fold(0u32, |col, b| col * 26 + u32::from(b - b'A') + 1);
    (col <= MAX_COLS).then_some(col as u16)
}

fn number_of(text: &[u8]) -> Option<i32> {
    if !(1..=9).contains(&text.len()) || !text.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(text.iter().fold(0, |n, b| n * 10 + i32::from(b - b'0')))
}

/// What a cell without formula holds, and where it ends. `None` when it is for the importer.
fn plain_value(bytes: &[u8], head: &Head<'_>) -> Option<(Kind, u64, usize)> {
    if head.empty || bytes[head.end..].starts_with(b"</c>") {
        let end = if head.empty { head.end } else { head.end + b"</c>".len() };
        return head.kind.is_empty().then_some((Kind::Empty, 0, end));
    }
    let (value, end) = value_of(bytes, head.end)?;
    let value = &bytes[value];
    let (kind, value) = match head.kind {
        b"" | b"n" => (Kind::Number, decimal(value)?.to_bits()),
        b"s" => (Kind::Text, number_of(value)? as u64),
        b"b" if matches!(value, b"0" | b"1") => (Kind::Bool, u64::from(value[0] - b'0')),
        _ => return None,
    };
    Some((kind, value, end))
}

/// The same for a cell with a formula of its own: where the formula is, its result and the end.
fn plain_formula(bytes: &[u8], head: &Head<'_>) -> Option<(Range<usize>, Kind, u64, usize)> {
    if head.empty || !bytes[head.end..].starts_with(b"<f>") {
        return None;
    }
    let start = head.end + b"<f>".len();
    let stop = start + memchr::memchr(b'<', &bytes[start..])?;
    if !bytes[stop..].starts_with(b"</f>") {
        return None;
    }
    let (value, end) = value_of(bytes, stop + b"</f>".len())?;
    let text = &bytes[value.clone()];
    let (kind, value) = match head.kind {
        b"" | b"n" => (Kind::FormulaNumber, decimal(text)?.to_bits()),
        b"b" if matches!(text, b"0" | b"1") => (Kind::FormulaBool, u64::from(text[0] - b'0')),
        b"str" if memchr::memchr3(b'&', b'\r', b'_', text).is_none() && u32::try_from(value.end).is_ok() => (Kind::FormulaText, (value.start as u64) << 32 | text.len() as u64),
        _ => return None,
    };
    Some((start..stop, kind, value, end))
}

/// `<v>…</v></c>`: where the value is, and the end of the cell.
fn value_of(bytes: &[u8], at: usize) -> Option<(Range<usize>, usize)> {
    let start = bytes[at..].starts_with(b"<v>").then_some(at + b"<v>".len())?;
    let stop = start + memchr::memchr(b'<', &bytes[start..])?;
    bytes[stop..].starts_with(b"</v></c>").then_some((start..stop, stop + b"</v></c>".len()))
}

fn decimal(text: &[u8]) -> Option<f64> {
    if !text.iter().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'+' | b'e' | b'E')) {
        return None;
    }
    std::str::from_utf8(text).ok()?.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// Writes in `out` a formula with its references as distances to its cell, so that two cells
/// have the same text only if they have the same formula. `false` when it has something else
/// that depends on the cell, such as tables and whole rows and columns.
fn relative(formula: &[u8], row: i32, col: i32, out: &mut Vec<u8>) -> bool {
    let word = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'\\' | b'$') || b >= 0x80;
    let mut at = 0;
    let mut after_reference = false;
    let mut after_colon = false;
    while let Some(&b) = formula.get(at) {
        if b == b'"' || b == b'\'' {
            let Some(end) = memchr::memchr(b, &formula[at + 1..]) else { return false };
            out.extend_from_slice(&formula[at..at + end + 2]);
            at += end + 2;
            (after_reference, after_colon) = (false, false);
            continue;
        }
        if word(b) {
            let len = formula[at..].iter().take_while(|b| word(**b)).count();
            let token = &formula[at..at + len];
            let reference = !matches!(formula.get(at + len), Some(b'(' | b'!' | b'['));
            match reference.then(|| corner(token)).flatten() {
                Some((r, fixed_row, c, fixed_col)) => {
                    out.extend_from_slice(&[1, u8::from(fixed_row), u8::from(fixed_col)]);
                    out.extend_from_slice(&(if fixed_row { r } else { r - row }).to_le_bytes());
                    out.extend_from_slice(&(if fixed_col { c } else { c - col }).to_le_bytes());
                    after_reference = true;
                }
                None if after_colon => return false,
                None => {
                    out.extend_from_slice(token);
                    after_reference = false;
                }
            }
            after_colon = false;
            at += len;
            continue;
        }
        // Tables depend on the row, a colon only goes between two cells here, and 1 is the mark
        // of a reference.
        if after_colon || matches!(b, b'[' | 1) || (b == b':' && !after_reference) {
            return false;
        }
        after_colon = b == b':';
        after_reference = false;
        out.push(b);
        at += 1;
    }
    !after_colon
}

/// Row and column of `$A$1`, each with whether it is fixed.
fn corner(token: &[u8]) -> Option<(i32, bool, i32, bool)> {
    let fixed_col = token.first() == Some(&b'$');
    let name = &token[usize::from(fixed_col)..];
    let letters = name.iter().take_while(|b| b.is_ascii_uppercase()).count();
    let fixed_row = name.get(letters) == Some(&b'$');
    let row = number_of(&name[letters + usize::from(fixed_row)..]).filter(|r| (1..=MAX_ROWS as i32).contains(r))?;
    let col = column(&name[..letters])?;
    Some((row, fixed_row, i32::from(col), fixed_col))
}

/// The texts of the table, as the importer reads them. `None` when it is better that it does.
fn shared_strings(data: &[u8]) -> Option<Vec<String>> {
    let text = std::str::from_utf8(data).ok()?;
    if memchr::memmem::find(data, b"<!").is_some() || memchr::memchr(b'\r', data).is_some_and(|at| at > 200 || memchr::memchr(b'\r', &data[at + 1..]).is_some()) {
        return None;
    }
    let mut out = Vec::new();
    let mut at = memchr::memmem::find(data, b"<sst")?;
    at += xml::tag_end(&data[at..], 1)? + 1;
    loop {
        at = skip_space(data, at);
        if data[at..].starts_with(b"<si/>") {
            out.push(String::new());
            at += b"<si/>".len();
            continue;
        }
        if !data[at..].starts_with(b"<si>") {
            break;
        }
        let end = at + memchr::memmem::find(&data[at..], b"</si>")?;
        let item = &text[at + 4..end];
        at = end + b"</si>".len();
        // Usually a single `<t>`.
        let single = item.strip_prefix("<t>").and_then(|t| t.strip_suffix("</t>")).filter(|t| !t.contains('<'));
        let joined;
        let raw = match single {
            Some(text) => text,
            None => {
                joined = xml::elements(item).iter().filter(|e| e.local() == "t").map(|e| e.inner(item)).collect::<String>();
                &joined
            }
        };
        if raw.contains("_x") {
            return None;
        }
        out.push(xml::unescape(raw).into_owned());
    }
    data[at..].starts_with(b"</sst>").then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(body: &str) -> Option<(String, Vec<(i32, String)>)> {
        let sheet = format!("<worksheet><sheetData>{body}</sheetData></worksheet>");
        let (rest, rows) = split_sheet(sheet.as_bytes())?;
        let rest = String::from_utf8(rest).unwrap();
        let rest = rest.strip_prefix("<worksheet><sheetData>").unwrap().strip_suffix("</sheetData></worksheet>").unwrap().to_string();
        let cells = rows.iter().flat_map(|r| r.rows.iter().flat_map(|row| r.cells[row.cells.clone()].iter().map(|c| (row.number, format!("{:?}", c.cell(sheet.as_bytes(), &[70, 71]))))));
        Some((rest, cells.collect()))
    }

    #[test]
    fn takes_the_plain_cells_and_leaves_the_rest() {
        let (rest, cells) = split(
            r#"<row r="2" spans="1:9" ht="3"><c r="A2" s="4"/><c r="B2" t="s"><v>7</v></c><c r="C2"><f>A1</f><v>1</v></c><c r="D2" t="b" s='1'><v>1</v></c><c r="AA2" ><v>-1.5E-3</v></c><c r="AB2" t="str"><v>a</v></c></row> <row r="4"/>"#,
        )
        .unwrap();
        assert_eq!(rest, r#"<row r="2" spans="1:9" ht="3"><c r="C2"><f>A1</f><v>1</v></c><c r="AB2" t="str"><v>a</v></c></row><row r="4"/>"#);
        let expected = [
            (1, Cell::EmptyCell { s: 4 }),
            (2, Cell::SharedString { si: 7, s: 0 }),
            (4, Cell::BooleanCell { v: true, s: 1 }),
            (27, Cell::NumberCell { v: -0.0015, s: 0 }),
        ];
        assert_eq!(cells, expected.map(|c| (2, format!("{c:?}"))));
    }

    #[test]
    fn what_an_array_covers_goes_to_the_importer() {
        let body = r#"<row r="1"><c r="A1"><f t="array" ref="A1:B2">C1:D2</f><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c></row><row r="2"><c r="A2"><v>4</v></c><c r="C2"><v>5</v></c></row><row r="3"><c r="A3"><v>6</v></c></row>"#;
        let (rest, cells) = split(body).unwrap();
        assert!(rest.contains("B1") && rest.contains("A2") && !rest.contains("\"C1\"") && !rest.contains("A3"));
        assert_eq!(cells.len(), 3);
    }

    #[test]
    fn a_repeated_formula_is_read_once() {
        let body = r#"<row r="1"><c r="B1"><f>A1*$A$1</f><v>2</v></c></row><row r="2"><c r="B2" s="3"><f>A2*$A$1</f><v>4.5</v></c><c r="C2" t="str"><f>B2*$A$1</f><v>años</v></c></row><row r="3"><c r="B3"><f>A3*$A$2</f><v>1</v></c><c r="C3" t="e"><f>B3*$A$1</f><v>#N/A</v></c></row>"#;
        let (rest, cells) = split(body).unwrap();
        assert!(rest.contains("B1") && rest.contains("B3") && rest.contains("C3") && !rest.contains("B2\""));
        let expected = [(2, Cell::CellFormula { f: 70, s: 3, v: FormulaValue::Number(4.5) }), (3, Cell::CellFormula { f: 70, s: 0, v: FormulaValue::Text("años".into()) })];
        assert_eq!(cells, expected.map(|c| (2, format!("{c:?}"))));
    }

    #[test]
    fn formulas_are_the_same_only_when_they_are() {
        let key = |formula: &str, row, col| {
            let mut out = Vec::new();
            relative(formula.as_bytes(), row, col, &mut out).then_some(out)
        };
        assert_eq!(key("SUM(A1:B$2)&\"A1\"", 1, 3), key("SUM(B2:C$2)&\"A1\"", 2, 4));
        assert_eq!(key("'A1'!C1", 1, 3), key("'A1'!C2", 2, 3));
        for (a, b) in [("A1", "$A2"), ("A1&\"A1\"", "A2&\"A2\""), ("LOG10(1)", "LOG11(1)"), ("A1!B1", "A2!B2"), ("A1", "A1"), ("Q1x", "Q2x"), ("A1:A2", "A2+A3")] {
            assert_ne!(key(a, 1, 3), key(b, 2, 3), "{a} {b}");
        }
        for formula in ["SUM(A:A)", "T[[#This Row],[A1]]", "SUM(1:1)", "SUM(A1:INDEX(B:B,1))", "SUM(Uno:Dos!A1)", "OFFSET(A1,1,1):B3"] {
            assert_eq!(key(formula, 1, 3), None, "{formula}");
        }
        assert_eq!(key("ZZZ1+A0+A1048577", 1, 3), key("ZZZ1+A0+A1048577", 5, 5));
    }

    #[test]
    fn reads_the_table_of_texts() {
        let sst = |items: &str| shared_strings(format!("<?xml version=\"1.0\"?>\r\n<sst count=\"3\">{items}</sst>").as_bytes());
        assert_eq!(sst("<si><t>a &amp; b</t></si> <si><t xml:space=\"preserve\"> c </t></si><si/><si><r><rPr><b/></rPr><t>d</t></r><r><t>e</t></r></si>").unwrap(), ["a & b", " c ", "", "de"]);
        assert_eq!(sst(""), Some(Vec::new()));
        assert!(sst("<si><t>_x0001_</t></si>").is_none() && sst("<si><t>a\r\nb</t></si>").is_none() && sst("<si><t>a</t>").is_none());
    }

    #[test]
    fn unusual_sheets_are_left_whole() {
        for body in [
            r#"<row><c r="A1"/></row>"#,
            r#"<row r="1"><c><v>1</v></c></row>"#,
            r#"<row r="1"><c r="B1"/><c r="A1"/></row>"#,
            r#"<row r="2"/><row r="1"/>"#,
            r#"<row r="1"><c r="A2"/></row>"#,
            r#"<row r="1"><!-- --><c r="A1"/></row>"#,
            r#"<row r="1"><c r="A1""#,
            r#"<row r="1"><c r="A1"><v>1</v>"#,
            "<row",
            "x",
        ] {
            assert!(split(body).is_none(), "{body}");
        }
    }

    /// The importer alone, and with the plain cells read here, on every workbook of the corpus
    /// (and of the folder `SHEETLIGHT_WORKBOOKS`, such as the ones Excel makes for `tools/excel-qa`).
    #[test]
    fn reads_the_same_as_the_importer() {
        let mut folders = vec![std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests"))];
        folders.extend(std::env::var_os("SHEETLIGHT_WORKBOOKS").map(Into::into));
        let mut seen = 0;
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    folders.push(path);
                    continue;
                }
                if !path.extension().is_some_and(|e| e == "xlsx" || e == "xlsm") {
                    continue;
                }
                let Ok(pkg) = Package::read(&std::fs::read(&path).unwrap()) else { continue };
                let pkg = crate::xlsx_package::patch::without_data_tables(&pkg).unwrap_or(pkg);
                let alone = load_from_xlsx_bytes_cached(&pkg.write_stored().unwrap(), "x", MODEL_LOCALE, DEFAULT_TIMEZONE);
                let Ok(alone) = alone else {
                    assert!(workbook(&pkg, "x").is_err(), "{}", path.display());
                    continue;
                };
                assert!(workbook(&pkg, "x").unwrap() == alone, "{}", path.display());
                assert!(pkg.worksheets().iter().any(|(_, p)| split_sheet(pkg.get(p).unwrap()).is_some()) || alone.worksheets.iter().all(|w| w.sheet_data.is_empty()), "{} is read slowly", path.display());
                seen += 1;
            }
        }
        assert!(seen > 0);
        println!("{seen} workbooks");
    }
}
