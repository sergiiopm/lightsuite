//! Rows whose height nobody has set: what it depends on. The one that draws the texts measures them.

use std::collections::{BTreeSet, HashMap};

use ironcalc_base::types::{HorizontalAlignment, Row};

use super::display::{self, raw_value, RawValue};
use super::history::Batch;
use crate::xlsx_package::patch::Shift;
use super::styles;
use super::units::chars_to_px;
use super::WorkbookBackend;
use crate::engine::types::*;

/// What the engine gives to a row whose file says no height, and to the rows that it adds.
const UNSAID: [f64; 2] = [14.5, 16.0];
/// The largest size of letter that the usual row has room for.
const FITS: f64 = 11.0;

/// What a format has to do with the height.
struct Look {
    font: RowFont,
    wrap: bool,
    number: String,
}

fn said(row: &Row) -> bool {
    !row.custom_height && !UNSAID.contains(&row.height)
}

impl WorkbookBackend {
    /// Whether the height of a row is the one in the file, or one set by hand. The one that the file says of a
    /// row with something changed since then was for what it had.
    pub(super) fn is_height_said(&self, sheet: SheetId, row: &Row) -> bool {
        row.custom_height || (said(row) && !self.extra(sheet).is_some_and(|e| e.refitted.contains(&((row.r - 1) as u32))))
    }

    /// The rows changed by a batch no longer have the height that the file worked out for them.
    pub(super) fn refit_changed(&mut self, b: &mut Batch) {
        for (sheet, ranges) in &b.scope.cells {
            let Ok(ws) = self.worksheet(*sheet) else { continue };
            let rows: Vec<u32> = ws.rows.iter().filter(|r| said(r)).map(|r| (r.r - 1) as u32)
                .filter(|row| ranges.iter().any(|range| (range.r0..=range.r1).contains(row)))
                .filter(|row| !self.extra(*sheet).is_some_and(|e| e.refitted.contains(row)))
                .collect();
            if !rows.is_empty() {
                self.extra_mut(*sheet).refitted.extend(rows);
                b.scope.info.insert(*sheet);
            }
        }
    }

    /// The rows from `r0` to `r1` that may need more than the usual height, with their fonts and their wrapped texts.
    pub fn row_fits(&self, sheet: SheetId, r0: u32, r1: u32) -> EngineResult<Vec<RowFit>> {
        let ws = self.worksheet(sheet)?;
        let model = self.model();
        let (first, last) = (r0.min(MAX_ROWS - 1) as i32 + 1, r1.min(MAX_ROWS - 1) as i32 + 1);
        let rows: HashMap<i32, &Row> = ws.rows.iter().filter(|r| (first..=last).contains(&r.r)).map(|r| (r.r, r)).collect();
        let merges: Vec<_> = ws.merged_cells.iter().filter(|m| m.row <= last && m.last_row() >= first).collect();
        let mut looks: HashMap<i32, Look> = HashMap::new();
        let mut widths: HashMap<i32, f64> = HashMap::new();
        let usual = &self.base_style.font.name;
        let mut out = Vec::new();
        for row in first..=last {
            let own = rows.get(&row).copied();
            if own.is_some_and(|r| r.hidden || self.is_height_said(sheet, r)) {
                continue;
            }
            let mut fit = RowFit { row: (row - 1) as u32, fonts: Vec::new(), texts: Vec::new() };
            let mut tell = |look: &Look| {
                let font = &look.font;
                if (font.size > FITS || font.size == FITS && font.family != *usual) && !fit.fonts.contains(font) {
                    fit.fonts.push(font.clone());
                }
            };
            if let Some(r) = own.filter(|r| r.custom_format && r.s != 0) {
                tell(looks.entry(r.s).or_insert_with(|| self.look(r.s)));
            }
            for (col, cell) in ws.sheet_data.cells_in_row_between(row, 1, MAX_COLS as i32) {
                let look = looks.entry(cell.get_style()).or_insert_with(|| self.look(cell.get_style()));
                let merge = merges.iter().find(|m| m.row <= row && row <= m.last_row() && m.column <= col && col <= m.last_column());
                // As in Excel: a cell that goes over several rows makes none taller.
                if merge.is_some_and(|m| m.row != m.last_row()) {
                    continue;
                }
                tell(look);
                if !look.wrap || merge.is_some() {
                    continue;
                }
                let raw = raw_value(&cell, &model.workbook.shared_strings);
                if !matches!(raw, RawValue::Text(_)) {
                    continue;
                }
                let text = display::display(&raw, &look.number).text.into_owned();
                let width = *widths.entry(col).or_insert_with(|| {
                    let own = ws.cols.iter().find(|c| c.min <= col && col <= c.max && c.custom_width);
                    own.map_or_else(|| self.default_col_px(sheet), |c| chars_to_px(c.width))
                });
                // No letter is wider than it is tall: most of the texts need not be measured.
                if text.contains('\n') || text.chars().count() as f64 * look.font.size * 4.0 / 3.0 > width - 8.0 {
                    fit.texts.push(WrappedText { text, width, font: look.font.clone() });
                }
            }
            if !fit.fonts.is_empty() || !fit.texts.is_empty() {
                out.push(fit);
            }
        }
        Ok(out)
    }

    fn look(&self, xf: i32) -> Look {
        let style = styles::style_at(&self.model().workbook.styles, xf).unwrap_or_default();
        let wrap = style.alignment.as_ref().is_some_and(|a| a.wrap_text || a.horizontal == HorizontalAlignment::Justify);
        Look { font: RowFont { family: style.font.name.clone(), size: f64::from(style.font.sz), bold: style.font.b, italic: style.font.i }, wrap, number: style.num_fmt }
    }
}

/// The rows after inserting or deleting some.
pub(super) fn moved(rows: &BTreeSet<u32>, shift: &Shift) -> BTreeSet<u32> {
    let end = shift.index + shift.count;
    let place = |row: &u32| match *row {
        row if row < shift.index => Some(row),
        row if shift.insert => Some(row + shift.count),
        row => (row >= end).then(|| row - shift.count),
    };
    rows.iter().filter_map(place).collect()
}
