//! Data bars and icons of the conditional formats. What Excel does with every kind of limit was
//! measured in `35-bars-icons.xlsx`, and `tests/marks.rs` compares it with this.

use std::collections::HashMap;
use std::sync::Arc;

use ironcalc_base::types::{Color, Theme};

use super::display::{self, raw_value, RawValue};
use super::styles::resolve_color;
use super::validate::Value;
use super::{ic_col, ic_row, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::{a1, xml};

/// A limit of a rule, as the file says it.
#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct Limit {
    kind: String,
    value: String,
    /// Whether the same value reaches it.
    reached: bool,
}

impl Limit {
    /// As the panel has it, with its value as it is in the file.
    pub fn as_format(&self) -> FormatLimit {
        FormatLimit { kind: self.kind.clone(), value: self.value.clone(), above: !self.reached }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
enum AxisPlace {
    #[default]
    Auto,
    Middle,
    None,
}

/// What Excel 2010 added to data bars. Without it, they are as in Excel 2007.
#[derive(Debug, Clone, Default, PartialEq)]
struct Modern {
    axis: AxisPlace,
    leftwards: bool,
    axis_color: Option<Color>,
    negative: Option<Color>,
    border: Option<Color>,
    negative_border: Option<Color>,
}

#[derive(Debug, Clone, PartialEq)]
struct BarRule {
    limits: [Limit; 2],
    color: Option<Color>,
    gradient: bool,
    /// Length of the bars of the lowest and the highest values, from 0 to 1.
    lengths: (f64, f64),
    modern: Option<Modern>,
}

#[derive(Debug, Clone, PartialEq)]
struct IconRule {
    limits: Vec<Limit>,
    /// The icon of each step, from the lowest one. `None` where there is none.
    icons: Vec<Option<(String, u32)>>,
}

#[derive(Debug, Clone, PartialEq)]
enum Drawing {
    Bar(Box<BarRule>),
    Icons(IconRule),
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct MarkRule {
    ranges: Vec<CellRange>,
    /// The lowest number goes first.
    priority: i64,
    hide_value: bool,
    drawing: Drawing,
}

/// The rules of a sheet that draw something.
#[derive(Debug, Default)]
pub(super) struct MarkRules {
    rules: Vec<MarkRule>,
}

/// How many icons a set has.
fn count_of(set: &str) -> u32 {
    set.chars().next().and_then(|c| c.to_digit(10)).unwrap_or(3)
}

/// The colors that are said by a number. Excel has had them since the first versions.
const INDEXED: [&str; 56] = [
    "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080", "9999FF", "993366", "FFFFCC",
    "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF", "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC",
    "CC99FF", "FFCC99", "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696", "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];

pub(super) fn color_of(e: &xml::Elem<'_>) -> Option<Color> {
    if let Some(index) = e.attr("indexed").and_then(|v| v.parse::<usize>().ok()) {
        // The first eight are there twice, and the last ones are those of the windows.
        let place = if index < 8 { index } else { index - 8 };
        return INDEXED.get(place).map(|hex| Color::Rgb(format!("#{hex}")));
    }
    if let Some(rgb) = e.attr("rgb") {
        let hex = rgb.get(rgb.len().checked_sub(6)?..)?;
        return Some(Color::Rgb(format!("#{hex}")));
    }
    let tint = e.attr("tint").and_then(|t| t.parse().ok()).unwrap_or(0.0);
    Some(Color::Theme(e.attr("theme")?.parse().ok()?, tint))
}

impl MarkRules {
    pub fn read(text: &str, elems: &[xml::Elem<'_>]) -> MarkRules {
        let mut out = MarkRules::default();
        // The second half of the bars of Excel 2010, which goes apart, by its identifier.
        let mut modern: HashMap<String, &xml::Elem<'_>> = HashMap::new();
        let of_type = |e: &xml::Elem<'_>, kind: &str| e.attr("type").as_deref() == Some(kind);
        let is_new = |e: &xml::Elem<'_>| e.prefix() == Some("x14");
        for rule in elems.iter().filter(|e| e.local() == "cfRule" && is_new(e) && of_type(e, "dataBar")) {
            if let Some(id) = rule.attr("id") {
                modern.insert(id.into_owned(), rule);
            }
        }
        for cells in elems.iter().filter(|e| e.local() == "conditionalFormatting") {
            let sqref = cells.attr("sqref").map(|v| v.into_owned()).or_else(|| xml::child_text(text, elems, cells, "sqref").map(str::to_string));
            let ranges = sqref.map(|s| a1::parse_sqref(&s)).unwrap_or_default();
            if ranges.is_empty() {
                continue;
            }
            for rule in xml::children(elems, cells).filter(|e| e.local() == "cfRule") {
                let priority = rule.attr("priority").and_then(|p| p.parse::<i64>().ok());
                let drawing = if of_type(rule, "iconSet") {
                    icons(text, elems, rule).map(|(icons, hide)| (Drawing::Icons(icons), hide))
                } else if of_type(rule, "dataBar") {
                    // The half that goes apart has no priority of its own.
                    let id = xml::child_text(text, elems, rule, "id").map(str::to_string);
                    let new = if is_new(rule) { priority.map(|_| rule) } else { id.and_then(|id| modern.get(&id).copied()) };
                    let old = (!is_new(rule)).then_some(rule);
                    bar(text, elems, old, new).map(|(bar, hide)| (Drawing::Bar(Box::new(bar)), hide))
                } else {
                    None
                };
                if let Some((drawing, hide_value)) = drawing {
                    out.rules.push(MarkRule { ranges: ranges.clone(), priority: priority.unwrap_or(i64::MAX), hide_value, drawing });
                }
            }
        }
        out.rules.sort_by_key(|r| r.priority);
        out
    }

    /// The rule, when there is only one.
    pub fn only(mut self) -> Option<MarkRule> {
        self.rules.pop().filter(|_| self.rules.is_empty())
    }
}

impl MarkRule {
    /// With its colors as those of the workbook are, to compare it.
    pub fn with_colors(&self, hex: &dyn Fn(&Color) -> Option<String>) -> MarkRule {
        let mut out = self.clone();
        if let Drawing::Bar(bar) = &mut out.drawing {
            let mut colors = vec![&mut bar.color];
            if let Some(m) = &mut bar.modern {
                colors.extend([&mut m.axis_color, &mut m.negative, &mut m.border, &mut m.negative_border]);
            }
            colors.into_iter().for_each(|c| *c = c.as_ref().and_then(hex).map(Color::Rgb));
        }
        out
    }
}

/// What a rule draws, for the panel, with its values as they are in the file.
pub(super) fn kind_of(rule: &MarkRule, hex: &dyn Fn(&Color) -> Option<String>) -> Option<FormatKind> {
    Some(match &rule.drawing {
        Drawing::Bar(bar) => FormatKind::Bar {
            min: FormatLimit { above: false, ..bar.limits[0].as_format() },
            max: FormatLimit { above: false, ..bar.limits[1].as_format() },
            color: bar.color.as_ref().and_then(hex).unwrap_or_else(|| "#638ec6".to_string()),
            gradient: bar.gradient,
            border: bar.modern.as_ref().is_some_and(|m| m.border.is_some()),
            hide_value: rule.hide_value,
        },
        Drawing::Icons(icons) => {
            let (set, first) = icons.icons.first()?.clone()?;
            FormatKind::Icons { set, reverse: first != 0, limits: icons.limits[1..].iter().map(Limit::as_format).collect(), hide_value: rule.hide_value }
        }
    })
}

pub(super) fn limits(text: &str, elems: &[xml::Elem<'_>], of: &xml::Elem<'_>) -> Vec<Limit> {
    let one = |e: &xml::Elem<'_>| Limit {
        kind: e.attr("type").map_or_else(|| "num".to_string(), |v| v.into_owned()),
        value: e.attr("val").map(|v| v.into_owned()).or_else(|| xml::child_text(text, elems, e, "f").map(|f| xml::unescape(f).into_owned())).unwrap_or_default(),
        reached: !e.attr("gte").is_some_and(|v| matches!(&*v, "0" | "false")),
    };
    xml::children(elems, of).filter(|e| e.local() == "cfvo").map(one).collect()
}

fn says(e: &xml::Elem<'_>, name: &str, default: bool) -> bool {
    e.attr(name).map_or(default, |v| matches!(&*v, "1" | "true" | "on"))
}

fn part_of<'a, 'b>(elems: &'b [xml::Elem<'a>], of: &'b xml::Elem<'a>, name: &str) -> Option<&'b xml::Elem<'a>> {
    xml::children(elems, of).find(|e| e.local() == name)
}

/// A data bar and whether it hides the number. From its two halves, or from one of them.
fn bar<'a>(text: &str, elems: &[xml::Elem<'a>], old: Option<&xml::Elem<'a>>, new: Option<&xml::Elem<'a>>) -> Option<(BarRule, bool)> {
    let (old, new) = (old.and_then(|e| part_of(elems, e, "dataBar")), new.and_then(|e| part_of(elems, e, "dataBar")));
    let main = new.or(old)?;
    let color = |of: &Option<&xml::Elem<'_>>, name: &str| of.and_then(|e| xml::children(elems, e).find(|c| c.local() == name)).and_then(color_of);
    let length = |name: &str, default: f64| main.attr(name).and_then(|v| v.parse::<f64>().ok()).unwrap_or(default).clamp(0.0, 100.0) / 100.0;
    let fill = color(&old, "color").or_else(|| color(&new, "fillColor"));
    let modern = new.map(|new_bar| {
        let border = if says(new_bar, "border", false) { color(&new, "borderColor").or_else(|| fill.clone()) } else { None };
        Modern {
            axis: match new_bar.attr("axisPosition").as_deref() {
                Some("middle") => AxisPlace::Middle,
                Some("none") => AxisPlace::None,
                _ => AxisPlace::Auto,
            },
            leftwards: new_bar.attr("direction").as_deref() == Some("rightToLeft"),
            axis_color: color(&new, "axisColor"),
            negative: if says(new_bar, "negativeBarColorSameAsPositive", false) { fill.clone() } else { color(&new, "negativeFillColor") },
            negative_border: if says(new_bar, "negativeBarBorderColorSameAsPositive", true) { border.clone() } else { border.as_ref().and(color(&new, "negativeBorderColor")) },
            border,
        }
    });
    let limits: [Limit; 2] = limits(text, elems, main).try_into().ok()?;
    let hide = !says(main, "showValue", true) || old.is_some_and(|e| !says(e, "showValue", true));
    let gradient = new.is_none_or(|e| says(e, "gradient", true));
    Some((BarRule { limits, color: fill, gradient, lengths: (length("minLength", 10.0), length("maxLength", 90.0)), modern }, hide))
}

fn icons(text: &str, elems: &[xml::Elem<'_>], rule: &xml::Elem<'_>) -> Option<(IconRule, bool)> {
    let set = xml::children(elems, rule).find(|e| e.local() == "iconSet")?;
    let limits = limits(text, elems, set);
    let name = set.attr("iconSet").map_or_else(|| "3TrafficLights1".to_string(), |v| v.into_owned());
    let mut icons: Vec<Option<(String, u32)>> = if says(set, "custom", false) {
        let one = |e: &xml::Elem<'_>| {
            let set = e.attr("iconSet").filter(|s| s != "NoIcons")?.into_owned();
            let index = e.attr("iconId").and_then(|v| v.parse().ok()).unwrap_or(0);
            (index < count_of(&set)).then_some((set, index))
        };
        xml::children(elems, set).filter(|e| e.local() == "cfIcon").map(one).collect()
    } else {
        (0..count_of(&name)).map(|i| Some((name.clone(), i))).collect()
    };
    if says(set, "reverse", false) {
        icons.reverse();
    }
    (limits.len() == icons.len() && !limits.is_empty()).then(|| (IconRule { limits, icons }, !says(set, "showValue", true)))
}

/// A rule with its limits worked out.
struct Ready {
    rule: MarkRule,
    limits: Vec<f64>,
}

/// The marks of a sheet as its values are now.
pub(super) struct SheetMarks {
    rules: Vec<Ready>,
}

/// Where a bar goes.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Place {
    from: f64,
    to: f64,
    axis: Option<f64>,
    negative: bool,
    leftwards: bool,
}

/// What part of the way from `low` to `high` a value has gone.
fn part(v: f64, low: f64, high: f64) -> f64 {
    if low == high { 0.5 } else { (v - low) / (high - low) }
}

/// `limits` are the values of the shortest bar and the longest one.
fn place(value: f64, limits: (f64, f64), (shortest, longest): (f64, f64), modern: Option<&Modern>) -> Place {
    let (low, high) = (limits.0.min(limits.1), limits.0.max(limits.1));
    let v = value.clamp(low, high);
    let grows = longest - shortest;
    let bar = |from: f64, to: f64, axis: Option<f64>, negative: bool| Place { from, to, axis, negative, leftwards: false };
    let Some(modern) = modern else {
        // Limits the wrong way round turn the bars round too.
        return bar(0.0, shortest + grows * part(v, limits.0, limits.1), None, false);
    };
    let place = match modern.axis {
        AxisPlace::None => bar(0.0, shortest + grows * part(v, low, high), None, value < 0.0),
        AxisPlace::Middle => {
            let most = low.abs().max(high.abs());
            let length = if v == 0.0 { 0.0 } else { (shortest + grows * v.abs() / most) / 2.0 };
            if v < 0.0 { bar(0.5 - length, 0.5, Some(0.5), true) } else { bar(0.5, 0.5 + length, Some(0.5), false) }
        }
        AxisPlace::Auto if low == 0.0 && high == 0.0 => bar(0.5, 0.5, Some(0.5), false),
        AxisPlace::Auto if low > 0.0 => bar(0.0, shortest + grows * part(v, low, high), None, false),
        AxisPlace::Auto if high < 0.0 => bar(1.0 - shortest - grows * part(v, high, low), 1.0, None, true),
        // The zero is among them, and the shortest bar is shared by both sides.
        AxisPlace::Auto => {
            let length = |v: f64| shortest / 2.0 + grows * v.abs() / (high - low);
            let axis = if low == 0.0 { 0.0 } else { (1.0 - longest) / 2.0 + length(low) };
            let drawn = Some(axis).filter(|a| *a > 0.0 && *a < 1.0);
            if v < 0.0 { bar(axis - length(v), axis, drawn, true) } else if high == 0.0 { bar(axis, axis, drawn, false) } else { bar(axis, axis + length(v), drawn, false) }
        }
    };
    let leftwards = modern.leftwards;
    let growing_left = place.negative && modern.axis != AxisPlace::None;
    if leftwards {
        Place { from: 1.0 - place.to, to: 1.0 - place.from, axis: place.axis.map(|a| 1.0 - a), leftwards: !growing_left, ..place }
    } else {
        Place { leftwards: growing_left, ..place }
    }
}

fn percentile(sorted: &[f64], percent: f64) -> Option<f64> {
    let at = percent.clamp(0.0, 100.0) / 100.0 * (sorted.len().checked_sub(1)? as f64);
    let (low, high) = (sorted[at.floor() as usize], sorted[at.ceil() as usize]);
    Some(low + (high - low) * at.fract())
}

fn holds(ranges: &[CellRange], row: u32, col: u32) -> bool {
    ranges.iter().any(|r| r.contains(row, col))
}

fn in_paper(color: Option<&Color>, theme: &Theme, default: &str) -> String {
    color.and_then(|c| resolve_color(c, theme)).unwrap_or_else(|| default.to_string())
}

impl SheetMarks {
    pub fn is_empty(&self) -> bool {
        self.rules.is_empty()
    }

    /// What is drawn in a cell (0-based) with a number. The rules with a priority after `stop` do not
    /// count.
    pub fn of(&self, theme: &Theme, row: u32, col: u32, value: f64, stop: i64) -> Option<CellMark> {
        let mut mark = CellMark::default();
        let (mut bar_done, mut icon_done) = (false, false);
        for Ready { rule, limits } in &self.rules {
            let is_bar = matches!(rule.drawing, Drawing::Bar(_));
            if (if is_bar { bar_done } else { icon_done }) || !holds(&rule.ranges, row, col) {
                continue;
            }
            if rule.priority > stop {
                break;
            }
            match &rule.drawing {
                Drawing::Bar(bar) => {
                    bar_done = true;
                    let place = place(value, (limits[0], limits[1]), bar.lengths, bar.modern.as_ref());
                    let modern = bar.modern.as_ref();
                    let (fill, border) = if place.negative {
                        (modern.and_then(|m| m.negative.as_ref()), modern.and_then(|m| m.negative_border.as_ref()))
                    } else {
                        (bar.color.as_ref(), modern.and_then(|m| m.border.as_ref()))
                    };
                    if place.from == place.to && place.axis.is_none() && !rule.hide_value {
                        continue;
                    }
                    mark.bar = Some(CellBar {
                        from: place.from,
                        to: place.to,
                        color: in_paper(fill, theme, if place.negative { "#ff0000" } else { "#638ec6" }),
                        gradient: bar.gradient,
                        border: border.and_then(|c| resolve_color(c, theme)),
                        leftwards: place.leftwards,
                        axis: place.axis,
                        axis_color: in_paper(modern.and_then(|m| m.axis_color.as_ref()), theme, "#000000"),
                        hide_value: rule.hide_value,
                    });
                }
                Drawing::Icons(icons) => {
                    icon_done = true;
                    let reached = |(i, limit): (usize, &f64)| value > *limit || (value == *limit && icons.limits[i].reached);
                    let step = (1..limits.len()).rev().find(|i| reached((*i, &limits[*i]))).unwrap_or(0);
                    if let Some((set, index)) = &icons.icons[step] {
                        mark.icon = Some(CellIcon { set: set.clone(), index: *index, hide_value: rule.hide_value });
                    }
                }
            }
        }
        (mark != CellMark::default()).then_some(mark)
    }
}

impl WorkbookBackend {
    /// Works out the limits of the bars and icons of a sheet, unless they are known.
    pub(super) fn prepare_marks(&mut self, sheet: SheetId) -> EngineResult<()> {
        if self.marks.contains_key(&sheet) {
            return Ok(());
        }
        let Some((sheets, index)) = self.shown_rules(sheet)? else { return Ok(()) };
        let mut ready = SheetMarks { rules: Vec::new() };
        if let Some(MarkRules { rules }) = sheets.get(index).map(|s| &s.marks).filter(|m| !m.rules.is_empty()) {
            for rule in rules {
                if let Some(limits) = self.mark_limits(sheet, rule)? {
                    ready.rules.push(Ready { rule: rule.clone(), limits });
                }
            }
        }
        self.marks.insert(sheet, Arc::new(ready));
        Ok(())
    }

    pub(super) fn numbers_in(&self, sheet: SheetId, ranges: &[CellRange]) -> EngineResult<Vec<f64>> {
        let shared = &self.model().workbook.shared_strings;
        let ws = self.worksheet(sheet)?;
        let mut out: Vec<f64> = Vec::new();
        for range in ranges {
            let Some(range) = self.clamp_to_used(sheet, *range)? else { continue };
            for row in range.r0..=range.r1 {
                for (_, cell) in ws.sheet_data.cells_in_row_between(ic_row(row), ic_col(range.c0), ic_col(range.c1)) {
                    if let RawValue::Number(n) = raw_value(&cell, shared) {
                        out.push(n);
                    }
                }
            }
        }
        out.sort_by(f64::total_cmp);
        Ok(out)
    }

    /// Where the dates of the file begin for the engine, if the first number of some cells is one.
    fn first_moved(&self, sheet: SheetId, ranges: &[CellRange]) -> EngineResult<f64> {
        if !self.meta.dates_1904 {
            return Ok(0.0);
        }
        let ws = self.worksheet(sheet)?;
        for range in ranges {
            let Some(range) = self.clamp_to_used(sheet, *range)? else { continue };
            for row in range.r0..=range.r1 {
                let found = ws.sheet_data.cells_in_row_between(ic_row(row), ic_col(range.c0), ic_col(range.c1)).find(|(_, cell)| matches!(raw_value(cell, &self.model().workbook.shared_strings), RawValue::Number(_)));
                if let Some((_, cell)) = found {
                    return Ok(self.days_moved(cell.get_style()));
                }
            }
        }
        Ok(0.0)
    }

    /// `None` when there is nothing to draw: no numbers, or a limit that is not one.
    fn mark_limits(&mut self, sheet: SheetId, rule: &MarkRule) -> EngineResult<Option<Vec<f64>>> {
        let numbers = self.numbers_in(sheet, &rule.ranges)?;
        let limits = match &rule.drawing {
            Drawing::Bar(bar) => &bar.limits[..],
            Drawing::Icons(icons) => &icons.limits[..],
        };
        self.limit_values(sheet, &rule.ranges, &numbers, limits)
    }

    /// The limits of a rule for the numbers of its cells, which are in order. `None` when there are no
    /// numbers, or a limit is not one.
    pub(super) fn limit_values(&mut self, sheet: SheetId, ranges: &[CellRange], numbers: &[f64], limits: &[Limit]) -> EngineResult<Option<Vec<f64>>> {
        let (Some(low), Some(high)) = (numbers.first().copied(), numbers.last().copied()) else { return Ok(None) };
        let first = super::conditional::first_cell(ranges);
        let zero = self.first_moved(sheet, ranges)?;
        let mut out = Vec::with_capacity(limits.len());
        for limit in limits {
            let value = match limit.kind.as_str() {
                "min" => Some(low),
                "max" => Some(high),
                "autoMin" => Some(low.min(zero)),
                "autoMax" => Some(high.max(zero)),
                kind => {
                    let said = match display::parse_plain_number(limit.value.trim()) {
                        Some(n) if matches!(kind, "percent" | "percentile") => Some(n),
                        Some(n) => Some(n + zero),
                        None => match self.worked_value(sheet, first, limit.value.trim_start_matches('='))? {
                            Value::Number(n) => Some(n),
                            _ => None,
                        },
                    };
                    match kind {
                        "percent" => said.map(|p| low + (high - low) * p / 100.0),
                        "percentile" => said.and_then(|p| percentile(numbers, p)),
                        _ => said,
                    }
                }
            };
            let Some(value) = value else { return Ok(None) };
            out.push(value);
        }
        Ok(Some(out))
    }
}
