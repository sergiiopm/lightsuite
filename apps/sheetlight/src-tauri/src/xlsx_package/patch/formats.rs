//! The conditional formats of a sheet once somebody has edited them.
//!
//! They stop being the ones of the original file: from then on they are the text that was left after
//! the last edit, and what happens to the cells later (`log`, `brought`) is done again on that text.
//! What was not edited keeps the text that it had, with all that Sheetlight does not know of it.

use crate::engine::types::{CellRange, SheetId};
use crate::xlsx_package::package::Package;
use crate::xlsx_package::{a1, xml};

use super::cells::set_child;
use super::copied::{self, extend, formats_of, number_of, renamed, with_formats, Brought};
use super::refs::{write_cells, Shift};
use super::rewrite::{Edits, Rewriter};
use super::sheet::prefix_of;
use super::structure::{self, SheetPlan};

const STYLES: &str = "xl/styles.xml";
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const X14: &str = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const XM: &str = "http://schemas.microsoft.com/office/excel/2006/main";
/// The extension of a rule that says which one of Excel 2010 completes it.
const HALF: &str = "{B025F937-C7B1-47D3-B67F-A62EFF666E3E}";

/// The conditional formats as the last edit left them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Edited {
    /// When. What happened to the sheet since then happened to them.
    pub time: u32,
    /// A sheet with nothing else.
    pub sheet: String,
    /// The formats that they name by their number.
    pub formats: Vec<String>,
    /// What the sheets were called.
    pub names: Vec<(SheetId, String)>,
}

/// A rule, and where its text is.
#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub priority: i64,
    /// Of Excel 2010, in `extLst`.
    pub modern: bool,
    pub cells: Vec<CellRange>,
    /// The `cfRule`.
    pub start: usize,
    pub end: usize,
    /// The identifier of its half of Excel 2010.
    pub half: Option<String>,
}

fn has_priority(e: &xml::Elem<'_>) -> Option<i64> {
    e.attr("priority").and_then(|p| p.parse().ok())
}

/// The cells of a `conditionalFormatting`.
pub fn cells_of(text: &str, elems: &[xml::Elem<'_>], holder: &xml::Elem<'_>) -> Vec<CellRange> {
    let sqref = holder.attr("sqref").map(|v| v.into_owned()).or_else(|| xml::child_text(text, elems, holder, "sqref").map(str::to_string));
    sqref.map(|s| a1::parse_sqref(&s)).unwrap_or_default()
}

/// The identifier of the half of Excel 2010 that a rule names.
fn half_of(text: &str, elems: &[xml::Elem<'_>], rule: &xml::Elem<'_>) -> Option<String> {
    xml::descendants(elems, rule, "id").next().map(|e| e.inner(text).trim().to_string())
}

/// The rules of a sheet, the first one first. The halves that complete others are not there.
pub fn places(text: &str) -> Vec<Place> {
    let elems = xml::elements(text);
    let mut out = Vec::new();
    for holder in elems.iter().filter(|e| e.local() == "conditionalFormatting") {
        let cells = cells_of(text, &elems, holder);
        if cells.is_empty() {
            continue;
        }
        for rule in xml::children(&elems, holder).filter(|e| e.local() == "cfRule") {
            let modern = holder.depth > 1;
            let priority = has_priority(rule);
            if modern && priority.is_none() {
                continue;
            }
            let half = if modern { None } else { half_of(text, &elems, rule) };
            out.push(Place { priority: priority.unwrap_or(i64::MAX), modern, cells: cells.clone(), start: rule.start, end: rule.end, half });
        }
    }
    out.sort_by_key(|p| p.priority);
    out
}

/// The half of Excel 2010 with an identifier.
fn half_at<'a>(elems: &[xml::Elem<'a>], id: &str) -> Option<xml::Elem<'a>> {
    elems.iter().find(|e| e.local() == "cfRule" && has_priority(e).is_none() && e.attr("id").is_some_and(|v| v.eq_ignore_ascii_case(id))).copied()
}

/// The rule in `place` and its other half, without what is around them.
pub fn text_of(sheet: &str, place: &Place) -> (String, Option<String>) {
    let elems = xml::elements(sheet);
    let half = place.half.as_deref().and_then(|id| half_at(&elems, id)).map(|e| e.text(sheet).to_string());
    (sheet[place.start..place.end].to_string(), half)
}

/// Takes elements out, and what held them when nothing is left in it.
fn without(sheet: &str, starts: &[usize]) -> String {
    let elems = xml::elements(sheet);
    let mut gone: Vec<usize> = starts.to_vec();
    // From the inside to the outside.
    for name in ["conditionalFormatting", "conditionalFormattings", "ext", "extLst"] {
        for holder in elems.iter().filter(|e| e.local() == name) {
            let mut inside = xml::children(&elems, holder).filter(|e| e.local() != "sqref").peekable();
            if inside.peek().is_some() && inside.all(|e| gone.contains(&e.start)) {
                gone.push(holder.start);
            }
        }
    }
    let mut edits = Edits::default();
    for e in elems.iter().filter(|e| gone.contains(&e.start)) {
        edits.push(e.start, e.end, "");
    }
    edits.apply(sheet)
}

/// A sheet without a rule.
pub fn remove(sheet: &str, place: &Place) -> String {
    let elems = xml::elements(sheet);
    let mut starts = vec![place.start];
    starts.extend(place.half.as_deref().and_then(|id| half_at(&elems, id)).map(|e| e.start));
    without(sheet, &starts)
}

/// Gives each rule another priority.
pub fn renumber(sheet: &str, to: impl Fn(&Place) -> i64) -> String {
    let mut edits = Edits::default();
    let elems = xml::elements(sheet);
    for place in places(sheet) {
        let new = to(&place);
        let Some(rule) = elems.iter().find(|e| e.start == place.start).filter(|_| new != place.priority) else { continue };
        edits.push(rule.start, rule.open_end, xml::set_attr(&sheet[rule.start..rule.open_end], "priority", &new.to_string()));
    }
    edits.apply(sheet)
}

/// Writes a rule in a sheet. `half` is the one of Excel 2010 that completes it.
pub fn insert(sheet: &str, cells: &[CellRange], modern: bool, rule: &str, half: Option<&str>) -> String {
    let sqref = write_cells(cells);
    let new = |rule: &str| format!("<x14:conditionalFormatting xmlns:xm=\"{XM}\">{rule}<xm:sqref>{sqref}</xm:sqref></x14:conditionalFormatting>");
    if modern {
        return extend(sheet, false, &new(rule));
    }
    let prefix = prefix_of(sheet);
    let one = format!("<{prefix}conditionalFormatting sqref=\"{sqref}\">{rule}</{prefix}conditionalFormatting>");
    let at = xml::elements_upto(sheet, 1).iter().find(|e| e.depth == 1 && e.local() == "conditionalFormatting").map(|e| e.start);
    let out = match at {
        Some(at) => format!("{}{one}{}", &sheet[..at], &sheet[at..]),
        None => set_child(sheet, "conditionalFormatting", &one),
    };
    half.map_or(out.clone(), |half| extend(&out, false, &new(half)))
}

/// What a rule says to find its other half.
pub fn half_link(id: &str) -> String {
    format!("<extLst><ext xmlns:x14=\"{X14}\" uri=\"{HALF}\"><x14:id>{id}</x14:id></ext></extLst>")
}

/// Another number for each format that the rules name.
fn with_numbers(sheet: &str, to: &mut dyn FnMut(u32) -> u32) -> String {
    let mut edits = Edits::default();
    for e in xml::elements(sheet).iter().filter(|e| e.local() == "cfRule") {
        let Some(old) = e.attr("dxfId").and_then(|v| v.parse().ok()) else { continue };
        let new = to(old);
        if new != old {
            edits.push(e.start, e.open_end, xml::set_attr(&sheet[e.start..e.open_end], "dxfId", &new.to_string()));
        }
    }
    edits.apply(sheet)
}

/// The conditional formats of a sheet: the ones of its own and those of its extensions, which say by
/// themselves what their prefixes mean.
fn parts(sheet: &str) -> (String, String) {
    let elems = xml::elements(sheet);
    let prefix = prefix_of(sheet);
    let own = elems.iter().filter(|e| e.depth == 1 && e.local() == "conditionalFormatting").map(|e| renamed(e.text(sheet), prefix.trim_end_matches(':'), ""));
    let new = elems.iter().filter(|e| e.depth == 4 && e.local() == "conditionalFormatting").map(|e| {
        let tag = &sheet[e.start..e.open_end];
        let tag = if tag.contains("xmlns:xm=") { tag.to_string() } else { xml::set_attr(tag, "xmlns:xm", XM) };
        renamed(&format!("{tag}{}", &sheet[e.open_end..e.end]), e.prefix().unwrap_or_default(), "x14:")
    });
    (own.collect(), new.collect())
}

/// A sheet without conditional formats.
fn plain(sheet: &str) -> String {
    let mut edits = Edits::default();
    // Only what goes after the cells is read.
    for e in xml::elements_upto(sheet, 1).iter().filter(|e| e.depth == 1) {
        if e.local() == "conditionalFormatting" {
            edits.push(e.start, e.end, "");
        } else if e.local() == "extLst" {
            let part = e.text(sheet);
            let starts: Vec<usize> = xml::elements(part).iter().filter(|e| e.local() == "conditionalFormatting").map(|e| e.start).collect();
            if !starts.is_empty() {
                edits.push(e.start, e.end, without(part, &starts));
            }
        }
    }
    edits.apply(sheet)
}

/// A sheet with nothing but the conditional formats of another one.
pub fn only_formats(sheet: &str) -> String {
    let (own, new) = parts(sheet);
    let out = format!("<worksheet xmlns=\"{MAIN}\"><sheetData/>{own}</worksheet>");
    if new.is_empty() { out } else { extend(&out, false, &new) }
}

impl Edited {
    /// The rules and their formats as they are now, after what happened since.
    fn now(&self, sheet: &SheetPlan, plan: &[SheetPlan]) -> (String, Vec<String>) {
        // The same that is done with the rules that cells bring.
        let since = Brought { time: self.time, names: self.names.clone(), ..Brought::default() };
        let fates = since.fates(plan);
        let log: Vec<Shift> = sheet.log.iter().filter(|s| s.time > self.time).copied().collect();
        let mut formats = self.formats.clone();
        let later = SheetPlan {
            log: log.clone(),
            brought: sheet.brought.iter().filter(|b| b.time > self.time).cloned().collect(),
            ..sheet.clone()
        };
        let new = copied::landed(&self.sheet, &later, plan, &fates, &mut formats, false);
        let rewriter = Rewriter { own: &log, fates: &fates, tables: &[] };
        let text = structure::sheet(&self.sheet, &rewriter).unwrap_or_else(|| self.sheet.clone());
        let text = if new.is_empty() { text } else { copied::receive(&text, new) };
        (text, formats)
    }
}

/// Puts in the sheet at `path` the conditional formats that were edited, instead of all it has.
pub fn settle(pkg: &mut Package, path: &str, sheet: &SheetPlan, plan: &[SheetPlan]) {
    let (Some(edited), Some(text)) = (&sheet.formats, pkg.text(path)) else { return };
    let (rules, formats) = edited.now(sheet, plan);
    let styles = pkg.text(STYLES).unwrap_or_default();
    let mut there = formats_of(&styles);
    let before = there.len();
    let rules = with_numbers(&rules, &mut |number| match formats.get(number as usize) {
        Some(format) if there.get(number as usize) == Some(format) => number,
        Some(format) => number_of(&mut there, format),
        None => number,
    });
    if there.len() > before && !styles.is_empty() {
        pkg.set_text(STYLES, with_formats(&styles, &there[before..], there.len()));
    }
    let (own, new) = parts(&rules);
    let mut out = plain(&text);
    if !own.is_empty() {
        out = set_child(&out, "conditionalFormatting", &renamed(&own, "", &prefix_of(&out)));
    }
    if !new.is_empty() {
        out = extend(&out, false, &new);
    }
    pkg.set_text(path, out);
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULES: &str = r#"<worksheet xmlns="m"><sheetData/><conditionalFormatting sqref="A1:A5"><cfRule type="expression" dxfId="0" priority="2"><formula>A1</formula></cfRule><cfRule type="dataBar" priority="1"><dataBar/><extLst><ext uri="u"><x14:id>{A}</x14:id></ext></extLst></cfRule></conditionalFormatting><pageMargins/><extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{A}"><x14:dataBar/></x14:cfRule><xm:sqref>A1:A5</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>"#;

    #[test]
    fn a_rule_goes_with_its_other_half() {
        let all = places(RULES);
        assert_eq!(all.iter().map(|p| p.priority).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(all[0].half.as_deref(), Some("{A}"));
        let left = remove(RULES, &all[0]);
        assert_eq!(left, r#"<worksheet xmlns="m"><sheetData/><conditionalFormatting sqref="A1:A5"><cfRule type="expression" dxfId="0" priority="2"><formula>A1</formula></cfRule></conditionalFormatting><pageMargins/></worksheet>"#);
        assert_eq!(remove(&left, &places(&left)[0]), r#"<worksheet xmlns="m"><sheetData/><pageMargins/></worksheet>"#);
        assert_eq!(plain(RULES), r#"<worksheet xmlns="m"><sheetData/><pageMargins/></worksheet>"#);
    }

    #[test]
    fn rules_change_places() {
        let turned = renumber(RULES, |p| 3 - p.priority);
        assert_eq!(places(&turned).iter().map(|p| p.half.is_some()).collect::<Vec<_>>(), [false, true]);
        let cells = [CellRange { r0: 0, c0: 1, r1: 3, c1: 1 }];
        let more = insert(RULES, &cells, false, "<cfRule type=\"dataBar\" priority=\"3\"/>", Some("<x14:cfRule type=\"dataBar\" id=\"{B}\"/>"));
        assert_eq!(places(&more).len(), 3);
        assert!(more.contains("<xm:sqref>B1:B4</xm:sqref>") && more.contains("<conditionalFormatting sqref=\"B1:B4\">"), "{more}");
    }
}
