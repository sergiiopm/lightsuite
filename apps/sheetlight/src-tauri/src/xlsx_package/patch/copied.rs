//! Conditional formats and validations that cells took to other cells when they were copied: new
//! elements for the sheet where they are now, written from the ones they had.
//!
//! What Excel does was measured: each copy is a rule of its own, before the others, unless it only
//! makes the first one longer (`Copied::widens`).

use std::cmp::Reverse;
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::Arc;

use crate::engine::types::{CellRange, SheetId};
use crate::xlsx_package::package::Package;
use crate::xlsx_package::{a1, xml};

use super::cells::set_child;
use super::refs::{self, write_cells, Fate, Fates, Part, Shift};
use super::rewrite::{Edits, Rewriter};
use super::sheet::prefix_of;
use super::structure::SheetPlan;

const X14: &str = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const XM: &str = "http://schemas.microsoft.com/office/excel/2006/main";

/// A `<conditionalFormatting>` or a `<dataValidation>`, of the sheet or of its extensions.
#[derive(Debug, Clone, PartialEq)]
pub struct Rule {
    pub validation: bool,
    /// Of Excel 2010, in `extLst`.
    pub modern: bool,
    pub cells: Vec<CellRange>,
    /// Said from the first of its cells, in the order of the text.
    pub formulas: Vec<String>,
    text: String,
}

/// The rules that some cells brought from another sheet, or another workbook, where they landed.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Brought {
    /// When. What happened to the sheet since then happened to them.
    pub time: u32,
    pub rules: Vec<Rule>,
    /// The formats that they name, by their number there.
    pub formats: Formats,
    /// What the sheets were called.
    pub names: Vec<(SheetId, String)>,
}

/// A rule as it is written in the sheet where it goes.
#[derive(Debug)]
pub struct Landed {
    validation: bool,
    modern: bool,
    /// When it was copied, the last time first. The last ones copied go before.
    times: Vec<u32>,
    text: String,
}

/// What is a formula in a rule: the text of an element, or the value of a limit.
fn holds_formula(e: &xml::Elem<'_>, modern: bool) -> bool {
    if modern { e.local() == "f" } else { matches!(e.local(), "formula" | "formula1" | "formula2") }
}

fn limit(e: &xml::Elem<'_>) -> Option<String> {
    e.attr("val").filter(|v| e.local() == "cfvo" && !v.is_empty() && v.parse::<f64>().is_err()).map(|v| v.into_owned())
}

/// The elements with a prefix, with another one, which goes with its colon.
pub fn renamed(text: &str, from: &str, to: &str) -> String {
    let mut edits = Edits::default();
    for e in xml::elements(text).iter().filter(|e| e.prefix().unwrap_or_default() == from) {
        let name = format!("{to}{}", e.local());
        edits.push(e.start + 1, e.start + 1 + e.name.len(), name.clone());
        if e.close_start > e.open_end || e.end > e.close_start {
            edits.push(e.close_start + 2, e.close_start + 2 + e.name.len(), name);
        }
    }
    edits.apply(text)
}

/// Every rule of a sheet.
pub fn rules_of(sheet: &str) -> Vec<Rule> {
    let mut out = Vec::new();
    for top in xml::elements_upto(sheet, 1).iter().filter(|e| e.depth == 1 && matches!(e.local(), "conditionalFormatting" | "dataValidations" | "extLst")) {
        let part = top.text(sheet);
        let elems = xml::elements(part);
        for e in elems.iter().filter(|e| matches!(e.local(), "conditionalFormatting" | "dataValidation")) {
            let modern = top.local() == "extLst";
            // Another prefix than the one of Excel would not mean the same in another sheet.
            if modern && e.prefix() != Some("x14") {
                continue;
            }
            let prefix = if modern { None } else { e.prefix() };
            let sqref = if modern { xml::child_text(part, &elems, e, "sqref").map(str::to_string) } else { e.attr("sqref").map(|v| v.into_owned()) };
            let formulas = xml::within(&elems, e).iter().filter_map(|i| {
                if holds_formula(i, modern) { Some(xml::unescape(i.inner(part)).into_owned()) } else { limit(i).filter(|_| !modern) }
            });
            out.push(Rule {
                validation: e.local() == "dataValidation",
                modern,
                cells: sqref.map(|s| a1::parse_sqref(&s)).unwrap_or_default(),
                formulas: formulas.collect(),
                text: prefix.map_or_else(|| e.text(part).to_string(), |prefix| renamed(e.text(part), prefix, "")),
            });
        }
    }
    out.retain(|rule| !rule.cells.is_empty());
    out
}

/// Another identifier, the same for both halves of a rule.
fn other_id(id: &str, times: &[u32], sheet: SheetId) -> String {
    let half = |salt: u8| {
        let mut hasher = DefaultHasher::new();
        (salt, id.to_ascii_uppercase(), times, sheet).hash(&mut hasher);
        hasher.finish()
    };
    let (a, b) = (half(1), half(2));
    format!("{{{:08X}-{:04X}-4{:03X}-{:04X}-{:012X}}}", a >> 32, (a >> 16) & 0xffff, a & 0xfff, 0x8000 | ((b >> 48) & 0x3fff), b & 0xffff_ffff_ffff)
}

impl Rule {
    /// The numbers of the formats that it names.
    pub fn formats(&self) -> Vec<u32> {
        xml::elements(&self.text).iter().filter(|e| e.local() == "cfRule").filter_map(|e| e.attr("dxfId")?.parse().ok()).collect()
    }

    /// The rule in other cells, which are copies of some of the ones it has.
    pub fn placed(&self, cells: Vec<CellRange>, change: impl Fn(&str) -> String) -> Rule {
        Rule { cells, formulas: self.formulas.iter().map(|f| change(f)).collect(), ..self.clone() }
    }

    /// The same text with other cells, formulas and identifiers. `format` says the number of a format here.
    fn write(&self, times: Vec<u32>, sheet: SheetId, format: &dyn Fn(u32) -> u32) -> Landed {
        let elems = xml::elements(&self.text);
        let mut formulas = self.formulas.iter();
        let mut edits = Edits::default();
        for (i, e) in elems.iter().enumerate() {
            let old = &self.text[e.start..e.open_end];
            let mut tag = xml::remove_attr(old, "xr:uid");
            if i == 0 && !self.modern {
                tag = xml::set_attr(&tag, "sqref", &write_cells(&self.cells));
            } else if i == 0 && !tag.contains("xmlns:xm=") {
                tag = xml::set_attr(&tag, "xmlns:xm", XM);
            }
            if e.local() == "cfRule" {
                if let Some(id) = e.attr("id") {
                    tag = xml::set_attr(&tag, "id", &other_id(&id, &times, sheet));
                }
                if let Some(number) = e.attr("dxfId").and_then(|v| v.parse().ok()) {
                    tag = xml::set_attr(&tag, "dxfId", &format(number).to_string());
                }
            }
            if holds_formula(e, self.modern) {
                if let Some(formula) = formulas.next() {
                    edits.push(e.open_end, e.close_start, xml::escape(formula));
                }
            } else if !self.modern && limit(e).is_some() {
                if let Some(formula) = formulas.next() {
                    tag = xml::set_attr(&tag, "val", formula);
                }
            } else if self.modern && e.local() == "sqref" {
                edits.push(e.open_end, e.close_start, write_cells(&self.cells));
            } else if !self.modern && e.local() == "id" {
                edits.push(e.open_end, e.close_start, other_id(e.inner(&self.text), &times, sheet));
            }
            if tag != old {
                edits.push(e.start, e.open_end, tag);
            }
        }
        Landed { validation: self.validation, modern: self.modern, times, text: edits.apply(&self.text) }
    }
}

/// The copies of a rule that were made since it is there, with what happened to them later. `times`
/// says when it was copied itself, if it was.
fn follow(rule: &Rule, log: &[Shift], fates: &Fates, times: &[u32], found: &mut Vec<(Vec<u32>, Rule)>) {
    let nothing = Fates::default();
    let sqref = write_cells(&rule.cells);
    let after = |log: &[Shift], fates: &Fates| -> Option<Rule> {
        let cells = a1::parse_sqref(&refs::shift_rule_cells(&sqref, log, rule.validation)?);
        let rewriter = Rewriter { own: log, fates, tables: &[] };
        Some(rule.placed(cells, |f| rewriter.rule_formula(f, &sqref, rule.validation).unwrap_or_else(|| f.to_string())))
    };
    let mut cells = rule.cells.clone();
    for (at, shift) in log.iter().enumerate() {
        if !shift.reaches(&cells) {
            continue;
        }
        if let Some(Part::Copied(copied)) = shift.part.filter(|_| !cells.is_empty()) {
            let concerns = (copied.all || !rule.validation) && cells.iter().any(|r| refs::common(*r, copied.from).is_some()) && !copied.widens(&cells);
            let images = if concerns { copied.images(&cells) } else { Vec::new() };
            // What names other sheets is followed at the end, only once.
            if let Some(copy) = (!images.is_empty()).then(|| after(&log[..at], &nothing)?.copied(images)).flatten() {
                follow(&copy, &log[at + 1..], fates, &[&[shift.time], times].concat(), found);
            }
        }
        cells = refs::shift_rule_cells(&write_cells(&cells), std::slice::from_ref(shift), rule.validation).map(|now| a1::parse_sqref(&now)).unwrap_or_default();
        if cells.is_empty() {
            break;
        }
    }
    if let (false, Some(now)) = (times.is_empty(), after(log, fates)) {
        found.push((times.to_vec(), now));
    }
}

impl Rule {
    /// The rule in the cells that are a copy of its own.
    pub fn copied(&self, images: Vec<CellRange>) -> Option<Rule> {
        let (old, new) = (refs::said_from(&self.cells, self.validation)?, refs::said_from(&images, self.validation)?);
        let (rows, cols) = (i64::from(new.0) - i64::from(old.0), i64::from(new.1) - i64::from(old.1));
        Some(self.placed(images, |f| refs::translate(f, rows, cols)))
    }
}

impl Brought {
    /// What happened since then to the sheets that were there.
    pub fn fates(&self, plan: &[SheetPlan]) -> Fates {
        let mut fates = Fates::default();
        for (id, name) in &self.names {
            let fate = match plan.iter().find(|s| s.id == *id) {
                Some(s) => Fate { renamed: (s.name != *name).then(|| s.name.clone()), deleted: false, log: s.log.iter().filter(|s| s.time > self.time).copied().collect() },
                None => Fate { deleted: true, ..Fate::default() },
            };
            fates.insert(name, fate);
        }
        plan.iter().for_each(|s| fates.home(s.id, &s.name, &s.log));
        fates
    }
}

/// The formats of the conditional formats of a workbook, in the order of their numbers.
pub fn formats_of(styles: &str) -> Vec<String> {
    let elems = xml::elements_upto(styles, 2);
    let prefix = prefix_of(styles);
    let list = elems.iter().find(|e| e.depth == 1 && e.local() == "dxfs");
    list.into_iter().flat_map(|list| xml::children(&elems, list)).map(|e| renamed(e.text(styles), prefix.trim_end_matches(':'), "")).collect()
}

/// The place of a format in the list, where it is added if it is not there.
pub fn number_of(formats: &mut Vec<String>, format: &str) -> u32 {
    let at = formats.iter().position(|f| f == format).unwrap_or_else(|| {
        formats.push(format.to_string());
        formats.len() - 1
    });
    at as u32
}

/// `styles.xml` with more formats after the ones that it has.
pub fn with_formats(styles: &str, new: &[String], all: usize) -> String {
    let prefix = prefix_of(styles);
    let new: String = new.iter().map(|f| renamed(f, "", &prefix)).collect();
    let elems = xml::elements_upto(styles, 1);
    let mut edits = Edits::default();
    match elems.iter().find(|e| e.depth == 1 && e.local() == "dxfs") {
        Some(list) => {
            let tag = xml::set_attr(&styles[list.start..list.open_end], "count", &all.to_string());
            let tag = tag.trim_end_matches('>').trim_end_matches('/').trim_end().to_string();
            edits.push(list.start, list.end, format!("{tag}>{}{new}</{}>", list.inner(styles), list.name));
        }
        None => {
            let Some(root) = xml::root(&elems) else { return styles.to_string() };
            let at = elems.iter().find(|e| e.depth == 1 && matches!(e.local(), "tableStyles" | "colors" | "extLst")).map_or(root.close_start, |e| e.start);
            edits.push(at, at, format!("<{prefix}dxfs count=\"{all}\">{new}</{prefix}dxfs>"));
        }
    }
    edits.apply(styles)
}

const STYLES: &str = "xl/styles.xml";

/// The rules that cells brought to a sheet: `text` is the one of the original, and `fates` what
/// happened to what its formulas name. The formats that they need are added to `formats`.
pub fn landed(text: &str, sheet: &SheetPlan, plan: &[SheetPlan], fates: &Fates, formats: &mut Vec<String>, validations: bool) -> Vec<Landed> {
    let mut out: Vec<Landed> = Vec::new();
    let mut found = Vec::new();
    if sheet.log.iter().any(|s| matches!(s.part, Some(Part::Copied(_)))) {
        rules_of(text).iter().for_each(|rule| follow(rule, &sheet.log, fates, &[], &mut found));
    }
    out.extend(found.into_iter().map(|(times, rule)| rule.write(times, sheet.id, &|number| number)));
    for brought in &sheet.brought {
        let fates = brought.fates(plan);
        let log: Vec<Shift> = sheet.log.iter().filter(|s| s.time > brought.time).copied().collect();
        let numbers: Vec<(u32, u32)> = brought.formats.iter().map(|(number, format)| (*number, number_of(formats, format))).collect();
        let here = |number: u32| numbers.iter().find(|(there, _)| *there == number).map_or(number, |(_, here)| *here);
        for rule in brought.rules.iter().filter(|rule| validations || !rule.validation) {
            let mut found = Vec::new();
            follow(rule, &log, &fates, &[brought.time], &mut found);
            out.extend(found.into_iter().map(|(times, rule)| rule.write(times, sheet.id, &here)));
        }
    }
    out
}

fn arrived(pkg: &mut Package, text: &str, sheet: &SheetPlan, plan: &[SheetPlan], fates: &Fates) -> Vec<Landed> {
    let styles = pkg.text(STYLES).unwrap_or_default();
    let mut formats = formats_of(&styles);
    let before = formats.len();
    let out = landed(text, sheet, plan, fates, &mut formats, true);
    if formats.len() > before && !styles.is_empty() {
        pkg.set_text(STYLES, with_formats(&styles, &formats[before..], formats.len()));
    }
    out
}

/// What the copies of a sheet have, to be written when the rest of it is as it must be.
pub struct Arrived(Vec<Landed>);

impl Arrived {
    pub fn read(pkg: &mut Package, path: &str, sheet: &SheetPlan, plan: &[SheetPlan], fates: &Fates) -> Option<Arrived> {
        let concerns = !sheet.brought.is_empty() || sheet.log.iter().any(|s| matches!(s.part, Some(Part::Copied(_))));
        let text = concerns.then(|| pkg.text(path)).flatten()?;
        Some(Arrived(arrived(pkg, &text, sheet, plan, fates))).filter(|new| !new.0.is_empty())
    }

    pub fn write(self, pkg: &mut Package, path: &str) {
        if let Some(text) = pkg.text(path) {
            pkg.set_text(path, receive(&text, self.0));
        }
    }
}

/// A sheet with rules that come from other cells, before the ones that it has.
pub fn receive(sheet: &str, new: Vec<Landed>) -> String {
    let priority = |tag: &xml::Elem<'_>| tag.attr("priority").and_then(|p| p.parse::<u32>().ok()).filter(|_| tag.local() == "cfRule");
    // The rules of the last ones copied go first, and each copy in the order that it had.
    let mut order = Vec::new();
    for (i, landed) in new.iter().enumerate() {
        order.extend(xml::elements(&landed.text).iter().filter_map(|e| Some((Reverse(&landed.times), priority(e)?, i, e.start))));
    }
    order.sort_unstable();
    let places: HashMap<(usize, usize), u32> = order.iter().zip(1..).map(|((_, _, of, at), place)| ((*of, *at), place)).collect();
    let renumbered = |text: &str, to: &dyn Fn(u32, usize) -> u32| {
        let mut edits = Edits::default();
        for e in xml::elements(text) {
            if let Some(old) = priority(&e) {
                edits.push(e.start, e.open_end, xml::set_attr(&text[e.start..e.open_end], "priority", &to(old, e.start).to_string()));
            }
        }
        edits.apply(text)
    };
    let more = order.len() as u32;
    let mut out = sheet.to_string();
    if more > 0 {
        let mut edits = Edits::default();
        for e in xml::elements_upto(sheet, 1).iter().filter(|e| e.depth == 1 && matches!(e.local(), "conditionalFormatting" | "extLst")) {
            edits.push(e.start, e.end, renumbered(e.text(sheet), &|old, _| old.saturating_add(more)));
        }
        out = edits.apply(sheet);
    }
    // Formats and validations, and of each the ones of the sheet and those of its extensions.
    let mut texts = [[String::new(), String::new()], [String::new(), String::new()]];
    for (i, landed) in new.iter().enumerate() {
        let place = |_: u32, start: usize| places.get(&(i, start)).copied().unwrap_or(1);
        texts[usize::from(landed.validation)][usize::from(landed.modern)].push_str(&renumbered(&landed.text, &place));
    }
    let prefix = prefix_of(sheet);
    let [[formats, new_formats], [validations, new_validations]] = texts;
    if !formats.is_empty() {
        let formats = renamed(&formats, "", &prefix);
        out = match xml::elements_upto(&out, 1).iter().find(|e| e.depth == 1 && e.local() == "conditionalFormatting") {
            Some(first) => format!("{}{formats}{}", &out[..first.start], &out[first.start..]),
            None => set_child(&out, "conditionalFormatting", &formats),
        };
    }
    if !validations.is_empty() {
        let elems = xml::elements_upto(&out, 2);
        let list = elems.iter().find(|e| e.depth == 1 && e.local() == "dataValidations");
        let count = list.map_or(0, |list| xml::children(&elems, list).count()) + new.iter().filter(|l| l.validation && !l.modern).count();
        let tag = list.map_or_else(|| format!("<{prefix}dataValidations>"), |list| out[list.start..list.open_end].to_string());
        let tag = xml::set_attr(&tag, "count", &count.to_string());
        let list = format!("{tag}{}{}</{prefix}dataValidations>", list.map_or("", |list| list.inner(&out)), renamed(&validations, "", &prefix));
        out = set_child(&out, "dataValidations", &list);
    }
    for (validation, new) in [(true, new_validations), (false, new_formats)] {
        if !new.is_empty() {
            out = extend(&out, validation, &new);
        }
    }
    out
}

/// Puts rules of Excel 2010 in the extensions of a sheet.
pub fn extend(sheet: &str, validation: bool, rules: &str) -> String {
    let (uri, name) = if validation { ("{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}", "dataValidations") } else { ("{78C0D931-6437-407d-A8EE-F0AAD7539E65}", "conditionalFormattings") };
    let several = xml::elements(rules).iter().filter(|e| e.depth == 0).count();
    let count = if validation { format!(" count=\"{several}\"") } else { String::new() };
    let prefix = prefix_of(sheet);
    let new = format!("<{prefix}ext uri=\"{uri}\" xmlns:x14=\"{X14}\"><x14:{name}{count}>{rules}</x14:{name}></{prefix}ext>");
    let tops = xml::elements_upto(sheet, 1);
    let Some(list) = tops.iter().find(|e| e.depth == 1 && e.local() == "extLst") else {
        return set_child(sheet, "extLst", &format!("<{prefix}extLst>{new}</{prefix}extLst>"));
    };
    let part = list.text(sheet);
    let elems = xml::elements(part);
    let mut edits = Edits::default();
    match elems.iter().find(|e| e.local() == name && e.depth == 2 && e.prefix() == Some("x14") && e.close_start > e.open_end) {
        Some(there) => {
            if validation {
                let count = (xml::children(&elems, there).count() + several).to_string();
                edits.push(there.start, there.open_end, xml::set_attr(&part[there.start..there.open_end], "count", &count));
            }
            edits.push(there.open_end, there.open_end, rules);
        }
        // Excel wants its extensions in some order, with the formats before the rest.
        None => edits.push(list.open_end - list.start, list.open_end - list.start, new),
    }
    format!("{}{}{}", &sheet[..list.start], edits.apply(part), &sheet[list.end..])
}

/// A workbook that the engine wrote whole, with the rules that cells brought and those that were
/// edited. The engine writes none.
pub fn bring(pkg: &mut Package, paths: &[String], plan: &[SheetPlan]) {
    for (path, sheet) in paths.iter().zip(plan) {
        if let Some(new) = Arrived::read(pkg, path, sheet, plan, &Fates::default()) {
            new.write(pkg, path);
        }
        super::formats::settle(pkg, path, sheet, plan);
    }
}

/// Formats by their number.
pub type Formats = Vec<(u32, String)>;

/// The rules that cells of other sheets brought to one.
pub type BroughtRules = Vec<Arc<Brought>>;
