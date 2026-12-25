//! Building workbook backends: new documents, xlsx load/export and neutral
//! imports (`ImportedWorkbook`, e.g. legacy `.xls` and CSV files that need a workbook).

use std::io::Cursor;

use ironcalc::export::save_xlsx_to_writer;
use ironcalc_base::formatter::dates::{serial_to_date, ymd_to_serial};
use ironcalc_base::types::{Cell, DateSystem, Workbook};
use ironcalc_base::Model;

use super::display::RawValue;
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
    super::filter::say_filters(pkg, &mut workbook);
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
            if input.starts_with('=') {
                crate::xlsx_package::limits::check_typed(input)?;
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
    let ids: Vec<_> = super::DocumentBackend::sheets(&backend).iter().map(|s| s.id).collect();
    for (id, sheet) in ids.into_iter().zip(imported.sheets) {
        backend.extra_mut(id).csv = sheet.csv;
    }
    Ok(backend)
}

/// A formula whose result is not the one of the file was read badly, or is one the engine does not
/// work out: the cell keeps the result. Returns how many.
fn keep_results(model: &mut Model<'static>, imported: &ImportedWorkbook) -> u32 {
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
                    (CellValue::Number { value: a }, RawValue::Number(b)) if (a - b).abs() <= a.abs().max(b.abs()).max(1e-3) * 1e-7 => continue,
                    (CellValue::Text { value: a }, RawValue::Text(b)) if *a == b => continue,
                    (CellValue::Bool { value: a }, RawValue::Bool(b)) if *a == b => continue,
                    // Some programs do not write the results.
                    (CellValue::Text { value }, _) if value.is_empty() => continue,
                    (CellValue::Empty, _) | (CellValue::Error { .. }, RawValue::Error(_)) => continue,
                    (CellValue::Number { value }, _) => super::plain_number(*value),
                    (CellValue::Text { value }, _) => format!("'{value}"),
                    (CellValue::Bool { value }, _) => if *value { "TRUE" } else { "FALSE" }.to_string(),
                    (CellValue::Error { value }, _) => value.clone(),
                };
                wrong.push(((index, at.0, at.1), input));
            }
        }
        // What depends on the time has another result today, and it is right.
        let places: Vec<_> = wrong.iter().map(|w| w.0).collect();
        let changing = super::volatile::changing(model, &places);
        wrong.retain(|(place, _)| !changing.contains(place));
        if wrong.is_empty() {
            break;
        }
        total += wrong.len() as u32;
        for ((sheet, row, col), input) in wrong {
            let _ = model.set_user_input(sheet as u32, row, col, input);
        }
        model.evaluate();
    }
    total
}
