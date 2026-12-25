//! The `.xlsx` file beyond what the engine knows, and legacy imports.
//!
//! 1. `inspect`: on open, looks through the package for what the engine drops (charts, filters,
//!    validation ranges) and lists what the file has as `FidelityWarning`s. The whole file is kept.
//! 2. `patch`: on save, changes in the original file only what was edited.
//! 3. `import_xls`: legacy `.xls` -> `ImportedWorkbook` (calamine).

pub(crate) mod a1;
mod drawing;
mod complete;
mod deflate;
mod inspect;
pub(crate) mod limits;
pub(crate) mod package;
pub(crate) mod patch;
mod xls;
pub(crate) mod xml;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use crate::engine::backend::ImportedWorkbook;
use crate::engine::types::{CellRange, ChartSpec, EngineResult, FidelityWarning, PictureSpec};

/// A filter found in the file.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FileFilter {
    pub range: CellRange,
    /// By absolute column; `None` for the kinds Sheetlight does not have.
    pub columns: Vec<(u32, Option<FileCriteria>)>,
    pub no_button: Vec<u32>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct FileCriteria {
    pub values: Vec<String>,
    pub blank: bool,
    /// `(year, month, day)`, with 0 for any.
    pub dates: Vec<(i32, u32, u32)>,
}

/// A chart found in the file.
#[derive(Debug, Clone)]
pub struct FileChart {
    /// Index of its sheet among the worksheets.
    pub sheet: usize,
    /// Position of its anchor in the drawing of the sheet.
    pub anchor: usize,
    /// `draft.sheet` is a placeholder (0): the engine assigns `SheetId`s.
    pub spec: ChartSpec,
}

/// What `inspect` finds, and the file itself.
#[derive(Debug, Default)]
pub struct OriginalPackage {
    pub warnings: Vec<FidelityWarning>,
    pub charts: Vec<FileChart>,
    /// By sheet index, from the one at the back to the one in front.
    pub pictures: Vec<(usize, PictureSpec)>,
    /// By sheet index.
    pub auto_filters: Vec<(usize, FileFilter)>,
    /// Those of the tables, with the sheet and the part of each one.
    pub table_filters: Vec<(usize, String, FileFilter)>,
    /// Data-validation ranges by sheet index (for `cell_flag::VALIDATION`).
    pub data_validations: Vec<(usize, Vec<CellRange>)>,
    pub bytes: Arc<Vec<u8>>,
    pub dates_from_1904: bool,
}

/// Scans an `.xlsx` / `.xlsm` package. Fails only when the bytes are not a
/// zip package at all (IronCalc would fail too).
pub fn inspect(bytes: &[u8]) -> EngineResult<OriginalPackage> {
    Ok(inspect_package(bytes)?.0)
}

/// The same, with the package read: it takes much more memory than the file.
pub(crate) fn inspect_package(bytes: &[u8]) -> EngineResult<(OriginalPackage, package::Package)> {
    let found = inspect::inspect(bytes)?;
    limits::check(&found.1)?;
    Ok(found)
}

/// The same for a package that is being saved.
pub(crate) fn scan(package: &package::Package) -> OriginalPackage {
    inspect::scan(package)
}

/// Legacy `.xls` (BIFF8) -> neutral workbook.
pub fn import_xls(bytes: &[u8]) -> EngineResult<ImportedWorkbook> {
    xls::import_xls(bytes)
}
