//! What other programs put in the clipboard: how Windows writes numbers and dates, the number
//! formats of the HTML of Excel, and its `XML Spreadsheet`, which has the values as they are and
//! not as they are shown.

use std::collections::HashMap;

use super::locale_in::LocalValue;
use super::number_format::{SHORT_DATE, SHORT_DATE_TIME};
use super::paste::{ExtCell, HtmlTable};
use super::CellRange;
use crate::xlsx_package::xml;

/// Whether this Windows gives the names of months and days in English, as the engine does.
#[cfg(windows)]
pub fn names_in_english() -> bool {
    use windows::Win32::Globalization::{GetLocaleInfoEx, LOCALE_SISO639LANGNAME};
    let mut text = [0u16; 10];
    unsafe { GetLocaleInfoEx(windows::core::PCWSTR::null(), LOCALE_SISO639LANGNAME, Some(&mut text)) };
    String::from_utf16_lossy(&text).starts_with("en")
}

#[cfg(not(windows))]
pub fn names_in_english() -> bool {
    false
}

/// How numbers and dates are written.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Writing {
    pub decimal: char,
    pub thousands: char,
    pub month_first: bool,
}

impl Writing {
    pub const SPAIN: Writing = Writing { decimal: ',', thousands: '.', month_first: false };

    /// The one of this Windows.
    #[cfg(windows)]
    pub fn of_windows() -> Writing {
        use windows::core::PCWSTR;
        use windows::Win32::Globalization::{GetLocaleInfoEx, LOCALE_IDATE, LOCALE_SDECIMAL, LOCALE_STHOUSAND};
        let ask = |what: u32| {
            let mut text = [0u16; 8];
            let length = unsafe { GetLocaleInfoEx(PCWSTR::null(), what, Some(&mut text)) };
            String::from_utf16_lossy(&text[..(length.max(1) - 1) as usize]).chars().next()
        };
        Writing {
            decimal: ask(LOCALE_SDECIMAL).unwrap_or(Self::SPAIN.decimal),
            thousands: ask(LOCALE_STHOUSAND).unwrap_or(Self::SPAIN.thousands),
            month_first: ask(LOCALE_IDATE) == Some('0'),
        }
    }

    #[cfg(not(windows))]
    pub fn of_windows() -> Writing {
        Self::SPAIN
    }

    /// The way of the USA, which is the one of the formulas of the engine.
    pub const USA: Writing = Writing { decimal: '.', thousands: ',', month_first: true };

    /// A number written this way, as it is written in Spain. Nothing when it cannot be one.
    pub fn to_spanish(self, text: &str) -> Option<String> {
        if (self.decimal, self.thousands) == (Self::SPAIN.decimal, Self::SPAIN.thousands) {
            return Some(text.to_string());
        }
        let space = |c: char| matches!(c, '\u{a0}' | '\u{202f}');
        let out: String = text
            .chars()
            .map(|c| match c {
                c if c == self.decimal => ',',
                c if c == self.thousands || (space(c) && space(self.thousands)) => '.',
                // Neither here: it cannot be taken for the other one.
                '.' | ',' => '\u{1}',
                c => c,
            })
            .collect();
        // A point alone is also read as a decimal one in Spain, and here it separates thousands.
        let three = |rest: &str| rest.chars().take_while(char::is_ascii_digit).count() == 3;
        out.split('.').skip(1).all(three).then_some(out)
    }

    /// The HTML of Office says how it is written.
    pub fn of_html(html: &str, windows: Writing) -> Writing {
        let said = |name: &str| {
            let rest = &html[html.find(name)? + name.len()..];
            let value = rest.trim_start().strip_prefix(':')?.trim_start().trim_start_matches(['"', '\'']);
            value.trim_start_matches('\\').chars().next()
        };
        match (said("mso-displayed-decimal-separator"), said("mso-displayed-thousand-separator")) {
            (Some(decimal), Some(thousands)) => Writing { decimal, thousands, ..windows },
            _ => windows,
        }
    }
}

/// Reads what comes from outside as this Windows writes, unless it only makes sense as it is written
/// in Spain. That is asked of all the cells together: `1,234` next to `1,5` is not a thousand.
pub(super) fn read(windows: Writing, read: impl Fn(Writing) -> HtmlTable) -> HtmlTable {
    let (mut writing, mut table) = (windows, read(windows));
    let number = |cell: &ExtCell| matches!(cell.value, LocalValue::Number(_));
    let separators = Writing { month_first: windows.month_first, ..Writing::SPAIN };
    for (other, dates) in [(separators, false), (Writing { month_first: false, ..windows }, true)] {
        let other = if dates { Writing { month_first: other.month_first, ..writing } } else { other };
        if other == writing {
            continue;
        }
        let candidate = read(other);
        let (mut more, mut fewer) = (false, false);
        for (now, then) in table.cells.iter().flatten().zip(candidate.cells.iter().flatten()) {
            more |= number(then) && !number(now);
            fewer |= number(now) && !number(then);
        }
        if more && !fewer {
            (writing, table) = (other, candidate);
        }
    }
    table
}

// ----- number formats --------------------------------------------------------

/// The names that Office gives to some formats, asked to Excel.
fn named_format(name: &str) -> &str {
    match name {
        "" | "General" => "general",
        "Fixed" => "0.00",
        "Standard" => "#,##0.00",
        "Percent" => "0.00%",
        "Scientific" => "0.00E+00",
        "Short Date" => SHORT_DATE,
        "Medium Date" => "d-mmm-yy",
        "Medium Time" => "h:mm AM/PM",
        "Short Time" => "h:mm",
        "General Date" => SHORT_DATE_TIME,
        other => other,
    }
}

/// The value of `mso-number-format`.
pub fn format_from_css(value: &str) -> String {
    let value = value.trim();
    let quoted = ['"', '\''].iter().find_map(|q| value.strip_prefix(*q)?.strip_suffix(*q));
    let text = quoted.unwrap_or(value);
    let mut out = String::with_capacity(text.len());
    let mut rest = text.chars();
    while let Some(c) = rest.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        let code: String = rest.as_str().chars().take(4).collect();
        match u32::from_str_radix(&code, 16).ok().filter(|_| code.len() == 4).and_then(char::from_u32) {
            Some(decoded) => {
                out.push(decoded);
                rest = rest.as_str()[4..].chars();
            }
            None => out.extend(rest.next()),
        }
    }
    named_format(&out).to_string()
}

/// `mso-number-format` for a format, inside an attribute between double quotes.
pub fn format_to_css(format: &str) -> String {
    let mut out = String::from("mso-number-format:'");
    // Those of the system go by their name: Excel would read their code as it is.
    let format = match format {
        SHORT_DATE => "Short Date",
        SHORT_DATE_TIME => "General Date",
        other => other,
    };
    for c in format.chars() {
        match c {
            c if c.is_ascii_alphanumeric() || !c.is_ascii() => out.push(c),
            '"' | '\'' | '&' | '<' | '>' => out.push_str(&format!("\\{:04X}", c as u32)),
            c => {
                out.push('\\');
                out.push(c);
            }
        }
    }
    out.push('\'');
    out
}

// ----- XML Spreadsheet -------------------------------------------------------

/// The table that comes in the HTML of Excel, with the values, number formats and merged cells of
/// its `XML Spreadsheet`. Without changes when they are not the same cells. The HTML is `clean` when
/// a browser has taken out the formats, and also what Excel hides: the end of the texts that do not fit.
pub(super) fn with_values(mut table: HtmlTable, text: &str, clean: bool) -> HtmlTable {
    let Some(sheet) = Sheet::read(text) else { return table };
    let blank = |value: &LocalValue| match value {
        LocalValue::Empty => true,
        LocalValue::Text(text) => text.trim().is_empty(),
        _ => false,
    };
    let words = |text: &str| text.split_whitespace().collect::<String>();
    let known: HashMap<(usize, usize), &LocalValue> = sheet.cells.iter().filter(|c| !blank(&c.value)).map(|c| ((c.row, c.col), &c.value)).collect();
    // Without its format, a text like `08001` has been read as a number.
    let read_as = |text: &str, value: &LocalValue| {
        let writings = [Writing::of_windows(), Writing::SPAIN, Writing::USA];
        let cut = |n: &f64| text.trim_start_matches('0').starts_with(&n.to_string());
        writings.iter().any(|w| ExtCell::from_text(text.to_string(), *w).value == *value) || matches!(value, LocalValue::Number(n) if cut(n))
    };
    // What is shown is there, and the texts are the same ones.
    let shown = |row: usize, col: usize, cell: &ExtCell| match (known.get(&(row, col)), &cell.value) {
        (_, value) if blank(value) => true,
        (None, _) => false,
        (Some(LocalValue::Text(a)), LocalValue::Text(b)) => words(a) == words(b) || clean && words(a).starts_with(&words(b)),
        (Some(LocalValue::Text(a)), value) if clean => read_as(a, value),
        _ => true,
    };
    let inside = known.keys().all(|(row, col)| table.cells.get(*row).is_some_and(|line| *col < line.len()));
    if !inside || !table.cells.iter().enumerate().all(|(r, line)| line.iter().enumerate().all(|(c, cell)| shown(r, c, cell))) {
        return table;
    }
    table.merges = sheet.merges;
    for cell in table.cells.iter_mut().flatten() {
        cell.num_fmt = Some(sheet.default_format.clone());
    }
    for found in sheet.cells {
        if let Some(cell) = table.cells.get_mut(found.row).and_then(|r| r.get_mut(found.col)) {
            cell.value = found.value;
            cell.num_fmt = Some(found.format);
        }
    }
    table
}

struct Found {
    row: usize,
    col: usize,
    value: LocalValue,
    format: String,
}

struct Sheet {
    cells: Vec<Found>,
    merges: Vec<CellRange>,
    default_format: String,
}

impl Sheet {
    fn read(text: &str) -> Option<Sheet> {
        let elements = xml::elements(text);
        let mut formats: Vec<(String, String)> = Vec::new();
        let mut out = Sheet { cells: Vec::new(), merges: Vec::new(), default_format: "general".to_string() };
        let (mut next_row, mut next_col, mut row, mut row_style) = (0, 0, 0, None);
        let mut tables = 0;
        for e in &elements {
            let index = |name: &str| e.attr(name).and_then(|v| v.parse::<usize>().ok());
            match e.local() {
                "Style" => formats.push((e.attr("ss:ID")?.into_owned(), "general".to_string())),
                "NumberFormat" => {
                    if let (Some(last), Some(format)) = (formats.last_mut(), e.attr("ss:Format")) {
                        last.1 = named_format(&format).to_string();
                    }
                }
                "Table" => {
                    tables += 1;
                    let of = |id: &str| formats.iter().find(|f| f.0 == id).map(|f| f.1.clone());
                    out.default_format = of("Default").unwrap_or(out.default_format);
                }
                "Row" => {
                    row = index("ss:Index").map_or(next_row, |i| i.max(1) - 1);
                    next_row = row + 1 + index("ss:Span").unwrap_or(0);
                    next_col = 0;
                    row_style = e.attr("ss:StyleID").map(|s| s.into_owned());
                }
                "Cell" => {
                    let col = index("ss:Index").map_or(next_col, |i| i.max(1) - 1);
                    let (across, down) = (index("ss:MergeAcross").unwrap_or(0), index("ss:MergeDown").unwrap_or(0));
                    next_col = col + 1 + across;
                    if across + down > 0 {
                        out.merges.push(CellRange { r0: row as u32, c0: col as u32, r1: (row + down) as u32, c1: (col + across) as u32 });
                    }
                    let style = e.attr("ss:StyleID").map(|s| s.into_owned()).or_else(|| row_style.clone());
                    let format = style.and_then(|id| formats.iter().find(|f| f.0 == id).map(|f| f.1.clone())).unwrap_or_else(|| out.default_format.clone());
                    out.cells.push(Found { row, col, value: LocalValue::Empty, format });
                }
                "Data" => {
                    let kind = e.attr("ss:Type")?.into_owned();
                    let inner = plain_text(e.inner(text));
                    out.cells.last_mut()?.value = match kind.as_str() {
                        "Number" => LocalValue::Number(inner.trim().parse().ok()?),
                        "DateTime" => LocalValue::Number(serial(inner.trim())?),
                        "Boolean" => LocalValue::Bool(inner.trim() == "1"),
                        "Error" => LocalValue::Error(inner.trim().to_string()),
                        _ => LocalValue::Text(inner),
                    };
                }
                _ => {}
            }
        }
        (tables == 1).then_some(out)
    }
}

/// The text of a cell, whose formats inside it are elements.
fn plain_text(inner: &str) -> String {
    let mut out = String::with_capacity(inner.len());
    let mut rest = inner;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        rest = rest[at..].find('>').map_or("", |end| &rest[at + end + 1..]);
    }
    out.push_str(rest);
    xml::unescape(&out).replace("\r\n", "\n")
}

/// `2025-03-15T12:00:00.000` as a number. Excel believes that 1900 was a leap year.
fn serial(text: &str) -> Option<f64> {
    use chrono::{NaiveDate, NaiveTime, Timelike};
    let (date, time) = text.split_once('T')?;
    let time = NaiveTime::parse_from_str(time, "%H:%M:%S%.f").ok()?;
    let part = (f64::from(time.num_seconds_from_midnight()) + f64::from(time.nanosecond()) / 1e9) / 86_400.0;
    if date == "1900-02-29" {
        return Some(60.0 + part);
    }
    let days = (NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()? - NaiveDate::from_ymd_opt(1899, 12, 31)?).num_days() as f64;
    Some(if days >= 60.0 { days + 1.0 } else { days } + part)
}

/// Reads the `XML Spreadsheet` of the clipboard. Excel writes it at this moment.
#[cfg(windows)]
pub fn clipboard_spreadsheet() -> Option<String> {
    use windows::core::w;
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    unsafe {
        let format = RegisterClipboardFormatW(w!("XML Spreadsheet"));
        IsClipboardFormatAvailable(format).ok()?;
        // Another program may be looking at it.
        (0..20).find(|_| {
            let open = OpenClipboard(None).is_ok();
            if !open {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            open
        })?;
        let read = || {
            let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
            let size = GlobalSize(memory);
            let start = GlobalLock(memory).cast::<u8>();
            if start.is_null() {
                return None;
            }
            let bytes = std::slice::from_raw_parts(start, size);
            let text = String::from_utf8(bytes.split(|b| *b == 0).next().unwrap_or_default().to_vec()).ok();
            let _ = GlobalUnlock(memory);
            text
        };
        let text = read();
        let _ = CloseClipboard();
        text
    }
}

#[cfg(not(windows))]
pub fn clipboard_spreadsheet() -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_of_a_table_are_read_the_same_way() {
        let us = Writing { decimal: '.', thousands: ',', month_first: true };
        let values = |windows: Writing, texts: &[&str]| -> Vec<Option<f64>> {
            let cells = |writing| vec![texts.iter().map(|t| ExtCell::from_text(t.to_string(), writing)).collect::<Vec<_>>()];
            let table = read(windows, |writing| HtmlTable { cells: cells(writing), merges: Vec::new() });
            table.cells[0].iter().map(|c| if let LocalValue::Number(n) = c.value { Some(n) } else { None }).collect()
        };
        assert_eq!(values(us, &["1,234", "1,234.5"]), [Some(1234.0), Some(1234.5)]);
        assert_eq!(values(us, &["1,234"]), [Some(1234.0)]);
        assert_eq!(values(us, &["1,234", "1,5"]), [Some(1.234), Some(1.5)]);
        assert_eq!(values(us, &["1,234.5", "1.234,5"]), [Some(1234.5), None]);
        assert_eq!(values(us, &["1,234.5", "05/03/2025", "15/03/2025"]), [Some(1234.5), Some(45721.0), Some(45731.0)]);
        assert_eq!(values(Writing::SPAIN, &["1,234", "1,234.5"]), [Some(1.234), None]);
    }

    #[test]
    fn formats_go_to_css_and_come_back() {
        for format in ["0.00 \"€\"", "#,##0.00;[Red]-#,##0.00", "@", "dd/mm/yyyy h:mm", "\"it's <b>\"0", "\"\\\"0"] {
            let css = format_to_css(format);
            assert_eq!(format_from_css(css.strip_prefix("mso-number-format:").unwrap()), format, "{css}");
        }
    }
}
