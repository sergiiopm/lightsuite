//! What the conditional formats do to each cell, as Excel does it. `36-rules.xlsx` has a rule of every
//! kind, and `tests/conditional.rs` compares what Excel shows in it with this.
//!
//! The rules are those of `rules.rs`, and only the cells of the blocks that are asked for are worked
//! out. What a rule needs to know of all its cells (an average, which ones are repeated) is worked
//! out once, and again when something changes.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use ironcalc_base::types::{Color, Theme};

use super::display::{self, raw_value, RawValue};
use super::format_xml::{self, literal};
use super::marks::{color_of, Limit};
use super::move_cells::overlap;
use super::number_format::{as_text, region};
use super::save::day_of;
use super::styles::resolve_color;
use super::validate::Value;
use super::{ic_col, ic_row, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::patch::formats;
use crate::xlsx_package::patch::refs::translate;
use crate::xlsx_package::xml;

/// Blocks kept before starting again.
const MAX_BLOCKS: usize = 600;

/// What a rule changes, as the file says it.
#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct Dress {
    /// `Some(None)` takes the one of the cell away.
    pub fill: Option<Option<Color>>,
    pub color: Option<Color>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strike: Option<bool>,
    /// Left, right, top and bottom.
    pub border: [Option<(BorderStyle, Option<Color>)>; 4],
    pub num_fmt: Option<String>,
}

/// The same with the colors of the workbook.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash)]
pub(super) struct Shown {
    fill: Option<Option<String>>,
    color: Option<String>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strike: Option<bool>,
    border: [Option<(String, String)>; 4],
    pub num_fmt: Option<String>,
}

pub(super) fn border_named(name: &str) -> Option<BorderStyle> {
    Some(match name {
        "thin" => BorderStyle::Thin,
        "medium" => BorderStyle::Medium,
        "thick" => BorderStyle::Thick,
        "double" => BorderStyle::Double,
        "dotted" => BorderStyle::Dotted,
        "hair" => BorderStyle::Hair,
        "" | "none" => return None,
        _ => BorderStyle::Dashed,
    })
}

pub(super) fn border_name(style: BorderStyle) -> &'static str {
    match style {
        BorderStyle::Thin => "thin",
        BorderStyle::Medium => "medium",
        BorderStyle::Thick => "thick",
        BorderStyle::Dashed => "dashed",
        BorderStyle::Dotted => "dotted",
        BorderStyle::Double => "double",
        BorderStyle::Hair => "hair",
    }
}

impl Dress {
    /// The one of a `<dxf>`.
    pub fn read(dxf: &str) -> Dress {
        let elems = xml::elements(dxf);
        let Some(root) = xml::root(&elems) else { return Dress::default() };
        let mut out = Dress::default();
        for part in xml::children(&elems, &root) {
            let inside = |name: &str| xml::children(&elems, part).find(|e| e.local() == name).copied();
            let switch = |name: &str| inside(name).map(|e| !e.attr("val").is_some_and(|v| matches!(&*v, "0" | "false" | "none")));
            match part.local() {
                "font" => {
                    out.color = inside("color").and_then(|e| color_of(&e));
                    (out.bold, out.italic, out.underline, out.strike) = (switch("b"), switch("i"), switch("u"), switch("strike"));
                }
                "numFmt" => out.num_fmt = part.attr("formatCode").map(|v| v.into_owned()),
                "fill" => {
                    let color = |name: &str| xml::descendants(&elems, part, name).next().and_then(color_of);
                    let none = xml::descendants(&elems, part, "patternFill").next().is_some_and(|e| e.attr("patternType").as_deref() == Some("none"));
                    // In these formats the color of a plain fill is the one of the background.
                    let found = color("bgColor").or_else(|| color("fgColor")).or_else(|| color("color"));
                    out.fill = if none { Some(None) } else { found.map(Some) };
                }
                "border" => {
                    for (place, side) in out.border.iter_mut().zip(["left", "right", "top", "bottom"]) {
                        let Some(e) = inside(side) else { continue };
                        let color = xml::children(&elems, &e).next().and_then(color_of);
                        *place = e.attr("style").and_then(|s| border_named(&s)).map(|style| (style, color));
                    }
                }
                _ => {}
            }
        }
        out
    }

    fn shown(&self, theme: &Theme) -> Shown {
        let color = |c: &Color| resolve_color(c, theme);
        Shown {
            fill: self.fill.as_ref().map(|fill| fill.as_ref().and_then(color)),
            color: self.color.as_ref().and_then(color),
            bold: self.bold,
            italic: self.italic,
            underline: self.underline,
            strike: self.strike,
            border: self.border.clone().map(|side| {
                let (style, of) = side?;
                Some((border_name(style).to_string(), of.as_ref().and_then(color).unwrap_or_else(|| "#000000".to_string())))
            }),
            num_fmt: self.num_fmt.clone(),
        }
    }
}

impl Shown {
    /// What a rule adds to those that go before it: each thing is of the first one that says it.
    fn or(&mut self, later: &Shown) {
        fn fill<T: Clone>(mine: &mut Option<T>, theirs: &Option<T>) {
            if mine.is_none() {
                mine.clone_from(theirs);
            }
        }
        fill(&mut self.fill, &later.fill);
        fill(&mut self.color, &later.color);
        fill(&mut self.bold, &later.bold);
        fill(&mut self.italic, &later.italic);
        fill(&mut self.underline, &later.underline);
        fill(&mut self.strike, &later.strike);
        fill(&mut self.num_fmt, &later.num_fmt);
        self.border.iter_mut().zip(&later.border).for_each(|(mine, theirs)| fill(mine, theirs));
    }

    /// Over the style of a cell. The color that a number format gives wins.
    fn over(&self, style: &mut CellStyle, colored: bool) {
        if let Some(fill) = &self.fill {
            style.fill.clone_from(fill);
        }
        if let (Some(color), false) = (&self.color, colored) {
            style.color = Some(color.clone());
        }
        let switch = |now: &mut Option<bool>, new: Option<bool>| {
            if let Some(on) = new {
                *now = on.then_some(true);
            }
        };
        switch(&mut style.bold, self.bold);
        switch(&mut style.italic, self.italic);
        switch(&mut style.strike, self.strike);
        if let Some(on) = self.underline {
            style.underline = on.then_some(Underline::Single(true));
        }
        let sides = [&mut style.border_left, &mut style.border_right, &mut style.border_top, &mut style.border_bottom];
        for (side, new) in sides.into_iter().zip(&self.border) {
            if let Some((name, color)) = new {
                *side = border_named(name).map(|style| BorderSpec { style, color: color.clone() });
            }
        }
    }
}

/// A rule of a sheet.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Format {
    pub ranges: Vec<CellRange>,
    pub priority: i64,
    pub stop: bool,
    /// With its formulas as they are in the file.
    pub kind: FormatKind,
    pub limits: Vec<Limit>,
    pub colors: Vec<Color>,
    pub dress: Dress,
}

/// The rules of a sheet, the first one first.
pub(super) fn read(text: &str, dxfs: &[String]) -> Vec<Format> {
    let elems = xml::elements(text);
    let mut out = Vec::new();
    for place in formats::places(text) {
        let Some(rule) = elems.iter().find(|e| e.start == place.start) else { continue };
        let own = xml::children(&elems, rule).find(|e| e.local() == "dxf").map(|e| e.text(text));
        let named = || rule.attr("dxfId").and_then(|v| v.parse::<usize>().ok()).and_then(|n| dxfs.get(n)).map(String::as_str);
        let scale = xml::children(&elems, rule).find(|e| e.local() == "colorScale");
        out.push(Format {
            priority: place.priority,
            stop: rule.attr("stopIfTrue").is_some_and(|v| matches!(&*v, "1" | "true")),
            kind: format_xml::kind_of(text, &elems, rule),
            limits: scale.map(|e| super::marks::limits(text, &elems, e)).unwrap_or_default(),
            colors: scale.into_iter().flat_map(|e| xml::children(&elems, e)).filter(|e| e.local() == "color").filter_map(color_of).collect(),
            dress: own.or_else(named).map(Dress::read).unwrap_or_default(),
            ranges: place.cells,
        });
    }
    out
}

/// The cell that the formulas of a rule are said from.
pub(super) fn first_cell(ranges: &[CellRange]) -> CellAddress {
    CellAddress { row: ranges.iter().map(|r| r.r0).min().unwrap_or(0), col: ranges.iter().map(|r| r.c0).min().unwrap_or(0) }
}

#[derive(Debug, Clone, PartialEq)]
enum Term {
    Fixed(Value),
    /// The same seen from each cell. With `true`, it is worked out only once for the cells that read
    /// the same.
    Formula(String, bool),
}

#[derive(Debug)]
enum Test {
    Cell(String, Vec<Term>),
    Text(String, Term),
    /// From one day to another one that is not in it.
    Days(f64, f64),
    Repeated { seen: HashSet<String>, unique: bool },
    /// From this value on.
    AtLeast(f64),
    AtMost(f64),
    Above(f64),
    Below(f64),
    Blank(bool),
    Error(bool),
    Formula(Term),
    Scale(Vec<(f64, [f64; 3])>),
    Never,
}

struct Ready {
    ranges: Vec<CellRange>,
    priority: i64,
    stop: bool,
    first: CellAddress,
    test: Test,
    shown: Shown,
}

/// For each cell of a block, the number of its look and the priority from which the rules do not count.
pub(super) type BlockLooks = Vec<Option<(usize, i64)>>;

/// What the conditional formats do, until something changes.
#[derive(Default)]
pub(super) struct Drawn {
    ready: HashMap<SheetId, Arc<Vec<Ready>>>,
    /// For each cell of a block, what it gets and the priority of the rule that stopped the rest.
    blocks: HashMap<(SheetId, u32, u32), Arc<BlockLooks>>,
    pub looks: Vec<Shown>,
    numbers: HashMap<Shown, usize>,
}

fn term(raw: &str) -> Term {
    literal(raw).map_or_else(
        || {
            let upper = raw.to_ascii_uppercase();
            let apart = ["ROW(", "COLUMN(", "CELL(", "INDIRECT(", "RAND"].iter().any(|word| upper.contains(word));
            Term::Formula(raw.replace("_xlfn._xlws.", "").replace("_xlfn.", ""), !apart)
        },
        Term::Fixed,
    )
}

/// A text as `SEARCH` finds it: `?` is any character, `*` any of them and `~` takes that away.
fn finds(needle: &[char], hay: &[char]) -> bool {
    fn starts(needle: &[char], hay: &[char]) -> bool {
        match needle {
            [] => true,
            ['*', rest @ ..] => (0..=hay.len()).any(|at| starts(rest, &hay[at..])),
            ['?', rest @ ..] => !hay.is_empty() && starts(rest, &hay[1..]),
            ['~', c @ ('*' | '?' | '~'), rest @ ..] | [c, rest @ ..] => hay.first() == Some(c) && starts(rest, &hay[1..]),
        }
    }
    (0..=hay.len()).any(|at| starts(needle, &hay[at..]))
}

fn fits_text(operator: &str, value: &Value, needle: &str) -> bool {
    let Some(text) = value.shown_text() else { return operator == "notContains" };
    let (text, needle) = (text.to_lowercase(), needle.to_lowercase());
    let found = || finds(&needle.chars().collect::<Vec<_>>(), &text.chars().collect::<Vec<_>>());
    match operator {
        "contains" => found(),
        "notContains" => !found(),
        "beginsWith" => text.starts_with(&needle),
        "endsWith" => text.ends_with(&needle),
        _ => false,
    }
}

fn fits_cell(operator: &str, value: &Value, limits: &[Value]) -> bool {
    let than = |limit: Option<&Value>| value.compare(limit.unwrap_or(&Value::Number(0.0)));
    let Some(first) = than(limits.first()) else { return false };
    match operator {
        "equal" => first.is_eq(),
        "notEqual" => first.is_ne(),
        "greaterThan" => first.is_gt(),
        "greaterThanOrEqual" => first.is_ge(),
        "lessThan" => first.is_lt(),
        "lessThanOrEqual" => first.is_le(),
        "between" | "notBetween" => {
            let Some(second) = than(limits.get(1)) else { return false };
            let inside = (first.is_ge() && second.is_le()) || (first.is_le() && second.is_ge());
            inside == (operator == "between")
        }
        _ => false,
    }
}

/// How two cells are the same for Excel: a number is the same as its text.
fn repeated_key(value: &Value) -> Option<String> {
    Some(match value {
        Value::Empty | Value::Error => return None,
        Value::Number(n) => display::number_input(*n),
        Value::Bool(b) => format!("\u{1}{b}"),
        Value::Text(t) => display::parse_plain_number(t.trim()).map_or_else(|| t.to_lowercase(), display::number_input),
    })
}

/// The first day of a period and the one after its last one.
fn days(period: &str, today: f64) -> Option<(f64, f64)> {
    // From 1 on a Sunday.
    let weekday = (today + 6.0).rem_euclid(7.0) + 1.0;
    let week = today - weekday + 1.0;
    let month_of = |day: f64| day_of(day).map(|(_, _, d)| day - f64::from(d) + 1.0);
    let this = month_of(today)?;
    let next = month_of(this + 31.0)?;
    Some(match period {
        "yesterday" => (today - 1.0, today),
        "today" => (today, today + 1.0),
        "tomorrow" => (today + 1.0, today + 2.0),
        "last7Days" => (today - 6.0, today + 1.0),
        "lastWeek" => (week - 7.0, week),
        "thisWeek" => (week, week + 7.0),
        "nextWeek" => (week + 7.0, week + 14.0),
        "lastMonth" => (month_of(this - 1.0)?, this),
        "thisMonth" => (this, next),
        "nextMonth" => (next, month_of(next + 31.0)?),
        _ => return None,
    })
}

fn rgb(hex: &str) -> Option<[f64; 3]> {
    let part = |at: usize| u8::from_str_radix(hex.get(at..at + 2)?, 16).ok().map(f64::from);
    Some([part(1)?, part(3)?, part(5)?])
}

fn scale_color(stops: &[(f64, [f64; 3])], value: f64) -> Option<String> {
    let (first, last) = (stops.first()?, stops.last()?);
    let color = if value < first.0 {
        first.1
    } else if value >= last.0 {
        last.1
    } else {
        let pair = stops.windows(2).rev().find(|pair| value >= pair[0].0)?;
        let part = (value - pair[0].0) / (pair[1].0 - pair[0].0);
        // Excel leaves out what is not a whole unit of the way.
        std::array::from_fn(|i| pair[0].1[i] + ((pair[1].1[i] - pair[0].1[i]) * part).trunc())
    };
    let [r, g, b] = color.map(|c| c.clamp(0.0, 255.0) as u8);
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

impl WorkbookBackend {
    /// Whether some rule changes how the cells of a sheet look.
    pub(super) fn has_formats(&self, sheet: SheetId) -> bool {
        self.shown_rules(sheet).ok().flatten().is_some_and(|(sheets, index)| sheets.get(index).is_some_and(|s| !s.formats.is_empty()))
    }

    fn today(&mut self, sheet: SheetId) -> EngineResult<f64> {
        if let Some(day) = self.fixed_today {
            return Ok(day);
        }
        Ok(match self.worked_value(sheet, CellAddress { row: 0, col: 0 }, "TODAY()")? {
            Value::Number(n) => n.floor(),
            _ => 0.0,
        })
    }

    /// The values of some cells, without the empty ones.
    fn values_in(&self, sheet: SheetId, ranges: &[CellRange]) -> EngineResult<Vec<Value>> {
        let shared = &self.model().workbook.shared_strings;
        let ws = self.worksheet(sheet)?;
        let mut out = Vec::new();
        for (i, range) in ranges.iter().enumerate() {
            let Some(range) = self.clamp_to_used(sheet, *range)? else { continue };
            for row in range.r0..=range.r1 {
                for (col, cell) in ws.sheet_data.cells_in_row_between(ic_row(row), ic_col(range.c0), ic_col(range.c1)) {
                    // Ranges that share cells count them once.
                    if ranges[..i].iter().any(|r| r.contains(row, (col - 1) as u32)) {
                        continue;
                    }
                    let value = raw_value(&cell, shared);
                    if !matches!(value, RawValue::Empty) {
                        out.push(Value::of_cell(&value));
                    }
                }
            }
        }
        Ok(out)
    }

    fn test_of(&mut self, sheet: SheetId, format: &Format) -> EngineResult<Test> {
        let numbers = |this: &Self| this.numbers_in(sheet, &format.ranges);
        Ok(match &format.kind {
            FormatKind::Cell { operator, values } => Test::Cell(operator.clone(), values.iter().map(|v| term(v)).collect()),
            FormatKind::Text { operator, value } => Test::Text(operator.clone(), term(value)),
            FormatKind::Date { period } => {
                let today = self.today(sheet)?;
                days(period, today).map_or(Test::Never, |(from, to)| Test::Days(from, to))
            }
            FormatKind::Repeated { unique } => {
                let (mut once, mut seen) = (HashSet::new(), HashSet::new());
                for key in self.values_in(sheet, &format.ranges)?.iter().filter_map(repeated_key) {
                    if !once.insert(key.clone()) {
                        seen.insert(key);
                    }
                }
                Test::Repeated { seen, unique: *unique }
            }
            FormatKind::Blank { not } => Test::Blank(!not),
            FormatKind::Error { not } => Test::Error(!not),
            FormatKind::Top { bottom, percent, rank } => {
                let numbers = numbers(self)?;
                let count = if *percent { (numbers.len() as f64 * f64::from(*rank) / 100.0).floor() as usize } else { *rank as usize };
                let count = count.clamp(1, numbers.len().max(1));
                let found = if *bottom { numbers.get(count - 1) } else { numbers.len().checked_sub(count).and_then(|at| numbers.get(at)) };
                match found {
                    Some(n) if *bottom => Test::AtMost(*n),
                    Some(n) => Test::AtLeast(*n),
                    None => Test::Never,
                }
            }
            FormatKind::Average { below, equal, deviations } => {
                let numbers = numbers(self)?;
                let count = numbers.len() as f64;
                let mean = numbers.iter().sum::<f64>() / count;
                let spread = if *deviations == 0 {
                    0.0
                } else if self.values_in(sheet, &format.ranges)?.contains(&Value::Error) {
                    f64::NAN
                } else {
                    (numbers.iter().map(|n| (n - mean).powi(2)).sum::<f64>() / count).sqrt() * f64::from(*deviations)
                };
                let limit = if *below { mean - spread } else { mean + spread };
                match (*below, *equal) {
                    _ if limit.is_nan() => Test::Never,
                    (false, false) => Test::Above(limit),
                    (false, true) => Test::AtLeast(limit),
                    (true, false) => Test::Below(limit),
                    (true, true) => Test::AtMost(limit),
                }
            }
            FormatKind::Formula { formula } => Test::Formula(term(formula)),
            FormatKind::Scale { .. } => {
                let numbers = numbers(self)?;
                let theme = &self.model().workbook.theme;
                let colors: Vec<_> = format.colors.iter().filter_map(|c| rgb(&resolve_color(c, theme)?)).collect();
                match self.limit_values(sheet, &format.ranges, &numbers, &format.limits)? {
                    Some(mut limits) if limits.len() == colors.len() => {
                        limits.sort_by(f64::total_cmp);
                        Test::Scale(limits.into_iter().zip(colors).collect())
                    }
                    _ => Test::Never,
                }
            }
            FormatKind::Bar { .. } | FormatKind::Icons { .. } | FormatKind::Other { .. } => Test::Never,
        })
    }

    fn ready_formats(&mut self, sheet: SheetId) -> EngineResult<Arc<Vec<Ready>>> {
        if let Some(ready) = self.drawn.ready.get(&sheet) {
            return Ok(ready.clone());
        }
        let found = self.shown_rules(sheet)?;
        let mut ready = Vec::new();
        for format in found.iter().filter_map(|(sheets, index)| sheets.get(*index)).flat_map(|s| &s.formats) {
            let test = self.test_of(sheet, format)?;
            if !matches!(test, Test::Never) {
                let shown = format.dress.shown(&self.model().workbook.theme);
                ready.push(Ready { ranges: format.ranges.clone(), priority: format.priority, stop: format.stop, first: first_cell(&format.ranges), test, shown });
            }
        }
        let ready = Arc::new(ready);
        self.drawn.ready.insert(sheet, ready.clone());
        Ok(ready)
    }

    fn term_at(&mut self, sheet: SheetId, term: &Term, first: CellAddress, cell: CellAddress, known: &mut HashMap<String, Value>) -> EngineResult<Value> {
        let (formula, once) = match term {
            Term::Fixed(value) => return Ok(value.clone()),
            Term::Formula(formula, once) => (formula, *once),
        };
        let here = translate(formula, i64::from(cell.row) - i64::from(first.row), i64::from(cell.col) - i64::from(first.col));
        if let Some(value) = known.get(&here).filter(|_| once) {
            return Ok(value.clone());
        }
        let value = self.worked_value(sheet, cell, &here)?;
        known.insert(here, value.clone());
        Ok(value)
    }

    fn passes(&mut self, sheet: SheetId, rule: &Ready, value: &Value, moved: f64, cell: CellAddress, known: &mut HashMap<String, Value>) -> EngineResult<bool> {
        let number = if let Value::Number(n) = value { Some(*n) } else { None };
        Ok(match &rule.test {
            Test::Cell(operator, terms) => {
                if *value == Value::Error {
                    return Ok(false);
                }
                let mut limits = Vec::with_capacity(terms.len());
                for term in terms {
                    // A number of the rule counts as those of the cells do in the file.
                    limits.push(match term {
                        Term::Fixed(Value::Number(n)) => Value::Number(n + moved),
                        term => self.term_at(sheet, term, rule.first, cell, known)?,
                    });
                }
                fits_cell(operator, value, &limits)
            }
            Test::Text(operator, term) => {
                let needle = self.term_at(sheet, term, rule.first, cell, known)?;
                // Excel compares the end of the text with the cell that is named, and a text is never a number.
                if operator.ends_with("With") && matches!(term, Term::Formula(..)) && matches!(needle, Value::Number(_) | Value::Bool(_)) {
                    return Ok(false);
                }
                match needle.shown_text() {
                    Some(needle) => fits_text(operator, value, &needle),
                    None => operator == "notContains",
                }
            }
            Test::Days(from, to) => number.is_some_and(|n| n >= *from && n < *to),
            Test::Repeated { seen, unique } => match value {
                Value::Empty => false,
                Value::Error => *unique,
                value => repeated_key(value).is_some_and(|key| seen.contains(&key)) != *unique,
            },
            Test::AtLeast(limit) => number.is_some_and(|n| n >= *limit),
            Test::AtMost(limit) => number.is_some_and(|n| n <= *limit),
            Test::Above(limit) => number.is_some_and(|n| n > *limit),
            Test::Below(limit) => number.is_some_and(|n| n < *limit),
            Test::Blank(blank) => *blank == (*value == Value::Empty || matches!(value, Value::Text(t) if t.trim_matches(' ').is_empty())),
            Test::Error(error) => *error == (*value == Value::Error),
            Test::Formula(term) => match self.term_at(sheet, term, rule.first, cell, known)? {
                Value::Number(n) => n != 0.0,
                Value::Bool(on) => on,
                _ => false,
            },
            Test::Scale(_) => number.is_some(),
            Test::Never => false,
        })
    }

    /// Works out what the conditional formats do in some blocks, unless it is known.
    pub(super) fn prepare_formats(&mut self, sheet: SheetId, keys: &[BlockKey]) -> EngineResult<()> {
        let rules = self.ready_formats(sheet)?;
        if rules.is_empty() {
            return Ok(());
        }
        if self.drawn.blocks.len() + keys.len() > MAX_BLOCKS {
            self.drawn.blocks.clear();
        }
        for key in keys {
            if self.drawn.blocks.contains_key(&(sheet, key.br, key.bc)) || key.br * BLOCK_ROWS >= MAX_ROWS || key.bc * BLOCK_COLS >= MAX_COLS {
                continue;
            }
            let (r0, c0) = (key.br * BLOCK_ROWS, key.bc * BLOCK_COLS);
            let block = CellRange { r0, c0, r1: (r0 + BLOCK_ROWS - 1).min(MAX_ROWS - 1), c1: (c0 + BLOCK_COLS - 1).min(MAX_COLS - 1) };
            let here: Vec<&Ready> = rules.iter().filter(|rule| rule.ranges.iter().any(|r| overlap(r, &block))).collect();
            if here.is_empty() {
                continue;
            }
            let mut values = vec![(Value::Empty, 0.0); BLOCK_SIZE];
            {
                let shared = &self.model().workbook.shared_strings;
                let ws = self.worksheet(sheet)?;
                for row in block.r0..=block.r1 {
                    for (col, cell) in ws.sheet_data.cells_in_row_between(ic_row(row), ic_col(block.c0), ic_col(block.c1)) {
                        values[((row - r0) * BLOCK_COLS + (col - 1) as u32 - c0) as usize] = (Value::of_cell(&raw_value(&cell, shared)), self.days_moved(cell.get_style()));
                    }
                }
            }
            let mut out: Vec<Option<(Shown, i64)>> = vec![None; BLOCK_SIZE];
            for rule in here {
                let mut known = HashMap::new();
                for (index, (value, moved)) in values.iter().enumerate() {
                    let cell = CellAddress { row: r0 + index as u32 / BLOCK_COLS, col: c0 + index as u32 % BLOCK_COLS };
                    if out[index].as_ref().is_some_and(|o| o.1 != i64::MAX) || !rule.ranges.iter().any(|r| r.contains(cell.row, cell.col)) {
                        continue;
                    }
                    if !self.passes(sheet, rule, value, *moved, cell, &mut known)? {
                        continue;
                    }
                    let (shown, stop) = out[index].get_or_insert_with(|| (Shown::default(), i64::MAX));
                    if let (Test::Scale(stops), Value::Number(n)) = (&rule.test, value) {
                        shown.or(&Shown { fill: scale_color(stops, *n).map(Some), ..Shown::default() });
                    } else {
                        shown.or(&rule.shown);
                    }
                    if rule.stop {
                        *stop = rule.priority;
                    }
                }
            }
            let drawn = &mut self.drawn;
            let out = out.into_iter().map(|found| {
                let (shown, stop) = found?;
                let number = *drawn.numbers.entry(shown).or_insert_with_key(|shown| {
                    drawn.looks.push(shown.clone());
                    drawn.looks.len() - 1
                });
                Some((number, stop))
            });
            let out = out.collect();
            drawn.blocks.insert((sheet, key.br, key.bc), Arc::new(out));
        }
        Ok(())
    }

    /// What the rules do in each cell of a block: the number of a look, and the priority from which
    /// the rules do not count.
    pub(super) fn formats_of_block(&self, sheet: SheetId, key: BlockKey) -> Option<Arc<BlockLooks>> {
        self.drawn.blocks.get(&(sheet, key.br, key.bc)).cloned()
    }

    /// A style with what the rules change in it.
    pub(super) fn formatted_style(&self, own: StyleId, look: usize, colored: bool) -> StyleId {
        let key = (own, look, colored);
        if let Some(id) = self.formatted.borrow().get(&key) {
            return *id;
        }
        let mut style = self.styles.borrow().get(own).cloned().unwrap_or_default();
        self.drawn.looks[look].over(&mut style, colored);
        let id = self.styles.borrow_mut().intern(style);
        self.formatted.borrow_mut().insert(key, id);
        id
    }
}

impl Value {
    /// What a formula sees as its text. `None` with an error.
    pub(super) fn shown_text(&self) -> Option<String> {
        Some(match self {
            Value::Empty => String::new(),
            Value::Number(n) => as_text(*n, region()),
            Value::Text(t) => t.clone(),
            Value::Bool(b) => display::bool_word(*b).into_owned(),
            Value::Error => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texts_are_found_as_search_does() {
        let found = |needle: &str, hay: &str| finds(&needle.chars().collect::<Vec<_>>(), &hay.chars().collect::<Vec<_>>());
        assert!(found("a?b", "xxacbx") && found("b*a", "zb12a") && found("~?", "why?") && found("", "x"));
        assert!(!found("a?b", "ab") && !found("~?", "why") && !found("ban", "ba"));
    }

    #[test]
    fn periods() {
        // Sunday 27 December 2026.
        let of = |period: &str| days(period, 46_383.0).unwrap();
        assert_eq!(of("thisWeek"), (46_383.0, 46_390.0));
        assert_eq!(of("lastWeek"), (46_376.0, 46_383.0));
        assert_eq!(of("thisMonth"), (46_357.0, 46_388.0));
        assert_eq!(of("lastMonth"), (46_327.0, 46_357.0));
        assert_eq!(of("nextMonth"), (46_388.0, 46_419.0));
        assert_eq!(of("last7Days"), (46_377.0, 46_384.0));
    }
}
