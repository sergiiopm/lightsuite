//! The conditional formats and validations that go with the cells that are copied, filled or cleared.
//!
//! They come from the text of the file (`rules.rs`). What is copied inside a sheet goes to its log, and
//! what comes from another place is kept as it is written.

use std::sync::Arc;

use super::history::Batch;
use super::WorkbookBackend;
use crate::engine::types::*;
use crate::xlsx_package::patch::copied::{Brought, Formats, Rule};
use crate::xlsx_package::patch::refs::{Copied, Part, Shift};

/// The rules of the cells of a clip, for other sheets and workbooks.
#[derive(Debug, Default)]
pub struct ClipRules {
    written: Vec<Rule>,
    formats: Formats,
    /// What the sheets were called.
    names: Vec<(SheetId, String)>,
}

/// Where cells are copied from.
pub(super) enum From<'a> {
    /// The same sheet.
    Here(CellRange),
    /// Another one, of this workbook or not.
    There { rules: &'a ClipRules, cells: CellRange, same_book: bool },
    /// Nowhere: the cells just lose theirs.
    Nowhere,
}

/// How they are copied.
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct How {
    pub fill: bool,
    pub turned: bool,
    /// Validations too, not only formats.
    pub all: bool,
}

/// Whether a formula names another sheet or another workbook.
fn names_sheets(formula: &str) -> bool {
    let mut quoted = false;
    formula.chars().any(|c| {
        quoted ^= c == '"';
        c == '!' && !quoted
    })
}

impl WorkbookBackend {
    /// The rules of some cells as they are now. `None` without any.
    pub(super) fn clip_rules(&self, sheet: SheetId, cells: CellRange) -> EngineResult<Option<Arc<ClipRules>>> {
        let (written, formats) = self.written_rules(sheet, &[cells])?;
        if written.is_empty() {
            return Ok(None);
        }
        Ok(Some(Arc::new(ClipRules { written, formats, names: self.sheet_ids() })))
    }

    /// Gives some cells the rules of others, instead of their own.
    pub(super) fn copy_rules(&mut self, b: &mut Batch, sheet: SheetId, under: &[CellRange], from: &From<'_>, how: How) -> EngineResult<()> {
        let mut concerned = under.to_vec();
        if let From::Here(from) = from {
            concerned.push(*from);
        }
        let any = !self.written_rules(sheet, &concerned)?.0.is_empty();
        if !any && !matches!(from, From::There { .. }) {
            return Ok(());
        }
        for under in under {
            self.meta.clock += 1;
            let time = self.meta.clock;
            let part = match from {
                From::Here(from) => Part::Copied(Copied { from: *from, under: *under, fill: how.fill, turned: how.turned, all: how.all }),
                _ => Part::Cleared(*under, how.all),
            };
            self.extra_mut(sheet).log.push(Shift { time, ..Shift::of(part) });
            if let From::There { rules, cells, same_book } = from {
                let copied = Copied { from: *cells, under: *under, fill: false, turned: how.turned, all: how.all };
                self.bring_rules(sheet, rules, copied, time, *same_book);
            }
        }
        b.data(sheet);
        Ok(())
    }

    fn bring_rules(&mut self, sheet: SheetId, rules: &ClipRules, copied: Copied, time: u32, same_book: bool) {
        // In another workbook, those sheets are others.
        let means_the_same = |formulas: &[String]| same_book || !formulas.iter().any(|f| names_sheets(f));
        let written: Vec<Rule> = rules
            .written
            .iter()
            .filter(|rule| (copied.all || !rule.validation) && means_the_same(&rule.formulas))
            .filter_map(|rule| rule.copied(copied.images(&rule.cells)))
            .collect();
        if !written.is_empty() {
            let names = if same_book { rules.names.clone() } else { Vec::new() };
            self.extra_mut(sheet).brought.push(Arc::new(Brought { time, rules: written, formats: rules.formats.clone(), names }));
        }
    }
}
