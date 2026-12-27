//! The list of conditional formats of a sheet, and what is done with it: adding, changing, deleting
//! and putting them in another order.
//!
//! An edit changes the text that saving would write (`patch::formats`), so that the rules that are
//! not touched stay as they were. A preview is the same edit, kept apart from the document.

use std::hash::{BuildHasher, Hasher, RandomState};
use std::sync::Arc;

use ironcalc_base::expressions::parser::stringify::to_excel_string;
use ironcalc_base::expressions::parser::Node;
use ironcalc_base::expressions::token::Error;
use ironcalc_base::expressions::types::CellReferenceRC;
use ironcalc_base::types::{Cell, Color};
use ironcalc_base::FormulaValue;

use super::conditional::first_cell;
use super::display::{parse_canonical, Parsed};
use super::fill::is_date_format;
use super::format_xml::{self, literal, quoted, with_prefixes, Written};
use super::functions::FUNCTION_NAMES;
use super::history::Batch;
use super::locale_in::{parse_local, LocalValue};
use super::marks::{self, MarkRules};
use super::outside::Writing;
use super::save::DAYS_1904;
use super::styles::resolve_color;
use super::validate::Value;
use super::{display, norm, rule_limits, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::patch::formats::{self, Edited, Place};
use crate::xlsx_package::patch::refs::translate;
use crate::xlsx_package::xml;

/// A rule of the list with where it is.
struct Listed {
    place: Place,
    item: FormatRuleItem,
    /// The number of its format.
    format: Option<u32>,
}

fn invalid(message: &str) -> EngineError {
    EngineError::new(EngineErrorCode::InvalidOp, message)
}

fn bad_formula(message: &str) -> EngineError {
    EngineError::new(EngineErrorCode::InvalidFormula, message)
}

const NOT_THERE: &str = "Ese formato condicional ya no existe.";

/// A value of the panel: a canonical input, as in `CellInput`, or a day (`2026-06-15`, with ` 08:30:00`
/// or without it) or a time (`08:30:00`), which are the same in every region. With whether it is a day.
fn read_value(text: &str) -> (Parsed<'_>, bool) {
    let digits = |at: std::ops::Range<usize>| text.as_bytes().get(at).is_some_and(|part| part.iter().all(u8::is_ascii_digit));
    let day = matches!(text.len(), 10 | 19) && digits(0..4) && digits(5..7) && digits(8..10) && text.as_bytes()[4] == b'-';
    if day || (text.len() == 8 && digits(0..2) && text.as_bytes()[2] == b':') {
        if let LocalValue::Number(n) = parse_local(text, Writing::SPAIN).value {
            return (Parsed::Number(n), day);
        }
    }
    (parse_canonical(text), false)
}

/// A date of a cell, when it says the whole of it.
fn written_day(serial: f64) -> Option<String> {
    let seconds = (serial.fract() * 86_400.0).round() as u32;
    let time = format!("{:02}:{:02}:{:02}", seconds / 3600, seconds / 60 % 60, seconds % 60);
    let text = if serial < 1.0 {
        time
    } else {
        let (y, m, d) = super::save::day_of(serial)?;
        format!("{y:04}-{m:02}-{d:02}{}", if seconds == 0 { String::new() } else { format!(" {time}") })
    };
    // The file has 15 digits, which is less than what a time needs.
    (serial >= 0.0 && matches!(read_value(&text).0, Parsed::Number(n) if (n - serial).abs() < 1e-9)).then_some(text)
}

/// An identifier for the two halves of a rule.
fn new_id() -> String {
    let (a, b) = (RandomState::new().build_hasher().finish(), RandomState::new().build_hasher().finish());
    format!("{{{:08X}-{:04X}-4{:03X}-{:04X}-{:012X}}}", a >> 32, (a >> 16) & 0xffff, a & 0xfff, 0x8000 | ((b >> 48) & 0x3fff), b & 0xffff_ffff_ffff)
}

/// Every value of a rule that is a formula or can be one.
fn values_of(kind: &mut FormatKind) -> Vec<&mut String> {
    match kind {
        FormatKind::Cell { values, .. } => values.iter_mut().collect(),
        FormatKind::Text { value, .. } => vec![value],
        FormatKind::Formula { formula } => vec![formula],
        _ => Vec::new(),
    }
}

fn limits_of(kind: &mut FormatKind) -> Vec<&mut FormatLimit> {
    match kind {
        FormatKind::Scale { stops } => stops.iter_mut().map(|s| &mut s.limit).collect(),
        FormatKind::Bar { min, max, .. } => vec![min, max],
        FormatKind::Icons { limits, .. } => limits.iter_mut().collect(),
        _ => Vec::new(),
    }
}

impl WorkbookBackend {
    fn hex(&self, color: &Color) -> Option<String> {
        resolve_color(color, &self.model().workbook.theme)
    }

    /// A value of the file as it would be typed in the first cell of its rule.
    fn as_typed(&self, sheet: SheetId, first: CellAddress, raw: &str) -> String {
        match literal(raw) {
            Some(Value::Number(n)) => {
                let xf = self.sheet_index(sheet).ok().and_then(|index| self.model().get_cell_style_index(index, super::ic_row(first.row), super::ic_col(first.col)).ok()).unwrap_or(0);
                let format = self.xf_info(xf).num_fmt;
                // A time is the same from any year.
                let day = n + if n.abs() < 1.0 { 0.0 } else { self.days_moved(xf) };
                (is_date_format(&format) || n < 1.0 && format.contains("h:")).then(|| written_day(day)).flatten().unwrap_or_else(|| display::number_input(n).to_uppercase())
            }
            Some(Value::Text(t)) if read_value(&t).0 == (Parsed::Text { text: &t, forced: false }) => t,
            Some(Value::Text(t)) => format!("'{t}"),
            Some(Value::Bool(b)) => if b { "TRUE" } else { "FALSE" }.to_string(),
            _ => format!("={}", raw.replace("_xlfn._xlws.", "").replace("_xlfn.", "")),
        }
    }

    /// The conditional formats of a sheet, the first one first.
    fn listed(&self, sheet: SheetId) -> EngineResult<Vec<Listed>> {
        let Some((sheets, index)) = self.sheet_rules(sheet)? else { return Ok(Vec::new()) };
        let Some(rules) = sheets.get(index) else { return Ok(Vec::new()) };
        let elems = xml::elements(&rules.text);
        let mut out = Vec::new();
        for (place, format) in formats::places(&rules.text).into_iter().zip(&rules.formats) {
            let first = first_cell(&format.ranges);
            let mut kind = format.kind.clone();
            let mut editable = !place.modern;
            match &mut kind {
                FormatKind::Text { value, .. } => {
                    *value = match literal(value) {
                        Some(Value::Text(t)) if !t.starts_with('=') => t,
                        _ => format!("={}", value.replace("_xlfn.", "")),
                    }
                }
                FormatKind::Formula { formula } => *formula = format!("={}", formula.replace("_xlfn._xlws.", "").replace("_xlfn.", "")),
                FormatKind::Cell { values, .. } => values.iter_mut().for_each(|v| *v = self.as_typed(sheet, first, v)),
                FormatKind::Scale { stops } => {
                    *stops = format.limits.iter().zip(&format.colors).map(|(limit, color)| FormatStop { limit: self.limit_as_typed(sheet, first, limit.as_format()), color: self.hex(color).unwrap_or_else(|| "#ffffff".to_string()) }).collect();
                    editable &= stops.len() == format.limits.len();
                }
                FormatKind::Average { equal, deviations, .. } => editable &= !*equal && *deviations == 0,
                FormatKind::Other { name } if matches!(name.as_str(), "dataBar" | "iconSet") => {
                    let drawn = self.drawing_of(sheet, &rules.text, &place);
                    // It can be changed when all that it says is in the panel.
                    let (shown, whole) = drawn.unwrap_or_else(|| (kind.clone(), false));
                    editable &= whole;
                    kind = shown;
                }
                _ => {}
            }
            if let FormatKind::Other { .. } = kind {
                editable = false;
            }
            let format_number = elems.iter().find(|e| e.start == place.start).and_then(|e| e.attr("dxfId")?.parse().ok());
            let look = format_xml::look_of(&format.dress, |c| self.hex(c));
            out.push(Listed { item: FormatRuleItem { rule: FormatRule { ranges: format.ranges.clone(), kind, stop: format.stop, look }, editable }, place, format: format_number });
        }
        Ok(out)
    }

    fn limit_as_typed(&self, sheet: SheetId, first: CellAddress, mut limit: FormatLimit) -> FormatLimit {
        if matches!(limit.kind.as_str(), "min" | "max" | "autoMin" | "autoMax") {
            limit.value.clear();
        } else {
            limit.value = match literal(&limit.value) {
                Some(Value::Number(_)) if limit.kind == "num" => self.as_typed(sheet, first, &limit.value),
                Some(Value::Number(n)) => display::number_input(n).to_uppercase(),
                _ => format!("={}", limit.value.trim_start_matches('=')),
            };
        }
        limit
    }

    /// The bar or the icons of a rule, and whether writing them again gives the same.
    fn drawing_of(&self, id: SheetId, sheet: &str, place: &Place) -> Option<(FormatKind, bool)> {
        let alone = |rule: &str, half: Option<&str>| {
            let text = formats::insert("<worksheet><sheetData/></worksheet>", &place.cells, place.modern, rule, half);
            MarkRules::read(&text, &xml::elements(&text)).only()
        };
        let (rule, half) = formats::text_of(sheet, place);
        let mark = alone(&rule, half.as_deref())?;
        let color = |c: &Color| self.hex(c);
        let raw = marks::kind_of(&mark, &color)?;
        let again = format_xml::write(&raw, first_cell(&place.cells), place.priority, false, None, "{A}").and_then(|w| alone(&w.rule, w.half.as_deref()));
        let same = again.is_some_and(|again| again.with_colors(&color) == mark.with_colors(&color));
        let mut kind = raw;
        limits_of(&mut kind).into_iter().for_each(|l| *l = self.limit_as_typed(id, first_cell(&place.cells), std::mem::take(l)));
        Some((kind, same))
    }

    pub(super) fn format_rules_impl(&self, sheet: SheetId) -> EngineResult<Vec<FormatRuleItem>> {
        Ok(self.listed(sheet)?.into_iter().map(|l| l.item).collect())
    }

    /// The name of a function in a file.
    fn name_in_file(&self, name: &str) -> String {
        let upper = name.to_ascii_uppercase();
        if !FUNCTION_NAMES.contains(&upper.as_str()) {
            return name.to_string();
        }
        let mut scratch = self.scratch.borrow_mut();
        let mut full = || -> Option<String> {
            scratch.set_user_input(0, 1, 1, format!("={upper}(1)")).ok()?;
            let f = match scratch.workbook.worksheets[0].cell(1, 1).as_deref()? {
                Cell::CellFormula { f, .. } | Cell::ArrayFormula { f, .. } => *f,
                _ => return None,
            };
            let node = scratch.parsed_formulas.first()?.get(f as usize)?.0.clone();
            if matches!(&*node, Node::ParseErrorKind(_)) {
                return None;
            }
            let place = CellReferenceRC { sheet: scratch.workbook.worksheets[0].name.clone(), row: 1, column: 1 };
            to_excel_string(&node, &place).split('(').next().map(|n| n.trim_start_matches('=').to_string())
        };
        let full = full().unwrap_or(upper);
        let _ = scratch.set_user_input(0, 1, 1, String::new());
        full
    }

    /// A formula that was typed, as the file has it.
    fn formula_in_file(&mut self, sheet: SheetId, first: CellAddress, formula: &str) -> EngineResult<String> {
        const WRONG: &str = "Hay un problema con esta fórmula.";
        let body = formula.trim().trim_start_matches('=').trim();
        if body.is_empty() {
            return Err(bad_formula("Falta la fórmula."));
        }
        crate::xlsx_package::limits::check_typed(formula)?;
        // In a rule Excel does not take a tab for a space.
        let body = &body.split('"').enumerate().map(|(i, part)| if i % 2 == 0 { part.replace('\t', " ") } else { part.to_string() }).collect::<Vec<_>>().join("\"");
        if let Some(problem) = rule_limits::problem(body) {
            return Err(bad_formula(problem));
        }
        // The name of a table alone is also a reference to it.
        let tables: Vec<String> = self.meta.tables.iter().map(|table| table.name.clone()).collect();
        if rule_limits::says_one_of(body, &tables) {
            return Err(bad_formula(rule_limits::FOREIGN));
        }
        let at = self.place(sheet, first.row, first.col)?;
        match self.um.evaluate_formula_at(body, at, at) {
            Err(_) => Err(bad_formula(WRONG)),
            Ok(FormulaValue::Error(Error::NAME)) => Err(bad_formula(rule_limits::NO_NAME)),
            Ok(_) => Ok(with_prefixes(body, &mut |name| self.name_in_file(name))),
        }
    }

    /// What was typed, as the file has it. With `text`, only a formula is something else than a text.
    fn value_in_file(&mut self, sheet: SheetId, first: CellAddress, typed: &str, text: bool) -> EngineResult<String> {
        if typed.trim_start().starts_with('=') {
            return self.formula_in_file(sheet, first, typed);
        }
        // A formula would have it as one text, and Excel does not open a longer one.
        if let Some(problem) = rule_limits::bad_characters(typed) {
            return Err(invalid(problem));
        }
        if typed.encode_utf16().count() > rule_limits::MAX_TEXT {
            return Err(invalid(rule_limits::LONG_TEXT));
        }
        if text {
            return if typed.is_empty() { Err(invalid("Falta el texto.")) } else { Ok(quoted(typed)) };
        }
        let (value, day) = read_value(typed.trim());
        let is_day = self.meta.dates_1904 && day;
        Ok(match value {
            Parsed::Number(n) if is_day && n < DAYS_1904 => return Err(invalid("En este libro las fechas empiezan en 1904.")),
            Parsed::Number(n) if is_day => display::number_input(n - DAYS_1904),
            Parsed::Empty => return Err(invalid("Falta el valor.")),
            // Excel does not open a number smaller than these, and takes it for a zero when it is typed.
            Parsed::Number(n) => display::number_input(if n.is_normal() { n } else { 0.0 }).to_uppercase(),
            Parsed::Bool(b) => if b { "TRUE" } else { "FALSE" }.to_string(),
            Parsed::Error(e) => e.to_ascii_uppercase(),
            Parsed::Formula(t) | Parsed::Text { text: t, .. } => quoted(t),
        })
    }

    fn limit_in_file(&mut self, sheet: SheetId, first: CellAddress, limit: &FormatLimit) -> EngineResult<FormatLimit> {
        if matches!(limit.kind.as_str(), "min" | "max" | "autoMin" | "autoMax") {
            return Ok(FormatLimit { value: String::new(), ..limit.clone() });
        }
        if limit.value.trim().is_empty() {
            return Err(invalid("Falta el valor."));
        }
        let value = self.value_in_file(sheet, first, &limit.value, false)?;
        if limit.value.trim_start().starts_with('=') {
            // Excel does not open a file with them.
            if translate(&value, 1, 1) != value {
                return Err(bad_formula("Aquí las celdas tienen que ser fijas, como $A$1."));
            }
        } else if limit.kind != "formula" {
            let Some(Value::Number(n)) = literal(&value) else { return Err(invalid("Tiene que ser un número.")) };
            if matches!(limit.kind.as_str(), "percent" | "percentile") && !(0.0..=100.0).contains(&n) {
                return Err(invalid("Tiene que estar entre 0 y 100."));
            }
        }
        Ok(FormatLimit { value, ..limit.clone() })
    }

    /// A rule of the panel with its values as in the file.
    fn kind_in_file(&mut self, sheet: SheetId, first: CellAddress, kind: &FormatKind) -> EngineResult<FormatKind> {
        let mut out = kind.clone();
        let is_formula = matches!(kind, FormatKind::Formula { .. });
        let is_text = matches!(kind, FormatKind::Text { .. });
        for value in values_of(&mut out) {
            *value = if is_formula { self.formula_in_file(sheet, first, value)? } else { self.value_in_file(sheet, first, value, is_text)? };
        }
        for limit in limits_of(&mut out) {
            *limit = self.limit_in_file(sheet, first, limit)?;
        }
        Ok(out)
    }

    /// The text of a rule, and its format in the list.
    fn written_rule(&mut self, sheet: SheetId, rule: &FormatRule, priority: i64, old: Option<&Listed>, source: &str, dxfs: &mut Vec<String>) -> EngineResult<Written> {
        let first = first_cell(&rule.ranges);
        let draws = matches!(rule.kind, FormatKind::Scale { .. } | FormatKind::Bar { .. } | FormatKind::Icons { .. });
        let old_dxf = old.and_then(|o| Some((dxfs.get(o.format? as usize)?.clone(), &o.item.rule.look)));
        let format = if draws {
            None
        } else if let Some(o) = old.filter(|o| o.format.is_some() && o.item.rule.look == rule.look) {
            o.format
        } else {
            format_xml::write_look(&rule.look, old_dxf.as_ref().map(|(text, look)| (text.as_str(), *look))).map(|dxf| crate::xlsx_package::patch::copied::number_of(dxfs, &dxf))
        };
        if let Some(o) = old.filter(|o| o.item.rule.kind == rule.kind && first_cell(&o.item.rule.ranges) == first) {
            // The same rule: only what is around it changes.
            let (text, half) = formats::text_of(source, &o.place);
            let elems = xml::elements_upto(&text, 0);
            let Some(root) = xml::root(&elems) else { return Err(invalid(NOT_THERE)) };
            let mut tag = xml::set_attr(&text[..root.open_end], "priority", &priority.to_string());
            tag = xml::remove_attr(&tag, "dxfId");
            tag = xml::remove_attr(&tag, "stopIfTrue");
            if let Some(format) = format {
                tag = xml::set_attr(&tag, "dxfId", &format.to_string());
            }
            if rule.stop && !draws {
                tag = xml::set_attr(&tag, "stopIfTrue", "1");
            }
            return Ok(Written { rule: format!("{tag}{}", &text[root.open_end..]), half });
        }
        let mut kind = rule.kind.clone();
        if let Some(o) = old {
            // The formulas that nobody changed go with the first cell.
            let from = first_cell(&o.item.rule.ranges);
            let mut before = o.item.rule.kind.clone();
            for (value, before) in values_of(&mut kind).into_iter().zip(values_of(&mut before)) {
                if value == before && value.starts_with('=') {
                    *value = translate(value, i64::from(first.row) - i64::from(from.row), i64::from(first.col) - i64::from(from.col));
                }
            }
        }
        let kind = self.kind_in_file(sheet, first, &kind)?;
        let written = format_xml::write(&kind, first, priority, rule.stop, format, &new_id()).ok_or_else(|| invalid("Ese formato condicional no se puede crear."))?;
        // What is typed goes inside another formula in some kinds, sometimes twice.
        if let FormatKind::Text { .. } = kind {
            let elems = xml::elements(&written.rule);
            for formula in elems.iter().filter(|e| e.local() == "formula") {
                let whole = xml::unescape(formula.inner(&written.rule));
                crate::xlsx_package::limits::check_typed(&whole)?;
                if let Some(problem) = rule_limits::problem(&whole) {
                    return Err(bad_formula(problem));
                }
            }
        }
        Ok(written)
    }

    /// The conditional formats of a sheet after an edit.
    fn edited(&mut self, sheet: SheetId, op: &EngineOp) -> EngineResult<Edited> {
        let (sheets, index) = self.sheet_rules(sheet)?.unwrap_or_default();
        let source = sheets.get(index).map(|s| s.text.clone()).filter(|t| !t.is_empty()).unwrap_or_else(|| formats::only_formats("<worksheet><sheetData/></worksheet>"));
        let mut dxfs = self.format_texts();
        let listed = self.listed(sheet)?;
        let at = |index: u32| listed.get(index as usize).ok_or_else(|| invalid(NOT_THERE));
        let checked = |rule: &FormatRule| -> EngineResult<FormatRule> {
            if rule.ranges.is_empty() {
                return Err(invalid("Faltan las celdas."));
            }
            Ok(FormatRule { ranges: rule.ranges.iter().map(|r| norm(*r)).collect(), ..rule.clone() })
        };
        let text = match op {
            EngineOp::AddFormatRule { rule, .. } => {
                let rule = checked(rule)?;
                let new = self.written_rule(sheet, &rule, 1, None, &source, &mut dxfs)?;
                let first = listed.first().map_or(1, |l| l.place.priority);
                // As in Excel, the last one that is made goes first.
                let moved = if first <= 1 { formats::renumber(&source, |p| p.priority.saturating_add(1)) } else { source };
                formats::insert(&moved, &rule.ranges, false, &new.rule, new.half.as_deref())
            }
            EngineOp::ChangeFormatRule { index, rule, .. } => {
                let old = at(*index)?;
                if !old.item.editable {
                    return Err(invalid("Ese formato condicional no se puede cambiar, solo mover o eliminar."));
                }
                let rule = checked(rule)?;
                let new = self.written_rule(sheet, &rule, old.place.priority, Some(old), &source, &mut dxfs)?;
                formats::insert(&formats::remove(&source, &old.place), &rule.ranges, false, &new.rule, new.half.as_deref())
            }
            EngineOp::DeleteFormatRules { indices, .. } => {
                let mut indices = indices.clone();
                indices.sort_unstable();
                indices.dedup();
                let mut text = source;
                for index in indices.into_iter().rev() {
                    at(index)?;
                    let places = formats::places(&text);
                    text = places.get(index as usize).map_or(text.clone(), |place| formats::remove(&text, place));
                }
                text
            }
            EngineOp::MoveFormatRule { index, to, .. } => {
                at(*index)?;
                at(*to)?;
                let mut order: Vec<usize> = listed.iter().map(|l| l.place.start).collect();
                let moved = order.remove(*index as usize);
                order.insert(*to as usize, moved);
                let mut numbers: Vec<i64> = listed.iter().map(|l| l.place.priority).collect();
                if numbers.windows(2).any(|pair| pair[0] >= pair[1]) || numbers.last() == Some(&i64::MAX) {
                    numbers = (1..=numbers.len() as i64).collect();
                }
                formats::renumber(&source, |p| order.iter().position(|start| *start == p.start).and_then(|at| numbers.get(at)).copied().unwrap_or(p.priority))
            }
            _ => source,
        };
        Ok(Edited { time: self.meta.clock + 1, sheet: text, formats: dxfs, names: self.sheet_ids() })
    }

    pub(super) fn op_format_rules(&mut self, b: &mut Batch, sheet: SheetId, op: &EngineOp) -> EngineResult<()> {
        let edited = self.edited(sheet, op)?;
        self.meta.clock = edited.time;
        self.extra_mut(sheet).formats = Some(Arc::new(edited));
        b.scope.data.insert(sheet);
        Ok(())
    }

    /// Shows a sheet as an edit would leave it, or as it is. Returns the sheets that look different.
    pub(super) fn preview_formats_impl(&mut self, sheet: SheetId, op: Option<&EngineOp>) -> EngineResult<Vec<SheetId>> {
        let new = op.map(|op| self.edited(sheet, op)).transpose();
        // What is wrong shows nothing, not what there was before.
        let old = std::mem::replace(&mut self.preview, new.as_ref().ok().cloned().flatten().map(|e| (sheet, Arc::new(e))));
        let mut changed: Vec<SheetId> = old.iter().chain(&self.preview).map(|(sheet, _)| *sheet).collect();
        changed.dedup();
        if !changed.is_empty() {
            self.forget_drawn();
        }
        new.map(|_| changed)
    }
}
