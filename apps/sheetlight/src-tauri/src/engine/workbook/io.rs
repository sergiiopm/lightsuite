//! Building workbook backends: new documents, xlsx load/export, neutral
//! imports (`ImportedWorkbook`, e.g. legacy `.xls`) and small CSVs read
//! straight into an IronCalc model (fallback when the CSV store is not used).

use std::collections::HashMap;
use std::io::Cursor;

use ironcalc::export::save_xlsx_to_writer;
use ironcalc_base::formatter::dates::{serial_to_date, ymd_to_serial};
use ironcalc_base::types::{Cell, DateSystem, Workbook};
use ironcalc_base::Model;

use super::display::{parse_plain_number, RawValue};
use super::locale_in::{parse_local, LocalValue};
use super::units::px_to_chars;
use super::{area, WorkbookBackend};
use crate::engine::backend::ImportedWorkbook;
use crate::engine::types::*;
use crate::xlsx_package::package::Package;
use crate::xlsx_package::patch::styles::mark;
use crate::xlsx_package::patch::without_data_tables;

/// Model locale: `en` keeps formulas in en-US syntax (`,` separates arguments).
pub const MODEL_LOCALE: &str = "en";
pub const MODEL_LANGUAGE: &str = "en";
pub const DEFAULT_TIMEZONE: &str = "Europe/Madrid";
/// Name of the first sheet of a new workbook (Excel es-ES).
pub const FIRST_SHEET_NAME: &str = "Hoja1";

pub(super) fn parse_error(message: impl std::fmt::Display) -> EngineError {
    eprintln!("[engine] load error: {message}");
    EngineError::new(EngineErrorCode::Parse, "No se pudo leer el archivo: el formato no es válido o está dañado.")
}

fn empty_model(name: &str) -> EngineResult<Model<'static>> {
    let mut model = Model::new_empty("Libro1", MODEL_LOCALE, DEFAULT_TIMEZONE, MODEL_LANGUAGE)
        .map_err(|e| EngineError::internal(format!("No se pudo crear el libro: {e}")))?;
    model
        .rename_sheet_by_index(0, FIRST_SHEET_NAME)
        .map_err(|e| EngineError::internal(format!("No se pudo crear el libro: {e}")))?;
    model.workbook.name = name.to_string();
    model.workbook.settings.date_system = DATES;
    Ok(model)
}

/// How days are counted here: as Excel does.
const DATES: DateSystem = DateSystem::Excel1900;

/// The day of a whole number.
pub(super) fn date_of(serial: i64) -> Option<chrono::NaiveDate> {
    serial_to_date(serial, DATES).ok()
}

/// The number of a day that exists.
pub(super) fn serial_of(day: u32, month: u32, year: i32) -> Option<i32> {
    ymd_to_serial(day, month, year, DATES).ok().map(|serial| serial as i32)
}

/// A new, empty workbook with one sheet (`Hoja1`).
pub fn new_workbook() -> EngineResult<WorkbookBackend> {
    Ok(WorkbookBackend::from_model(empty_model("Libro1")?, Vec::new()))
}

/// Loads an xlsx package into an IronCalc model (locale `en`).
///
/// The formats are marked with the one of the file they are (see `patch::styles`), and the dates
/// that count from 1904 are moved to the ones the engine uses.
/// `look` sees the workbook before its formulas are worked out.
pub fn load_with(pkg: &Package, name: &str, dates_from_1904: bool, look: impl FnOnce(&Workbook)) -> EngineResult<Model<'static>> {
    // The engine refuses files with data tables.
    let readable = without_data_tables(pkg);
    let pkg = readable.as_ref().unwrap_or(pkg);
    let mut workbook = super::read::workbook(pkg, name)?;
    mark(&mut workbook.styles);
    workbook.settings.date_system = DATES;
    if dates_from_1904 {
        move_dates(&mut workbook);
    }
    super::formulas::fix(pkg, &mut workbook);
    look(&workbook);
    let mut model = Model::from_workbook(workbook, MODEL_LANGUAGE).map_err(parse_error)?;
    model.evaluate();
    Ok(model)
}

fn move_dates(workbook: &mut Workbook) {
    let is_date: Vec<bool> = (0..workbook.styles.cell_xfs.len())
        .map(|i| super::style_at(&workbook.styles, i as i32).is_some_and(|s| super::fill::is_date_format(&s.num_fmt)))
        .collect();
    for ws in &mut workbook.worksheets {
        let dates: Vec<(i32, i32)> = ws
            .sheet_data
            .cells()
            .filter(|(_, _, c)| matches!(c.as_ref(), Cell::NumberCell { s, .. } if is_date.get(*s as usize) == Some(&true)))
            .map(|(r, c, _)| (r, c))
            .collect();
        for (row, col) in dates {
            if let Some(Cell::NumberCell { v, .. }) = ws.sheet_data.cell_mut(row, col) {
                *v += super::save::DAYS_1904;
            }
        }
    }
}

/// Fresh xlsx bytes for a model (IronCalc writes a brand-new package).
pub fn export_xlsx(model: &Model<'_>) -> EngineResult<Vec<u8>> {
    let cursor = save_xlsx_to_writer(model, Cursor::new(Vec::new())).map_err(|e| {
        eprintln!("[engine] xlsx export error: {}", e.user_message());
        EngineError::io("No se pudo generar el archivo .xlsx.")
    })?;
    Ok(cursor.into_inner())
}

/// Builds a model from a neutral import (legacy `.xls`).
pub fn import_workbook(imported: ImportedWorkbook, name: &str) -> EngineResult<WorkbookBackend> {
    let mut model = empty_model(name)?;
    for (index, sheet) in imported.sheets.iter().enumerate() {
        let index = index as u32;
        if index > 0 {
            model.add_sheet(&sheet.name).map_err(|e| EngineError::internal(e.to_string()))?;
        } else if !sheet.name.is_empty() && sheet.name != FIRST_SHEET_NAME {
            model.rename_sheet_by_index(0, &sheet.name).map_err(|e| EngineError::internal(e.to_string()))?;
        }
        for (row, col, input) in &sheet.cells {
            if *row >= MAX_ROWS || *col >= MAX_COLS {
                continue;
            }
            let _ = model.set_user_input(index, *row as i32 + 1, *col as i32 + 1, input.clone());
        }
        for (col, px) in &sheet.col_widths {
            let _ = model.set_column_width(index, *col as i32 + 1, px_to_chars(*px) * ironcalc_base::COLUMN_WIDTH_FACTOR);
        }
        for merge in &sheet.merges {
            let _ = model.merge_cells(&area(index, merge));
        }
        for (range, fmt) in &sheet.number_formats {
            let style = ironcalc_base::types::Style {
                num_fmt: super::styles::normalize_num_fmt(fmt),
                ..ironcalc_base::types::Style::default()
            };
            for row in range.r0..=range.r1.min(MAX_ROWS - 1) {
                for col in range.c0..=range.c1.min(MAX_COLS - 1) {
                    let _ = model.set_cell_style(index, row as i32 + 1, col as i32 + 1, &style);
                }
            }
        }
    }
    if imported.sheets.is_empty() {
        return Ok(WorkbookBackend::from_model(model, Vec::new()));
    }
    model.evaluate();
    let without_formula = keep_results(&mut model, &imported);
    let mut backend = WorkbookBackend::from_model(model, Vec::new());
    backend.without_formula = without_formula;
    Ok(backend)
}

/// A formula whose result is not the one of the file was read badly, or is one the engine does not
/// work out: the cell keeps the result. Returns how many.
fn keep_results(model: &mut Model<'static>, imported: &ImportedWorkbook) -> u32 {
    let steady = !super::save::changes_every_time(model);
    let mut total = 0;
    // The values change others that may have been right by chance: again until nothing changes.
    for _ in 0..20 {
        let mut wrong = Vec::new();
        for (index, sheet) in imported.sheets.iter().enumerate() {
            let Some(ws) = model.workbook.worksheets.get(index) else { continue };
            for (row, col, expected) in &sheet.results {
                let at = (*row as i32 + 1, *col as i32 + 1);
                let Some(cell) = ws.cell(at.0, at.1).filter(|c| c.has_formula()) else { continue };
                let input = match (expected, super::display::raw_value(&cell, &model.workbook.shared_strings)) {
                    (CellValue::Number { value: a }, RawValue::Number(b)) if !steady || (a - b).abs() <= a.abs().max(b.abs()).max(1e-3) * 1e-7 => continue,
                    (CellValue::Text { value: a }, RawValue::Text(b)) if !steady || *a == b => continue,
                    (CellValue::Bool { value: a }, RawValue::Bool(b)) if !steady || *a == b => continue,
                    // Some programs do not write the results.
                    (CellValue::Text { value }, _) if value.is_empty() => continue,
                    (CellValue::Empty, _) | (CellValue::Error { .. }, RawValue::Error(_)) => continue,
                    (CellValue::Number { value }, _) => super::plain_number(*value),
                    (CellValue::Text { value }, _) => format!("'{value}"),
                    (CellValue::Bool { value }, _) => if *value { "TRUE" } else { "FALSE" }.to_string(),
                    (CellValue::Error { value }, _) => value.clone(),
                };
                wrong.push((index as u32, at, input));
            }
        }
        if wrong.is_empty() {
            break;
        }
        total += wrong.len() as u32;
        for (sheet, (row, col), input) in wrong {
            let _ = model.set_user_input(sheet, row, col, input);
        }
        model.evaluate();
    }
    total
}

/// Result of a small CSV import into a workbook model.
pub struct CsvImport {
    pub backend: WorkbookBackend,
    /// Options actually used (detected where the caller passed `None`).
    pub options: CsvOptions,
}

/// Decodes CSV bytes: UTF-8 (± BOM), UTF-16LE (BOM) or Windows-1252.
pub fn decode_text(bytes: &[u8], encoding: Option<&str>) -> (String, &'static str) {
    let utf16 = |data: &[u8]| -> String {
        let units: Vec<u16> = data.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
        String::from_utf16_lossy(&units)
    };
    match encoding {
        Some("utf-16le") => return (utf16(bytes.strip_prefix(&[0xff, 0xfe]).unwrap_or(bytes)), "utf-16le"),
        Some("windows-1252") => return (decode_1252(bytes), "windows-1252"),
        Some("utf-8" | "utf-8-bom") => {
            let data = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
            return (String::from_utf8_lossy(data).into_owned(), if data.len() < bytes.len() { "utf-8-bom" } else { "utf-8" });
        }
        _ => {}
    }
    if let Some(rest) = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]) {
        return (String::from_utf8_lossy(rest).into_owned(), "utf-8-bom");
    }
    if let Some(rest) = bytes.strip_prefix(&[0xff, 0xfe]) {
        return (utf16(rest), "utf-16le");
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.to_string(), "utf-8"),
        Err(_) => (decode_1252(bytes), "windows-1252"),
    }
}

/// Windows-1252 → UTF-8 (0x80–0x9F differ from Latin-1).
fn decode_1252(bytes: &[u8]) -> String {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“',
        '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    bytes
        .iter()
        .map(|&b| if (0x80..0xa0).contains(&b) { HIGH[(b - 0x80) as usize] } else { char::from(b) })
        .collect()
}

/// Picks the delimiter that splits the first lines most consistently.
pub fn detect_delimiter(text: &str) -> char {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).take(20).collect();
    let mut best = (';', 0usize, false);
    for candidate in [';', ',', '\t', '|'] {
        let counts: Vec<usize> = lines.iter().map(|l| count_outside_quotes(l, candidate)).collect();
        let first = counts.first().copied().unwrap_or(0);
        if first == 0 {
            continue;
        }
        let consistent = counts.iter().all(|c| *c == first);
        let better = match (consistent, best.2) {
            (true, false) => true,
            (false, true) => false,
            _ => first > best.1,
        };
        if better {
            best = (candidate, first, consistent);
        }
    }
    best.0
}

fn count_outside_quotes(line: &str, delimiter: char) -> usize {
    let mut quoted = false;
    let mut count = 0;
    for ch in line.chars() {
        if ch == '"' {
            quoted = !quoted;
        } else if ch == delimiter && !quoted {
            count += 1;
        }
    }
    count
}

/// `,` when numbers look Spanish (`1.234,5`, `3,25`), else `.`.
pub fn detect_decimal(rows: &[Vec<String>], delimiter: char) -> char {
    if delimiter == ',' {
        return '.';
    }
    let (mut comma, mut dot) = (0, 0);
    for field in rows.iter().take(200).flatten() {
        let f = field.trim().trim_start_matches('-');
        if f.is_empty() || !f.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ',') {
            continue;
        }
        match (f.matches(',').count(), f.matches('.').count()) {
            (1, _) => comma += 1,
            (0, 1) if f.split('.').nth(1).is_some_and(|d| d.len() != 3) => dot += 1,
            _ => {}
        }
    }
    if dot > comma {
        '.'
    } else {
        ','
    }
}

/// Reads a CSV into a one-sheet workbook. Used when the fast CSV store is not
/// available; values are typed like Excel es-ES would (numbers, dates, %).
pub fn import_csv_small(bytes: &[u8], options: &CsvOptions, name: &str) -> EngineResult<CsvImport> {
    let (text, encoding) = decode_text(bytes, options.encoding.as_deref());
    let delimiter = options
        .delimiter
        .as_deref()
        .and_then(|d| d.chars().next())
        .unwrap_or_else(|| detect_delimiter(&text));
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter as u8)
        .has_headers(false)
        .flexible(true)
        .from_reader(text.as_bytes());
    let mut rows: Vec<Vec<String>> = Vec::new();
    for record in reader.records() {
        let record = record.map_err(parse_error)?;
        if rows.len() as u32 >= MAX_ROWS {
            return Err(EngineError::new(EngineErrorCode::TooLarge, "El archivo tiene más filas de las que admite una hoja."));
        }
        rows.push(record.iter().map(str::to_string).collect());
    }
    let decimal = options.decimal.as_deref().and_then(|d| d.chars().next()).unwrap_or_else(|| detect_decimal(&rows, delimiter));

    let mut model = empty_model(name)?;
    let mut fmt_styles: HashMap<String, i32> = HashMap::new();
    for (r, row) in rows.iter().enumerate() {
        let ir = r as i32 + 1;
        for (c, field) in row.iter().enumerate().take(MAX_COLS as usize) {
            let ic = c as i32 + 1;
            write_csv_field(&mut model, ir, ic, field, decimal, &mut fmt_styles)?;
        }
    }
    model.evaluate();
    let used = CsvOptions {
        delimiter: Some(delimiter.to_string()),
        encoding: Some(encoding.to_string()),
        decimal: Some(decimal.to_string()),
    };
    Ok(CsvImport { backend: WorkbookBackend::from_model(model, Vec::new()), options: used })
}

fn write_csv_field(
    model: &mut Model<'static>,
    row: i32,
    col: i32,
    field: &str,
    decimal: char,
    fmt_styles: &mut HashMap<String, i32>,
) -> EngineResult<()> {
    let ic = |e: String| EngineError::internal(e);
    if field.is_empty() {
        return Ok(());
    }
    if field.starts_with('=') && field.len() > 1 {
        return model.set_user_input(0, row, col, field.to_string()).map_err(ic);
    }
    let local = if decimal == '.' {
        match parse_plain_number(field.trim()) {
            Some(n) => super::locale_in::Local { value: LocalValue::Number(n), num_fmt: None },
            None => {
                let parsed = parse_local(field);
                match parsed.value {
                    // `1.5` in es would be text; only dates / bools / errors are safe here.
                    LocalValue::Number(_) if parsed.num_fmt.is_none() => {
                        super::locale_in::Local { value: LocalValue::Text(field.to_string()), num_fmt: None }
                    }
                    _ => parsed,
                }
            }
        }
    } else {
        parse_local(field)
    };
    match local.value {
        LocalValue::Empty => {}
        LocalValue::Number(n) => {
            model.update_cell_with_number(0, row, col, n).map_err(ic)?;
            if let Some(fmt) = local.num_fmt {
                match fmt_styles.get(&fmt) {
                    Some(index) => model.workbook.worksheet_mut(0).map_err(ic)?.set_cell_style(row, col, *index).map_err(ic)?,
                    None => {
                        let mut style = model.get_style_for_cell(0, row, col).map_err(ic)?;
                        style.num_fmt = fmt.clone();
                        model.set_cell_style(0, row, col, &style).map_err(ic)?;
                        let index = model.get_cell_style_index(0, row, col).map_err(ic)?;
                        fmt_styles.insert(fmt, index);
                    }
                }
            }
        }
        LocalValue::Bool(v) => model.update_cell_with_bool(0, row, col, v).map_err(ic)?,
        LocalValue::Error(e) => model.set_user_input(0, row, col, e).map_err(ic)?,
        LocalValue::Text(t) => model.update_cell_with_text(0, row, col, &t).map_err(ic)?,
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_delimiters_and_decimals() {
        assert_eq!(detect_delimiter("a;b;c\n1;2;3\n"), ';');
        assert_eq!(detect_delimiter("a,b,c\n1,2,3\n"), ',');
        assert_eq!(detect_delimiter("a\tb\n\"x;y\"\t2\n"), '\t');
        let rows = vec![vec!["1,5".to_string(), "3.000,25".to_string()]];
        assert_eq!(detect_decimal(&rows, ';'), ',');
        let rows = vec![vec!["1.5".to_string(), "2.25".to_string()]];
        assert_eq!(detect_decimal(&rows, ';'), '.');
    }

    #[test]
    fn decodes_bom_and_1252() {
        assert_eq!(decode_text(&[0xef, 0xbb, 0xbf, b'a'], None), ("a".to_string(), "utf-8-bom"));
        assert_eq!(decode_text(&[0xff, 0xfe, b'h', 0, b'i', 0], None).0, "hi");
        assert_eq!(decode_text(&[b'A', 0xf1, 0x80], None), ("Añ€".to_string(), "windows-1252"));
    }
}
