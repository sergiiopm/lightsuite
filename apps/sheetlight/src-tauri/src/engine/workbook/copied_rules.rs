//! The conditional formats and validations that go with the cells that are copied, filled or cleared.
//!
//! The engine has the conditional formats that change how cells look; the bars, the icons and the
//! validations come from the text of the file (`rules.rs`). Both have to get the same, so what is
//! copied inside a sheet goes to its log, and what comes from another place is kept as it is written.

use std::sync::Arc;

use ironcalc_base::cf_types::CfRule;
use ironcalc_base::types::Dxf;

use super::history::Batch;
use super::move_cells::{overlap, rule_input, with_formulas, Format};
use super::WorkbookBackend;
use crate::engine::types::*;
use crate::xlsx_package::a1;
use crate::xlsx_package::patch::copied::{Brought, Formats, Rule};
use crate::xlsx_package::patch::refs::{shift_rule_cells, translate, write_cells, Copied, Fates, Part, Shift};
use crate::xlsx_package::patch::rewrite::Rewriter;

/// The rules of the cells of a clip, for other sheets and workbooks.
#[derive(Debug, Default)]
pub struct ClipRules {
    written: Vec<Rule>,
    formats: Formats,
    /// The ones of the engine, from the last one to the first one that counts.
    engine: Vec<(Vec<CellRange>, CfRule, Option<Dxf>)>,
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
        let index = self.sheet_index(sheet)?;
        let mut engine = Vec::new();
        for (at, format) in self.worksheet(sheet)?.conditional_formatting.iter().enumerate() {
            let ranges = a1::parse_sqref(&format.range);
            if ranges.iter().any(|r| overlap(r, &cells)) {
                let dxf = self.model().get_dxf_for_conditional_formatting(index, at).ok().flatten();
                engine.push((format.priority, (ranges, format.cf_rule.clone(), dxf)));
            }
        }
        engine.sort_by_key(|(priority, _)| *priority);
        Ok(Some(Arc::new(ClipRules { written, formats, engine: engine.into_iter().map(|e| e.1).collect(), names: self.sheet_ids() })))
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
            self.follow_copied(b, sheet, Shift { time, ..Shift::of(part) })?;
            if let From::There { rules, cells, same_book } = from {
                let copied = Copied { from: *cells, under: *under, fill: false, turned: how.turned, all: how.all };
                self.bring_rules(b, sheet, rules, copied, time, *same_book)?;
            }
        }
        b.data(sheet);
        Ok(())
    }

    /// The formats of the engine after a change of the rules of a sheet, which goes to its log.
    fn follow_copied(&mut self, b: &mut Batch, sheet: SheetId, shift: Shift) -> EngineResult<()> {
        let (log, fates) = ([shift], Fates::default());
        let rewriter = Rewriter { own: &log, fates: &fates, tables: &[] };
        let index = self.sheet_index(sheet)?;
        let (mut formats, mut new) = (Vec::new(), Vec::new());
        for (at, format) in self.worksheet(sheet)?.conditional_formatting.iter().enumerate() {
            let now = shift_rule_cells(&format.range, &log, false)
                .map(|range| (range, with_formulas(&format.cf_rule, &|f| rewriter.rule_formula(f, &format.range, false))));
            formats.push(Format { sheet, index: at, now });
            let Some(Part::Copied(copied)) = shift.part else { continue };
            let cells = a1::parse_sqref(&format.range);
            if !copied.widens(&cells) {
                let dxf = self.model().get_dxf_for_conditional_formatting(index, at).ok().flatten();
                new.push((format.priority, (cells, format.cf_rule.clone(), dxf)));
            }
        }
        new.sort_by_key(|(priority, _)| *priority);
        self.write_formats(b, formats)?;
        if let Some(Part::Copied(copied)) = shift.part {
            self.add_copies(b, index, new.iter().map(|n| &n.1), copied)?;
        }
        self.extra_mut(sheet).log.push(shift);
        Ok(())
    }

    fn add_copies<'a>(&mut self, b: &mut Batch, index: u32, rules: impl Iterator<Item = &'a (Vec<CellRange>, CfRule, Option<Dxf>)>, copied: Copied) -> EngineResult<()> {
        for (cells, rule, dxf) in rules {
            let images = copied.images(cells);
            let (Some(old), Some(first)) = (cells.first(), images.first()) else { continue };
            let (rows, cols) = (i64::from(first.r0) - i64::from(old.r0), i64::from(first.c0) - i64::from(old.c0));
            let rule = with_formulas(rule, &|f| Some(translate(f, rows, cols)));
            if let Some(input) = rule_input(&rule, dxf.clone()) {
                self.ic(b, |um| um.add_conditional_formatting(index, &write_cells(&images), input))?;
            }
        }
        Ok(())
    }

    fn bring_rules(&mut self, b: &mut Batch, sheet: SheetId, rules: &ClipRules, copied: Copied, time: u32, same_book: bool) -> EngineResult<()> {
        // In another workbook, those sheets are others.
        let means_the_same = |formulas: &[String]| same_book || !formulas.iter().any(|f| names_sheets(f));
        let written: Vec<Rule> = rules
            .written
            .iter()
            .filter(|rule| (copied.all || !rule.validation) && means_the_same(&rule.formulas))
            .filter_map(|rule| rule.copied(copied.images(&rule.cells)))
            .collect();
        let engine = rules.engine.iter().filter(|(_, rule, _)| {
            let formulas = std::cell::RefCell::new(Vec::new());
            with_formulas(rule, &|f| {
                formulas.borrow_mut().push(f.to_string());
                None
            });
            means_the_same(&formulas.into_inner())
        });
        let index = self.sheet_index(sheet)?;
        self.add_copies(b, index, engine, copied)?;
        if !written.is_empty() {
            let names = if same_book { rules.names.clone() } else { Vec::new() };
            self.extra_mut(sheet).brought.push(Arc::new(Brought { time, rules: written, formats: rules.formats.clone(), names }));
        }
        Ok(())
    }
}
