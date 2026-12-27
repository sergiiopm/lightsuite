//! The data validations of the file, and the conditional formats (`conditional.rs`, `marks.rs`).
//!
//! They are read from the original XML after doing to it what saving would do (`structure::apply`):
//! what is said of a cell is what the saved file will say of it.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::sync::Arc;

use super::move_cells::overlap;
use super::{print, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::package::{Package, CONTENT_TYPES};
use crate::xlsx_package::patch::copied::{formats_of, rules_of, Formats, Rule};
use crate::xlsx_package::patch::formats::only_formats;
use crate::xlsx_package::patch::structure::{self, SheetPlan};
use crate::xlsx_package::{a1, xml};

/// What the original has around the cells, and what comes of it now.
#[derive(Default)]
pub(super) struct Rules {
    /// `None` when there is no file.
    original: Option<Package>,
    /// The original has some rule.
    any: bool,
    now: RefCell<Option<Now>>,
    /// The same with the preview.
    shown: RefCell<Option<Now>>,
}

struct Now {
    plan: Vec<SheetPlan>,
    sheets: Arc<Vec<SheetRules>>,
    /// The formats that the rules name by their number.
    formats: Arc<Vec<String>>,
}

/// The rules of a sheet.
#[derive(Debug, Default)]
pub(super) struct SheetRules {
    pub validations: Vec<Validation>,
    pub marks: super::marks::MarkRules,
    /// The conditional formats, the first one first.
    pub formats: Vec<super::conditional::Format>,
    /// A sheet with nothing but them.
    pub text: String,
    pub page: PageSetup,
    /// All of them, as they are written.
    pub written: Vec<Rule>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct Validation {
    pub kind: RuleKind,
    pub operator: String,
    pub blank: bool,
    pub arrow: bool,
    pub prompt: Option<RulePrompt>,
    /// `None` when it does not complain of anything.
    pub level: Option<RuleLevel>,
    pub title: Option<String>,
    pub text: Option<String>,
    pub ranges: Vec<CellRange>,
    /// Said from the first cell of the first range.
    pub formulas: [String; 2],
}

/// The elements of a sheet that have rules.
const KEPT: [&str; 3] = ["conditionalFormatting", "dataValidations", "extLst"];

/// A sheet with only its rules and how it is printed, and whether it has some rule.
fn bare(text: &str) -> Option<(String, bool)> {
    let elems = xml::elements_upto(text, 1);
    let root = xml::root(&elems)?;
    let cells = elems.iter().find(|e| e.depth == 1 && e.local() == "sheetData")?;
    let kept = |before: bool| -> String {
        let is_kept = |e: &&xml::Elem<'_>| e.depth == 1 && (e.start < cells.start) == before && (KEPT.contains(&e.local()) || print::KEPT.contains(&e.local()));
        elems.iter().filter(is_kept).map(|e| e.text(text)).collect()
    };
    let after = kept(false);
    let any = ["dataValidation", "conditionalFormatting"].iter().any(|word| after.contains(word));
    Some((format!("{}{}<{}/>{after}</{}>", &text[root.start..root.open_end], kept(true), cells.name, root.name), any))
}

const STYLES: &str = "xl/styles.xml";

/// The formats of conditional formats, alone.
fn only_dxfs(styles: &str) -> String {
    let formats: String = formats_of(styles).concat();
    format!("<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><dxfs>{formats}</dxfs></styleSheet>")
}

/// The original of a workbook that has none.
fn blank() -> Package {
    let mut pkg = Package::default();
    pkg.set_text(CONTENT_TYPES, "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/></Types>".to_string());
    pkg.set_text("_rels/.rels", "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>".to_string());
    pkg.set_text("xl/workbook.xml", "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets></sheets></workbook>".to_string());
    pkg.set_text(STYLES, only_dxfs(""));
    pkg
}

impl Rules {
    pub fn of(pkg: &Package) -> Rules {
        let sheets = pkg.worksheets();
        let texts: Vec<Option<(String, bool)>> = sheets.iter().map(|(_, path)| pkg.view(path).and_then(|text| bare(&text))).collect();
        let any = texts.iter().any(|text| text.as_ref().is_some_and(|(_, any)| *any));
        let mut original = Package::default();
        let workbook = pkg.workbook_path();
        for part in [CONTENT_TYPES.to_string(), "_rels/.rels".to_string(), workbook.clone(), crate::xlsx_package::package::rels_path(&workbook)] {
            if let Some(data) = pkg.get(&part) {
                original.set(&part, data.to_vec());
            }
        }
        for ((_, path), text) in sheets.iter().zip(texts) {
            let text = text.map(|(text, _)| text).unwrap_or_else(|| "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData/></worksheet>".to_string());
            original.set_text(path, text);
        }
        if let (true, Some(styles)) = (any, pkg.view(STYLES)) {
            original.set_text(STYLES, only_dxfs(&styles));
        } else {
            original.set_text(STYLES, only_dxfs(""));
        }
        Rules { original: Some(original), any, ..Rules::default() }
    }
}

fn read(text: &str, dxfs: &[String]) -> SheetRules {
    let elems = xml::elements(text);
    let mut out = SheetRules { marks: super::marks::MarkRules::read(text, &elems), written: rules_of(text), page: print::read(text, &elems), ..SheetRules::default() };
    if text.contains("cfRule") {
        // The places of the rules are those of this text.
        out.text = only_formats(text);
        out.formats = super::conditional::read(&out.text, dxfs);
    }
    for e in elems.iter().filter(|e| e.local() == "dataValidation") {
        let word = |name: &str| e.attr(name).map(|v| escapes(&v)).filter(|v| !v.is_empty());
        let on = |name: &str| e.attr(name).is_some_and(|v| matches!(&*v, "1" | "true" | "on"));
        // Those of `extLst` say the cells and the formulas in elements of their own.
        let inner = |name: &str| {
            let found = xml::descendants(&elems, e, name).next()?;
            let deeper = xml::children(&elems, found).next().unwrap_or(found);
            Some(xml::unescape(deeper.inner(text)).into_owned())
        };
        let sqref = e.attr("sqref").map(|v| v.into_owned()).or_else(|| inner("sqref")).unwrap_or_default();
        let prompt = (word("promptTitle"), word("prompt"));
        out.validations.push(Validation {
            kind: match e.attr("type").as_deref() {
                Some("whole") => RuleKind::Whole,
                Some("decimal") => RuleKind::Decimal,
                Some("list") => RuleKind::List,
                Some("date") => RuleKind::Date,
                Some("time") => RuleKind::Time,
                Some("textLength") => RuleKind::TextLength,
                Some("custom") => RuleKind::Custom,
                _ => RuleKind::Any,
            },
            operator: e.attr("operator").map_or_else(|| "between".to_string(), |v| v.into_owned()),
            blank: on("allowBlank"),
            // The name of the attribute says the opposite.
            arrow: !on("showDropDown"),
            prompt: (on("showInputMessage") && (prompt.0.is_some() || prompt.1.is_some()))
                .then(|| RulePrompt { title: prompt.0.unwrap_or_default(), text: prompt.1.unwrap_or_default() }),
            level: on("showErrorMessage").then(|| match e.attr("errorStyle").as_deref() {
                Some("warning") => RuleLevel::Warning,
                Some("information") => RuleLevel::Information,
                _ => RuleLevel::Stop,
            }),
            title: word("errorTitle"),
            text: word("error"),
            ranges: a1::parse_sqref(&sqref),
            formulas: [inner("formula1").unwrap_or_default(), inner("formula2").unwrap_or_default()],
        });
    }
    out
}

/// `_x000a_`, as Excel writes the end of a line in an attribute.
fn escapes(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("_x") {
        out.push_str(&rest[..at]);
        let code = rest.get(at + 2..at + 6).filter(|_| rest[at + 6..].starts_with('_')).and_then(|hex| char::from_u32(u32::from_str_radix(hex, 16).ok()?));
        match code {
            Some(c) => {
                out.push(c);
                rest = &rest[at + 7..];
            }
            None => {
                out.push_str("_x");
                rest = &rest[at + 2..];
            }
        }
    }
    out.push_str(rest);
    out.replace("\r\n", "\n")
}

impl WorkbookBackend {
    /// The rules of a sheet as they are now.
    pub(super) fn sheet_rules(&self, sheet: SheetId) -> EngineResult<Option<(Arc<Vec<SheetRules>>, usize)>> {
        let index = self.sheet_index(sheet)? as usize;
        if !self.any_rules() {
            return Ok(None);
        }
        Ok(Some((self.replayed(), index)))
    }

    fn any_rules(&self) -> bool {
        self.rules.any || self.meta.sheets.values().any(|e| !e.brought.is_empty() || e.formats.is_some())
    }

    /// The same as `sheet_rules` with the conditional formats that are being previewed.
    pub(super) fn shown_rules(&self, sheet: SheetId) -> EngineResult<Option<(Arc<Vec<SheetRules>>, usize)>> {
        let Some((previewed, edited)) = &self.preview else { return self.sheet_rules(sheet) };
        let index = self.sheet_index(sheet)? as usize;
        let mut plan = self.plan();
        plan.iter_mut().filter(|s| s.id == *previewed).for_each(|s| s.formats = Some(edited.clone()));
        Ok(Some((self.done_again(plan, &self.rules.shown), index)))
    }

    /// The formats that the rules name by their number.
    pub(super) fn format_texts(&self) -> Vec<String> {
        if !self.any_rules() {
            return Vec::new();
        }
        self.replayed();
        self.rules.now.borrow().as_ref().map(|n| n.formats.to_vec()).unwrap_or_default()
    }

    /// What the original says of each sheet as it is now.
    pub(super) fn replayed(&self) -> Arc<Vec<SheetRules>> {
        self.done_again(self.plan(), &self.rules.now)
    }

    fn done_again(&self, plan: Vec<SheetPlan>, kept: &RefCell<Option<Now>>) -> Arc<Vec<SheetRules>> {
        let mut now = kept.borrow_mut();
        if now.as_ref().is_none_or(|n| n.plan != plan) {
            let mut pkg = self.rules.original.clone().unwrap_or_else(blank);
            let (paths, _) = structure::apply(&mut pkg, &plan);
            let formats = pkg.view(STYLES).map(|styles| formats_of(&styles)).unwrap_or_default();
            let mut sheets: Vec<SheetRules> = paths.iter().map(|path| pkg.view(path).map(|text| read(&text, &formats)).unwrap_or_default()).collect();
            if let Some(workbook) = pkg.view(&pkg.workbook_path()) {
                print::read_names(&workbook, &mut sheets.iter_mut().map(|s| &mut s.page).collect::<Vec<_>>());
            }
            *now = Some(Now { plan, sheets: Arc::new(sheets), formats: Arc::new(formats) });
        }
        now.as_ref().map(|n| n.sheets.clone()).unwrap_or_default()
    }

    /// The rules that some cells of a sheet have, as they are written, with the formats they name.
    pub(super) fn written_rules(&self, sheet: SheetId, cells: &[CellRange]) -> EngineResult<(Vec<Rule>, Formats)> {
        let Some((sheets, index)) = self.sheet_rules(sheet)? else { return Ok(Default::default()) };
        let Some(sheet) = sheets.get(index) else { return Ok(Default::default()) };
        let rules: Vec<Rule> = sheet.written.iter().filter(|rule| rule.cells.iter().any(|r| cells.iter().any(|c| overlap(r, c)))).cloned().collect();
        let now = self.rules.now.borrow();
        let text = |number: &u32| now.as_ref().and_then(|n| n.formats.get(*number as usize).cloned());
        let numbers: BTreeSet<u32> = rules.iter().flat_map(Rule::formats).collect();
        let formats = numbers.into_iter().filter_map(|number| Some((number, text(&number)?))).collect();
        Ok((rules, formats))
    }

    fn validation(&self, sheet: SheetId, cell: CellAddress) -> EngineResult<Option<Validation>> {
        let Some((sheets, index)) = self.sheet_rules(sheet)? else { return Ok(None) };
        let here = |v: &&Validation| v.ranges.iter().any(|r| (r.r0..=r.r1).contains(&cell.row) && (r.c0..=r.c1).contains(&cell.col));
        Ok(sheets.get(index).and_then(|s| s.validations.iter().find(here)).cloned())
    }

    pub(super) fn cell_rule_impl(&mut self, sheet: SheetId, cell: CellAddress) -> EngineResult<Option<CellRule>> {
        let Some(rule) = self.validation(sheet, cell)? else { return Ok(None) };
        let entries = if rule.kind == RuleKind::List { self.rule_entries(&rule, sheet, cell)? } else { Vec::new() };
        Ok(Some(CellRule {
            kind: rule.kind,
            entries,
            arrow: rule.kind == RuleKind::List && rule.arrow,
            prompt: rule.prompt,
        }))
    }

    pub(super) fn check_rule_impl(&mut self, sheet: SheetId, cell: CellAddress, input: &str) -> EngineResult<Option<RuleBreach>> {
        let Some(rule) = self.validation(sheet, cell)? else { return Ok(None) };
        let Some(level) = rule.level else { return Ok(None) };
        let accepted = self.accepts(&rule, sheet, cell, input)?;
        Ok((!accepted).then_some(RuleBreach { level, title: rule.title, text: rule.text }))
    }
}
