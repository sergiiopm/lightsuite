//! What a data validation accepts, as Excel decides it (`corpus/34-validations.xlsx` has its answers).
//!
//! The formulas of a rule are worked out by the engine as if they were in the cell. When a rule reads
//! the cell itself, the engine tries the input in a copy of the workbook.

use std::cmp::Ordering;

use ironcalc_base::expressions::types::CellReferenceIndex;
use ironcalc_base::FormulaValue;

use super::display::{self, canonical_value_input, parse_canonical, raw_value, Parsed, RawValue};
use super::locale_in::{parse_local, LocalValue};
use super::number_format::{general, region};
use super::outside::Writing;
use super::rules::Validation;
use super::{ic_col, ic_row, WorkbookBackend};
use crate::engine::types::*;
use crate::xlsx_package::a1;
use crate::xlsx_package::patch::refs::{translate, Corner};

/// The most entries that Excel shows in the list of a cell.
const MAX_ENTRIES: usize = 32_767;

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Value {
    Empty,
    Number(f64),
    Text(String),
    Bool(bool),
    Error,
}

impl Value {
    fn of(value: &FormulaValue) -> Value {
        use ironcalc_base::cell::CellValue as V;
        match value {
            FormulaValue::Value(V::None) => Value::Empty,
            FormulaValue::Value(V::Number(n)) => Value::Number(*n),
            FormulaValue::Value(V::String(t)) => Value::Text(t.clone()),
            FormulaValue::Value(V::Boolean(b)) => Value::Bool(*b),
            FormulaValue::Array(rows) => rows.first().and_then(|r| r.first()).map_or(Value::Error, Value::of),
            FormulaValue::Error(_) | FormulaValue::Reference { .. } => Value::Error,
        }
    }

    pub(super) fn of_cell(value: &RawValue<'_>) -> Value {
        match value {
            RawValue::Empty => Value::Empty,
            RawValue::Number(n) => Value::Number(*n),
            RawValue::Text(t) => Value::Text(t.to_string()),
            RawValue::Bool(b) => Value::Bool(*b),
            RawValue::Error(_) => Value::Error,
        }
    }

    /// Numbers before texts, and texts before logical values, as in a formula. `None` with an error.
    pub(super) fn compare(&self, other: &Value) -> Option<Ordering> {
        let rank = |v: &Value| match v {
            Value::Number(_) => Some(0),
            Value::Text(_) => Some(1),
            Value::Bool(_) => Some(2),
            Value::Empty | Value::Error => None,
        };
        // An empty cell is the nothing of what it is compared with.
        let like = |empty: &Value, other: &Value| match (empty, other) {
            (Value::Empty, Value::Text(_)) => Value::Text(String::new()),
            (Value::Empty, Value::Bool(_)) => Value::Bool(false),
            (Value::Empty, _) => Value::Number(0.0),
            _ => empty.clone(),
        };
        let (a, b) = (like(self, other), like(other, self));
        Some(match (&a, &b) {
            (Value::Number(a), Value::Number(b)) if same_number(*a, *b) => Ordering::Equal,
            (Value::Number(a), Value::Number(b)) => a.partial_cmp(b)?,
            (Value::Text(a), Value::Text(b)) => a.to_lowercase().cmp(&b.to_lowercase()),
            (Value::Bool(a), Value::Bool(b)) => a.cmp(b),
            _ => rank(&a)?.cmp(&rank(&b)?),
        })
    }

    /// Whether it is this entry of a list that is in cells.
    fn is_entry(&self, entry: &Value) -> bool {
        std::mem::discriminant(self) == std::mem::discriminant(entry) && !matches!(self, Value::Empty | Value::Error) && self.compare(entry) == Some(Ordering::Equal)
    }

    /// Whether it is this entry of a list that is written in the rule, which is all texts.
    fn is_written(&self, entry: &str) -> bool {
        let entry = entry.trim();
        match self {
            Value::Text(t) => t.trim() == entry,
            Value::Number(n) => {
                let number = |text: &str| display::parse_plain_number(text);
                let percent = || entry.strip_suffix('%').and_then(number).map(|p| p / 100.0);
                general(*n, region()) == entry || number(entry).or_else(percent).is_some_and(|e| same_number(e, *n) && !entry.contains(['e', 'E', '+']))
            }
            Value::Bool(b) => entry == display::bool_word(*b),
            Value::Empty | Value::Error => false,
        }
    }

    /// The length of what a formula sees as its text.
    fn length(&self) -> usize {
        match self {
            Value::Empty | Value::Error => 0,
            Value::Number(n) => general(*n, region()).encode_utf16().count(),
            Value::Text(t) => t.encode_utf16().count(),
            Value::Bool(b) => display::bool_word(*b).len(),
        }
    }
}

/// The same with the 15 digits that Excel looks at.
fn same_number(a: f64, b: f64) -> bool {
    a == b || (a - b).abs() <= 5e-16 * a.abs().max(b.abs())
}

/// The entries of `"a,b,c"`.
fn written_list(formula: &str) -> Option<Vec<String>> {
    let inner = formula.trim().strip_prefix('"')?.strip_suffix('"')?;
    Some(inner.replace("\"\"", "\"").split(',').map(|entry| entry.trim().to_string()).collect())
}

/// What to type for an entry that is written in the rule: a number or a logical value when Excel would
/// read one. Anything else stays a text, or `1/2` would become a date that the list does not have.
fn entry_input(entry: &str) -> String {
    if let Some(n) = display::parse_plain_number(entry).filter(|_| !entry.contains(['e', 'E', '+'])) {
        return display::number_input(n);
    }
    match parse_local(entry, Writing::of_windows()).value {
        LocalValue::Text(_) => entry.to_string(),
        LocalValue::Bool(b) if entry == display::bool_word(b) => if b { "TRUE" } else { "FALSE" }.to_string(),
        LocalValue::Empty => String::new(),
        _ => format!("'{entry}"),
    }
}

/// Functions that take their references as ranges: an empty cell in them is not a missing value.
const OF_RANGES: [&str; 37] = [
    "SUM", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "COUNTIFS", "SUMIF", "SUMIFS", "SUMPRODUCT", "SUMSQ", "AVERAGE", "AVERAGEA", "AVERAGEIF", "AVERAGEIFS", "MAX", "MAXA", "MIN", "MINA", "PRODUCT",
    "MEDIAN", "MODE", "STDEV", "STDEVP", "VAR", "VARP", "LARGE", "SMALL", "SUBTOTAL", "AGGREGATE", "ROW", "ROWS", "COLUMN", "COLUMNS", "OFFSET", "INDEX", "CELL", "AND",
];

/// The single cells and the names that a formula reads as values.
fn read_as_values(formula: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut functions: Vec<String> = Vec::new();
    let (chars, mut i) = (formula.char_indices().collect::<Vec<_>>(), 0);
    while i < chars.len() {
        match chars[i].1 {
            '"' => {
                i += 1;
                while i < chars.len() && chars[i].1 != '"' {
                    i += 1;
                }
            }
            '(' => functions.push(String::new()),
            ')' => {
                functions.pop();
            }
            c if c.is_alphabetic() || matches!(c, '\'' | '$' | '_' | '\\') => {
                let start = i;
                let mut quoted = false;
                while i < chars.len() && (quoted || chars[i].1.is_alphanumeric() || matches!(chars[i].1, '\'' | '$' | '_' | '\\' | '.' | '!' | ':')) {
                    quoted ^= chars[i].1 == '\'';
                    i += 1;
                }
                let end = chars.get(i).map_or(formula.len(), |c| c.0);
                let word = &formula[chars[start].0..end];
                if chars.get(i).is_some_and(|c| c.1 == '(') {
                    functions.push(word.trim_start_matches("_xlfn.").trim_start_matches("_xlws.").to_ascii_uppercase());
                } else {
                    let ranges = functions.last().is_some_and(|f| OF_RANGES.contains(&f.as_str()));
                    if !ranges && !word.contains(':') {
                        out.push(word.to_string());
                    }
                    i -= 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    out
}

impl WorkbookBackend {
    pub(super) fn place(&self, sheet: SheetId, row: u32, col: u32) -> EngineResult<CellReferenceIndex> {
        Ok(CellReferenceIndex { sheet: self.sheet_index(sheet)?, row: ic_row(row), column: ic_col(col) })
    }

    /// The formula of a rule as it is seen from a cell.
    fn seen(rule: &Validation, formula: &str, cell: CellAddress) -> String {
        let base = rule.ranges.first().map_or((cell.row, cell.col), |r| (r.r0, r.c0));
        let formula = formula.replace("_xlfn._xlws.", "").replace("_xlfn.", "");
        translate(&formula, i64::from(cell.row) - i64::from(base.0), i64::from(cell.col) - i64::from(base.1))
    }

    /// The only cell that a reference or a name stands for.
    fn single_cell(&self, sheet: u32, text: &str) -> Option<(u32, u32, u32)> {
        let model = self.model();
        let id = self.sheet_id_at(sheet);
        let names = &model.workbook.defined_names;
        let named = |scope: Option<SheetId>| names.iter().find(|n| n.sheet_id == scope && n.name.eq_ignore_ascii_case(text));
        let text = named(id).or_else(|| named(None)).map_or(text, |n| n.formula.trim_start_matches('='));
        let (sheet, cell) = match text.rsplit_once('!') {
            Some((name, cell)) => {
                let name = name.trim_matches('\'').replace("''", "'").to_lowercase();
                (model.workbook.worksheets.iter().position(|ws| ws.name.to_lowercase() == name)? as u32, cell)
            }
            None => (sheet, text),
        };
        let corner = Corner::parse(cell)?;
        Some((sheet, corner.row?.0, corner.col?.0))
    }

    /// Whether a formula reads an empty cell, or a name of one, as a value. With "ignore blank", Excel
    /// then accepts anything.
    fn reads_blank(&self, sheet: u32, formula: &str) -> bool {
        read_as_values(formula).iter().filter_map(|word| self.single_cell(sheet, word)).any(|(sheet, row, col)| {
            let ws = &self.model().workbook.worksheets[sheet as usize];
            ws.cell(ic_row(row), ic_col(col)).is_none_or(|c| raw_value(&c, &self.model().workbook.shared_strings).is_empty())
        })
    }

    /// `None` when the engine cannot work it out.
    fn with_input(&mut self, sheet: SheetId, cell: CellAddress, formula: &str, input: &str) -> EngineResult<Option<Value>> {
        if let Some(n) = display::parse_plain_number(formula.trim()) {
            return Ok(Some(Value::Number(n)));
        }
        let at = self.place(sheet, cell.row, cell.col)?;
        let input = self.engine_input(sheet, cell, input);
        Ok(self.um.evaluate_formula_with_input(formula, at, at, &input).ok().map(|v| Value::of(&v)))
    }

    /// The input as the engine takes it, with the cells of its tables.
    fn engine_input(&self, sheet: SheetId, cell: CellAddress, input: &str) -> String {
        let value = self.ic_input(input);
        if !value.starts_with('=') {
            return value;
        }
        let own = self.table_at(sheet, ic_row(cell.row), ic_col(cell.col));
        let named = super::tables::canonical(&value, &self.meta.tables, own.as_deref()).unwrap_or(value);
        self.without_tables(&named, &self.meta.tables, sheet, cell.row).unwrap_or(named)
    }

    /// The value that an input gives to a cell.
    pub(super) fn typed_value(&mut self, sheet: SheetId, cell: CellAddress, input: &str) -> EngineResult<Value> {
        let at = self.place(sheet, cell.row, cell.col)?;
        let texts = self.model().get_style_for_cell(at.sheet, at.row, at.column).is_ok_and(|s| s.num_fmt == "@");
        Ok(match parse_canonical(input) {
            Parsed::Empty => Value::Empty,
            Parsed::Text { text, .. } => Value::Text(text.to_string()),
            _ if texts => Value::Text(input.to_string()),
            Parsed::Number(n) => Value::Number(n),
            Parsed::Bool(b) => Value::Bool(b),
            Parsed::Error(_) => Value::Error,
            Parsed::Formula(_) => {
                let formula = self.engine_input(sheet, cell, input);
                self.worked_value(sheet, cell, &formula)?
            }
        })
    }

    /// What a formula gives as if it were in a cell.
    pub(super) fn worked_value(&mut self, sheet: SheetId, cell: CellAddress, formula: &str) -> EngineResult<Value> {
        let at = self.place(sheet, cell.row, cell.col)?;
        Ok(match self.um.evaluate_formula_at(formula, at, at) {
            Ok(FormulaValue::Reference { left, .. }) => {
                let model = self.model();
                let ws = &model.workbook.worksheets[left.sheet as usize];
                // An empty cell gives a zero.
                match ws.cell(left.row, left.column).map_or(Value::Empty, |c| Value::of_cell(&raw_value(&c, &model.workbook.shared_strings))) {
                    Value::Empty => Value::Number(0.0),
                    value => value,
                }
            }
            Ok(value) => Value::of(&value),
            Err(_) => Value::Error,
        })
    }

    /// The cells or the values of a list. `None` when its formula gives an error.
    fn list(&mut self, sheet: SheetId, cell: CellAddress, formula: &str) -> EngineResult<Option<Vec<(Value, RuleEntry)>>> {
        let at = self.place(sheet, cell.row, cell.col)?;
        let Ok(value) = self.um.evaluate_formula_at(formula, at, at) else { return Ok(None) };
        let mut out = Vec::new();
        let plain = |value: Value| {
            let raw = match &value {
                Value::Empty => RawValue::Empty,
                Value::Number(n) => RawValue::Number(*n),
                Value::Text(t) => RawValue::Text(t.clone().into()),
                Value::Bool(b) => RawValue::Bool(*b),
                Value::Error => return None,
            };
            let entry = RuleEntry { shown: display::display(&raw, "general").text.into_owned(), input: list_input(&raw), num_fmt: None };
            Some((value, entry))
        };
        match value {
            FormulaValue::Error(_) => return Ok(None),
            FormulaValue::Reference { left, right } => {
                let id = self.sheet_id_at(left.sheet).ok_or_else(|| super::ic_error("sheet".to_string()))?;
                let range = CellRange { r0: (left.row - 1) as u32, c0: (left.column - 1) as u32, r1: (right.row - 1) as u32, c1: (right.column - 1) as u32 };
                let Some(range) = self.clamp_to_used(id, range)? else { return Ok(Some(out)) };
                let ws = self.worksheet(id)?;
                'all: for row in range.r0..=range.r1 {
                    for col in range.c0..=range.c1 {
                        if out.len() == MAX_ENTRIES {
                            break 'all;
                        }
                        let (raw, shown) = self.value_display(ws, ic_row(row), ic_col(col));
                        let num_fmt = match ws.cell(ic_row(row), ic_col(col)) {
                            Some(c) if matches!(raw, RawValue::Number(_)) => Some(self.xf_info(c.get_style()).num_fmt).filter(|f| !display::is_general(f)),
                            _ => None,
                        };
                        out.push((Value::of_cell(&raw), RuleEntry { shown, input: list_input(&raw), num_fmt }));
                    }
                }
                while out.last().is_some_and(|(v, _)| *v == Value::Empty) {
                    out.pop();
                }
            }
            FormulaValue::Array(rows) => out.extend(rows.iter().flatten().map(Value::of).filter_map(plain).take(MAX_ENTRIES)),
            value => out.extend(plain(Value::of(&value))),
        }
        Ok(Some(out))
    }

    /// The entries of the list of a rule.
    pub(super) fn rule_entries(&mut self, rule: &Validation, sheet: SheetId, cell: CellAddress) -> EngineResult<Vec<RuleEntry>> {
        if let Some(entries) = written_list(&rule.formulas[0]) {
            return Ok(entries.into_iter().filter(|e| !e.is_empty()).map(|entry| RuleEntry { input: entry_input(&entry), shown: entry, num_fmt: None }).collect());
        }
        let list = self.list(sheet, cell, &Self::seen(rule, &rule.formulas[0], cell))?.unwrap_or_default();
        Ok(list.into_iter().filter(|(value, _)| *value != Value::Error).map(|(_, entry)| entry).collect())
    }

    /// Whether a rule accepts what is typed in a cell.
    pub(super) fn accepts(&mut self, rule: &Validation, sheet: SheetId, cell: CellAddress, input: &str) -> EngineResult<bool> {
        if rule.kind == RuleKind::Any || (rule.blank && input.is_empty()) {
            return Ok(true);
        }
        let index = self.sheet_index(sheet)?;
        let [first, second] = [0, 1].map(|i| Self::seen(rule, &rule.formulas[i], cell));
        if rule.kind == RuleKind::Custom {
            if rule.blank && self.reads_blank(index, &first) {
                // The cell itself is not empty any more.
                let own = format!("{}{}", a1::column_name(cell.col), cell.row + 1);
                let others: Vec<_> = read_as_values(&first).into_iter().filter(|w| w.replace('$', "") != own).collect();
                if others.iter().any(|w| self.reads_blank(index, w)) {
                    return Ok(true);
                }
            }
            return Ok(match self.with_input(sheet, cell, &first, input)? {
                Some(Value::Number(n)) => n != 0.0,
                Some(Value::Bool(b)) => b,
                Some(Value::Text(t)) => t.eq_ignore_ascii_case(&display::bool_word(true)),
                Some(Value::Empty | Value::Error) => false,
                None => true,
            });
        }
        let value = self.typed_value(sheet, cell, input)?;
        if rule.kind == RuleKind::List {
            if let Some(entries) = written_list(&rule.formulas[0]) {
                return Ok(entries.iter().any(|entry| value.is_written(entry)));
            }
            let named = self.model().workbook.defined_names.iter().any(|n| n.name.eq_ignore_ascii_case(first.trim_start_matches('=')));
            if rule.blank && named {
                // Excel looks for a gap in the cells of a name, but not in those of a range.
                let at = self.place(sheet, cell.row, cell.col)?;
                if let Ok(FormulaValue::Reference { left, right }) = self.um.evaluate_formula_at(&first, at, at) {
                    let ws = &self.model().workbook.worksheets[left.sheet as usize];
                    let mut cells = (left.row..=right.row).flat_map(|r| (left.column..=right.column).map(move |c| (r, c)));
                    if cells.any(|(r, c)| ws.cell(r, c).is_none_or(|c| raw_value(&c, &self.model().workbook.shared_strings).is_empty())) {
                        return Ok(true);
                    }
                }
            }
            return Ok(self.list(sheet, cell, &first)?.is_some_and(|list| list.iter().any(|(entry, _)| value.is_entry(entry))));
        }
        let value = match (&value, rule.kind) {
            (Value::Error, _) => return Ok(false),
            (_, RuleKind::TextLength) => Value::Number(value.length() as f64),
            (Value::Text(_), _) => return Ok(false),
            (Value::Number(n), RuleKind::Whole) if n.fract() != 0.0 => return Ok(false),
            _ => value,
        };
        // A limit that is empty is no limit, if blanks are ignored.
        let two = matches!(rule.operator.as_str(), "between" | "notBetween");
        let limits = if two { vec![first, second] } else { vec![first] };
        if rule.blank && limits.iter().any(|limit| self.reads_blank(index, limit)) {
            return Ok(true);
        }
        let mut orders = Vec::new();
        for limit in &limits {
            let Some(limit) = self.with_input(sheet, cell, limit, input)? else { return Ok(true) };
            let Some(order) = Some(limit).filter(|l| *l != Value::Error).and_then(|l| value.compare(&l)) else { return Ok(false) };
            orders.push(order);
        }
        let one = orders[0];
        Ok(match rule.operator.as_str() {
            "notBetween" => one.is_lt() || orders[1].is_gt(),
            "equal" => one.is_eq(),
            "notEqual" => one.is_ne(),
            "greaterThan" => one.is_gt(),
            "lessThan" => one.is_lt(),
            "greaterThanOrEqual" => one.is_ge(),
            "lessThanOrEqual" => one.is_le(),
            _ => one.is_ge() && orders[1].is_le(),
        })
    }
}

/// What to type to have the value of a cell of a list.
fn list_input(value: &RawValue<'_>) -> String {
    let input = canonical_value_input(value, false);
    let read_as_text = matches!(parse_canonical(&input), Parsed::Text { forced: false, .. });
    match value {
        RawValue::Text(t) if !t.is_empty() && !read_as_text => format!("'{t}"),
        _ => input,
    }
}
