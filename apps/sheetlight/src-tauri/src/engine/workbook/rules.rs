//! The data validations of the file.
//!
//! They are read from the original XML after doing to it what saving would do (`structure::apply`):
//! what is said of a cell is what the saved file will say of it.

use std::cell::RefCell;
use std::sync::Arc;

use super::WorkbookBackend;
use crate::engine::types::*;
use crate::xlsx_package::package::{Package, CONTENT_TYPES};
use crate::xlsx_package::patch::structure::{self, SheetPlan};
use crate::xlsx_package::{a1, xml};

/// What the original has around the cells, and what comes of it now.
#[derive(Default)]
pub(super) struct Rules {
    original: Option<Package>,
    now: RefCell<Option<Now>>,
}

struct Now {
    plan: Vec<SheetPlan>,
    sheets: Arc<Vec<SheetRules>>,
}

/// The rules of a sheet.
#[derive(Debug, Default)]
pub(super) struct SheetRules {
    pub validations: Vec<Validation>,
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

/// A sheet with only its rules. `None` when it has none.
fn bare(text: &str) -> Option<String> {
    let elems = xml::elements_upto(text, 1);
    let root = xml::root(&elems)?;
    let cells = elems.iter().find(|e| e.depth == 1 && e.local() == "sheetData")?;
    let kept: String = elems.iter().filter(|e| e.depth == 1 && KEPT.contains(&e.local())).map(|e| e.text(text)).collect();
    let any = ["dataValidation", "dataBar", "iconSet"].iter().any(|word| kept.contains(word));
    any.then(|| format!("{}<{}/>{kept}</{}>", &text[root.start..root.open_end], cells.name, root.name))
}

impl Rules {
    pub fn of(pkg: &Package) -> Rules {
        let sheets = pkg.worksheets();
        let texts: Vec<Option<String>> = sheets.iter().map(|(_, path)| pkg.view(path).and_then(|text| bare(&text))).collect();
        if texts.iter().all(Option::is_none) {
            return Rules::default();
        }
        let mut original = Package::default();
        let workbook = pkg.workbook_path();
        for part in [CONTENT_TYPES.to_string(), "_rels/.rels".to_string(), workbook.clone(), crate::xlsx_package::package::rels_path(&workbook)] {
            if let Some(data) = pkg.get(&part) {
                original.set(&part, data.to_vec());
            }
        }
        for ((_, path), text) in sheets.iter().zip(texts) {
            let text = text.unwrap_or_else(|| "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData/></worksheet>".to_string());
            original.set_text(path, text);
        }
        Rules { original: Some(original), now: RefCell::default() }
    }
}

fn read(text: &str) -> SheetRules {
    let elems = xml::elements(text);
    let mut out = SheetRules::default();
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

/// The entries of `"a,b,c"`.
fn literal(formula: &str) -> Option<Vec<String>> {
    let inner = formula.trim().strip_prefix('"')?.strip_suffix('"')?;
    Some(inner.replace("\"\"", "\"").split(',').map(|entry| entry.trim().to_string()).collect())
}

impl WorkbookBackend {
    /// The rules of a sheet as they are now.
    pub(super) fn sheet_rules(&self, sheet: SheetId) -> EngineResult<Option<(Arc<Vec<SheetRules>>, usize)>> {
        let index = self.sheet_index(sheet)? as usize;
        let Some(original) = &self.rules.original else { return Ok(None) };
        let plan = self.plan();
        let mut now = self.rules.now.borrow_mut();
        if now.as_ref().is_none_or(|n| n.plan != plan) {
            let mut pkg = original.clone();
            let (paths, _) = structure::apply(&mut pkg, &plan);
            let sheets = paths.iter().map(|path| pkg.view(path).map(|text| read(&text)).unwrap_or_default()).collect();
            *now = Some(Now { plan, sheets: Arc::new(sheets) });
        }
        Ok(now.as_ref().map(|n| (n.sheets.clone(), index)))
    }

    fn validation(&self, sheet: SheetId, cell: CellAddress) -> EngineResult<Option<Validation>> {
        let Some((sheets, index)) = self.sheet_rules(sheet)? else { return Ok(None) };
        let here = |v: &&Validation| v.ranges.iter().any(|r| (r.r0..=r.r1).contains(&cell.row) && (r.c0..=r.c1).contains(&cell.col));
        Ok(sheets.get(index).and_then(|s| s.validations.iter().find(here)).cloned())
    }

    pub(super) fn cell_rule_impl(&mut self, sheet: SheetId, cell: CellAddress) -> EngineResult<Option<CellRule>> {
        let Some(rule) = self.validation(sheet, cell)? else { return Ok(None) };
        let entries = if rule.kind == RuleKind::List { literal(&rule.formulas[0]).unwrap_or_default() } else { Vec::new() };
        Ok(Some(CellRule {
            kind: rule.kind,
            entries: entries.into_iter().map(|entry| RuleEntry { shown: entry.clone(), input: entry, num_fmt: None }).collect(),
            arrow: rule.kind == RuleKind::List && rule.arrow,
            prompt: rule.prompt,
        }))
    }

    pub(super) fn check_rule_impl(&mut self, sheet: SheetId, cell: CellAddress, input: &str) -> EngineResult<Option<RuleBreach>> {
        let Some(rule) = self.validation(sheet, cell)? else { return Ok(None) };
        let Some(level) = rule.level else { return Ok(None) };
        let accepted = match rule.kind {
            RuleKind::List => literal(&rule.formulas[0]).is_none_or(|entries| input.is_empty() || entries.iter().any(|entry| entry == input)),
            _ => true,
        };
        Ok((!accepted).then_some(RuleBreach { level, title: rule.title, text: rule.text }))
    }
}
