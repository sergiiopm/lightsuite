//! What a cell shows: a value with an Excel format code.
//!
//! IronCalc has a formatter, but it fails with much of what workbooks bring: any code with a
//! language (`[$-C0A]d" de "mmmm`) gives `#VALUE!`, and the currency of `#,##0.00\ [$€-C0A]` is
//! put before the number. This one is checked against 1,700 cells written down from Excel
//! (`tests/corpus/number-formats.json`, made by `tools/excel-qa display`).

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::Mutex;

use crate::engine::types::{DateOrder, Region};

/// The marks of numbers and dates, and the language of the names of months and days.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Regional {
    pub decimal: char,
    pub thousands: char,
    pub language: Language,
    pub order: DateOrder,
    pub date_separator: char,
    /// The short date of Windows, when it is not the usual one of its order.
    pub date: Option<&'static str>,
    /// The language of the functions: that of errors and booleans.
    pub words: Language,
    /// Of the built-in formats of currency.
    pub currency: &'static str,
    pub currency_before: bool,
}

pub const ES: Regional = Regional { decimal: ',', thousands: '.', language: Language::Es, order: DateOrder::Dmy, date_separator: '/', date: None, words: Language::Es, currency: "€", currency_before: false };
#[cfg(test)]
pub const EN: Regional = Regional { decimal: '.', thousands: ',', language: Language::En, order: DateOrder::Mdy, date_separator: '/', date: None, words: Language::En, currency: "$", currency_before: true };

thread_local! {
    /// The one in use. Everything that shows a value does it in the thread of the engine.
    static REGION: Cell<Regional> = const { Cell::new(ES) };
}

pub fn region() -> Regional {
    REGION.get()
}

pub fn set_region(new: Regional) {
    REGION.set(new);
    LAST.with_borrow_mut(Vec::clear);
}

/// The codes that the engine has for the built-in formats 14 and 22. The file says only their
/// number: each system shows them with its own short date.
pub const SHORT_DATE: &str = "mm-dd-yy";
pub const SHORT_DATE_TIME: &str = "m/d/yy h:mm";
/// The one that the engine has for the built-in format 8, with the currency of the system.
pub const CURRENCY_RED: &str = "$#,##0.00_);[Red]($#,##0.00)";

/// Texts of a region. Only a few are ever used, and they are kept, so that a region can be copied.
fn kept(text: String) -> Option<&'static str> {
    static KNOWN: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());
    let mut known = KNOWN.lock().ok()?;
    if let Some(found) = known.iter().find(|one| **one == text) {
        return Some(found);
    }
    let text: &'static str = Box::leak(text.into_boxed_str());
    known.push(text);
    Some(text)
}

/// A date pattern of Windows as a format code, or `None` when it is not one.
fn own_date(pattern: &str) -> Option<&'static str> {
    let code = pattern.replace('\'', "\"").to_lowercase();
    let mut inside = false;
    let letters: String = code.chars().filter(|c| { inside ^= *c == '"'; !inside && c.is_alphabetic() }).collect();
    if code.len() > 40 || code.contains(';') || !['d', 'm', 'y'].iter().all(|c| letters.contains(*c)) || letters.contains(|c| !"dmy".contains(c)) {
        return None;
    }
    kept(code)
}

impl Regional {
    /// `None` when its numbers could not be read again.
    pub fn of(region: &Region) -> Option<Regional> {
        let only = |text: &str| text.chars().next().filter(|c| !c.is_ascii_alphanumeric() && *c != '-' && *c != '+');
        let (decimal, thousands) = (only(&region.decimal)?, only(&region.thousands)?);
        let date_separator = region.date_separator.chars().next().filter(|c| !c.is_alphanumeric())?;
        let words = if region.functions.as_deref() == Some("en") { Language::En } else { Language::Es };
        let language = region.language.as_deref().map_or(Language::Es, Language::from_tag);
        let date = region.short_date.as_deref().and_then(own_date);
        let (currency, currency_before) = match &region.currency {
            None => (ES.currency, ES.currency_before),
            // One that a format could not hold does not spoil the rest.
            Some(c) if c.symbol.is_empty() || c.symbol.len() > 12 || c.symbol.contains(|x: char| x.is_ascii_digit() || "\";\\".contains(x)) => (ES.currency, ES.currency_before),
            Some(c) => (kept(c.symbol.clone())?, c.before),
        };
        (decimal != thousands).then_some(Regional { decimal, thousands, language, order: region.date_order, date_separator, date, words, currency, currency_before })
    }

    /// The same with other marks, for a file whose numbers are written in one way whatever the region.
    pub fn with_decimal(self, decimal: char) -> Regional {
        Regional { decimal, thousands: if decimal == '.' { ',' } else { '.' }, ..self }
    }

    fn short_date(&self) -> &'static str {
        if let Some(date) = self.date {
            return date;
        }
        match self.order {
            DateOrder::Dmy => "dd/mm/yyyy",
            DateOrder::Mdy => "m/d/yyyy",
            DateOrder::Ymd => "yyyy/mm/dd",
        }
    }

    /// The built-in formats 5 to 8 and 37 to 44, by the code that the engine has for them. With the
    /// currency before the number, a negative one goes between parentheses.
    fn own_number(&self, code: &str) -> Option<String> {
        let mark = format!("\"{}\"", self.currency);
        let blank: String = self.currency.chars().flat_map(|c| ['_', c]).collect();
        let (digits, red, money) = match code {
            "$#,##0_);($#,##0)" => ("#,##0", "", true),
            "$#,##0_);[Red]($#,##0)" => ("#,##0", "[Red]", true),
            "$#,##0.00_);($#,##0.00)" => ("#,##0.00", "", true),
            CURRENCY_RED => ("#,##0.00", "[Red]", true),
            "#,##0_);(#,##0)" => ("#,##0", "", false),
            "#,##0_);[Red](#,##0)" => ("#,##0", "[Red]", false),
            "#,##0.00_);(#,##0.00)" => ("#,##0.00", "", false),
            "#,##0.00_);[Red](#,##0.00)" => ("#,##0.00", "[Red]", false),
            _ => {
                let code = code.replace('\\', "");
                let (digits, dash, money) = match code.as_str() {
                    "_(* #,##0_);_(* (#,##0);_(* \"-\"_);_(@_)" => ("#,##0", "\"-\"", false),
                    "_(\"$\"* #,##0_);_(\"$\"* (#,##0);_(\"$\"* \"-\"_);_(@_)" => ("#,##0", "\"-\"", true),
                    "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)" => ("#,##0.00", "\"-\"??", false),
                    "_(\"$\"* #,##0.00_);_(\"$\"* (#,##0.00);_(\"$\"* \"-\"??_);_(@_)" => ("#,##0.00", "\"-\"??", true),
                    _ => return None,
                };
                return Some(match (self.currency_before, money) {
                    (true, true) => code.replace("\"$\"", &mark),
                    (true, false) => return None,
                    (false, _) => {
                        // The place of the currency is kept for the numbers that do not have it.
                        let after = if money { format!(" {mark}_-") } else { format!(" {blank}_-") };
                        format!("_-* {digits}{after};-* {digits}{after};_-* {dash}{after};_-@_-")
                    }
                });
            }
        };
        Some(match (self.currency_before, money) {
            (true, true) => format!("{mark}{digits}_);{red}({mark}{digits})"),
            (true, false) => return None,
            (false, true) => format!("{digits} {mark};{red}-{digits} {mark}"),
            (false, false) => format!("{digits} {blank};{red}-{digits} {blank}"),
        })
    }

    /// A format that depends on the system, as this one has it.
    fn own(&self, code: &str) -> Option<String> {
        match code {
            SHORT_DATE => Some(self.short_date().to_string()),
            SHORT_DATE_TIME => Some(format!("{} h:mm", self.short_date())),
            _ => self.own_number(code),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    Es,
    En,
    Fr,
    De,
    It,
    Pt,
    Ca,
}

struct Names {
    months: [&'static str; 12],
    short_months: [&'static str; 12],
    /// From Sunday.
    days: [&'static str; 7],
    short_days: [&'static str; 7],
}

impl Language {
    /// From the name of a locale, such as `en-US`.
    fn from_tag(tag: &str) -> Language {
        match tag.split('-').next().unwrap_or_default() {
            "es" => Language::Es,
            "fr" => Language::Fr,
            "de" => Language::De,
            "it" => Language::It,
            "pt" => Language::Pt,
            "ca" => Language::Ca,
            _ => Language::En,
        }
    }

    /// From a Windows language number, such as `C0A` in `[$-C0A]`.
    fn from_lcid(code: &str) -> Option<Language> {
        let id = u32::from_str_radix(code, 16).ok()?;
        Some(match id & 0x3ff {
            0x0a => Language::Es,
            0x09 => Language::En,
            0x0c => Language::Fr,
            0x07 => Language::De,
            0x10 => Language::It,
            0x16 => Language::Pt,
            0x03 => Language::Ca,
            _ => return None,
        })
    }

    #[rustfmt::skip]
    fn names(self) -> Names {
        match self {
            Language::Es => Names {
                months: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
                short_months: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
                days: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
                short_days: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
            },
            Language::En => Names {
                months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
                short_months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
                days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
                short_days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
            },
            Language::Fr => Names {
                months: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
                short_months: ["janv", "févr", "mars", "avr", "mai", "juin", "juil", "août", "sept", "oct", "nov", "déc"],
                days: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
                short_days: ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"],
            },
            Language::De => Names {
                months: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
                short_months: ["Jan", "Feb", "Mrz", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
                days: ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"],
                short_days: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"],
            },
            Language::It => Names {
                months: ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
                short_months: ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"],
                days: ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"],
                short_days: ["dom", "lun", "mar", "mer", "gio", "ven", "sab"],
            },
            Language::Pt => Names {
                months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
                short_months: ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
                days: ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"],
                short_days: ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"],
            },
            Language::Ca => Names {
                months: ["gener", "febrer", "març", "abril", "maig", "juny", "juliol", "agost", "setembre", "octubre", "novembre", "desembre"],
                short_months: ["gen", "febr", "març", "abr", "maig", "juny", "jul", "ag", "set", "oct", "nov", "des"],
                days: ["diumenge", "dilluns", "dimarts", "dimecres", "dijous", "divendres", "dissabte"],
                short_days: ["dg", "dl", "dt", "dc", "dj", "dv", "ds"],
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Text(String),
    /// `0`, `#` or `?`.
    Digit(char),
    Point,
    /// Between digits, or after them to divide by a thousand.
    Comma,
    Percent,
    /// `E+` (true) or `E-`.
    Exponent(bool),
    Slash,
    General,
    /// The text of the cell: `@`.
    Content,
    Year(usize),
    /// Month, or minutes once it is known.
    Month(usize),
    Minute(usize),
    Day(usize),
    Hour(usize),
    Second(usize),
    /// `.00` after the seconds.
    Fraction(usize),
    /// `[h]`, `[mm]`, `[s]`.
    Elapsed(char, usize),
    /// `AM/PM`, or `A/P` (true).
    HalfDay(bool),
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Compare {
    Lt,
    Le,
    Gt,
    Ge,
    Eq,
    Ne,
}

#[derive(Debug, Clone, Default)]
struct Section {
    tokens: Vec<Token>,
    color: Option<&'static str>,
    condition: Option<(Compare, f64)>,
    language: Option<Language>,
    is_date: bool,
}

/// A format code ready to use.
#[derive(Debug)]
pub struct Format {
    /// For numbers.
    sections: Vec<Section>,
    /// For texts, when the code has it.
    text: Option<Section>,
}

fn holds((compare, limit): (Compare, f64), value: f64) -> bool {
    match compare {
        Compare::Lt => value < limit,
        Compare::Le => value <= limit,
        Compare::Gt => value > limit,
        Compare::Ge => value >= limit,
        Compare::Eq => value == limit,
        Compare::Ne => value != limit,
    }
}

/// Names of colours and Excel's palette of 56.
fn color(name: &str) -> Option<&'static str> {
    const NAMED: [(&str, &str); 8] = [
        ("black", "#000000"),
        ("white", "#ffffff"),
        ("red", "#ff0000"),
        ("green", "#00ff00"),
        ("blue", "#0000ff"),
        ("yellow", "#ffff00"),
        ("magenta", "#ff00ff"),
        ("cyan", "#00ffff"),
    ];
    if let Some((_, code)) = NAMED.iter().find(|(n, _)| *n == name) {
        return Some(code);
    }
    let index: usize = name.strip_prefix("color")?.trim().parse().ok()?;
    super::display::EXCEL_PALETTE.get(index.checked_sub(1)?).copied()
}

fn condition(text: &str) -> Option<(Compare, f64)> {
    let (compare, rest) = [("<=", Compare::Le), (">=", Compare::Ge), ("<>", Compare::Ne), ("<", Compare::Lt), (">", Compare::Gt), ("=", Compare::Eq)]
        .iter()
        .find_map(|(sign, compare)| Some((*compare, text.strip_prefix(sign)?)))?;
    Some((compare, rest.trim().parse().ok()?))
}

/// The parts of a code between the `;` that are not in a text.
fn split(code: &str) -> Vec<&str> {
    let (mut parts, mut start, mut quoted, mut skip) = (Vec::new(), 0, false, false);
    for (i, c) in code.char_indices() {
        if skip {
            skip = false;
            continue;
        }
        match c {
            '"' => quoted = !quoted,
            '\\' | '_' | '*' if !quoted => skip = true,
            ';' if !quoted => {
                parts.push(&code[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&code[start..]);
    parts
}

impl Section {
    fn parse(code: &str, regional: Regional) -> Section {
        let mut section = Section::default();
        let chars: Vec<char> = code.chars().collect();
        let mut i = 0;
        let run = |from: usize| {
            let c = chars[from].to_ascii_lowercase();
            chars[from..].iter().take_while(|x| x.to_ascii_lowercase() == c).count()
        };
        let follows = |from: usize, what: &str| what.chars().enumerate().all(|(k, w)| chars.get(from + k).is_some_and(|c| c.eq_ignore_ascii_case(&w)));
        while i < chars.len() {
            let c = chars[i];
            let mut text = |s: &str| match section.tokens.last_mut() {
                Some(Token::Text(last)) => last.push_str(s),
                _ => section.tokens.push(Token::Text(s.to_string())),
            };
            match c {
                '"' => {
                    let end = chars[i + 1..].iter().position(|x| *x == '"').map_or(chars.len(), |p| i + 1 + p);
                    text(&chars[i + 1..end].iter().collect::<String>());
                    i = end + 1;
                    continue;
                }
                '\\' => {
                    if let Some(next) = chars.get(i + 1) {
                        text(&next.to_string());
                    }
                    i += 2;
                    continue;
                }
                // The width of a character. The one to fill the cell with is not repeated.
                '_' | '*' => {
                    if c == '_' {
                        text(" ");
                    }
                    i += 2;
                    continue;
                }
                '[' => {
                    let end = chars[i..].iter().position(|x| *x == ']').map_or(chars.len(), |p| i + p);
                    let inside: String = chars[i + 1..end].iter().collect();
                    i = end + 1;
                    let lower = inside.to_ascii_lowercase();
                    if let Some(rest) = inside.strip_prefix('$') {
                        let (symbol, code) = rest.split_once('-').unwrap_or((rest, ""));
                        if !symbol.is_empty() {
                            text(symbol);
                        }
                        let system = match (code.to_ascii_uppercase().as_str(), regional.language) {
                            // The long date and the time as this system writes them.
                            ("F800", Language::Es) => Some("dddd, d\" de \"mmmm\" de \"yyyy"),
                            ("F800", Language::En) => Some("dddd, mmmm d, yyyy"),
                            ("F400", Language::Es) => Some("h:mm:ss"),
                            _ => None,
                        };
                        if let Some(code) = system {
                            return Section { color: section.color, condition: section.condition, ..Section::parse(code, regional) };
                        }
                        section.language = section.language.or(Language::from_lcid(code));
                    } else if let Some(found) = condition(&inside) {
                        section.condition = Some(found);
                    } else if let Some(found) = color(&lower) {
                        section.color = Some(found);
                    } else if let Some(first) = lower.chars().next().filter(|f| "hms".contains(*f) && lower.chars().all(|x| x == *f)) {
                        section.tokens.push(Token::Elapsed(first, lower.len()));
                    }
                    continue;
                }
                '0' | '#' | '?' => section.tokens.push(Token::Digit(c)),
                '.' => {
                    let zeros = chars[i + 1..].iter().take_while(|x| **x == '0').count();
                    let after_seconds = section.tokens.iter().rev().find(|t| !matches!(t, Token::Text(_)));
                    if zeros > 0 && matches!(after_seconds, Some(Token::Second(_) | Token::Elapsed('s', _))) {
                        section.tokens.push(Token::Fraction(zeros));
                        i += zeros;
                    } else {
                        section.tokens.push(Token::Point);
                    }
                }
                ',' => section.tokens.push(Token::Comma),
                '%' => section.tokens.push(Token::Percent),
                '/' => section.tokens.push(Token::Slash),
                '@' => section.tokens.push(Token::Content),
                'E' | 'e' if matches!(chars.get(i + 1), Some('+' | '-')) => {
                    section.tokens.push(Token::Exponent(chars[i + 1] == '+'));
                    i += 1;
                }
                'G' | 'g' if follows(i, "general") => {
                    section.tokens.push(Token::General);
                    i += 6;
                }
                'A' | 'a' if follows(i, "am/pm") => {
                    section.tokens.push(Token::HalfDay(false));
                    i += 4;
                }
                'A' | 'a' if follows(i, "a/p") => {
                    section.tokens.push(Token::HalfDay(true));
                    i += 2;
                }
                'y' | 'Y' | 'm' | 'M' | 'd' | 'D' | 'h' | 'H' | 's' | 'S' | 'e' | 'E' => {
                    let n = run(i);
                    section.tokens.push(match c.to_ascii_lowercase() {
                        'y' => Token::Year(n),
                        'e' => Token::Year(4),
                        'm' => Token::Month(n),
                        'd' => Token::Day(n),
                        'h' => Token::Hour(n),
                        _ => Token::Second(n),
                    });
                    i += n - 1;
                }
                _ => text(&c.to_string()),
            }
            i += 1;
        }
        section.settle(regional);
        section
    }

    /// Tells minutes from months, and dates from numbers.
    fn settle(&mut self, regional: Regional) {
        use Token as T;
        self.is_date = self.tokens.iter().any(|t| matches!(t, T::Year(_) | T::Month(_) | T::Day(_) | T::Hour(_) | T::Second(_) | T::Elapsed(..) | T::HalfDay(_)));
        if !self.is_date {
            return;
        }
        let clock = |t: &&Token| !matches!(t, T::Text(_) | T::Slash | T::Point | T::Comma);
        for i in 0..self.tokens.len() {
            let T::Month(n) = self.tokens[i] else { continue };
            let before = self.tokens[..i].iter().rev().find(clock);
            let after = self.tokens[i + 1..].iter().find(clock);
            if n <= 2 && (matches!(before, Some(T::Hour(_) | T::Elapsed('h', _))) || matches!(after, Some(T::Second(_) | T::Elapsed('s', _)))) {
                self.tokens[i] = T::Minute(n);
            }
        }
        for token in &mut self.tokens {
            let sign = match token {
                // The mark of the system, unless it is written as a text.
                T::Slash => &regional.date_separator.to_string(),
                T::Point => ".",
                T::Comma => ",",
                T::Percent => "%",
                T::Digit(c) => &c.to_string(),
                _ => continue,
            };
            *token = T::Text(sign.to_string());
        }
    }
}

impl Format {
    pub fn parse(code: &str, regional: Regional) -> Format {
        let own = regional.own(code);
        let parts = split(own.as_deref().unwrap_or(code));
        let mut sections: Vec<Section> = parts.iter().map(|p| Section::parse(p, regional)).collect();
        let is_text = |s: &Section| s.tokens.contains(&Token::Content);
        let text = if sections.len() >= 4 || sections.last().is_some_and(is_text) { sections.pop() } else { None };
        sections.truncate(3);
        Format { sections, text }
    }

    /// What a text shows. `None` when the format does not change it.
    pub fn text(&self, value: &str) -> Option<(String, Option<&'static str>)> {
        let section = self.text.as_ref()?;
        let mut out = String::new();
        for token in &section.tokens {
            match token {
                Token::Text(t) => out.push_str(t),
                Token::Content => out.push_str(value),
                _ => {}
            }
        }
        Some((out, section.color))
    }

    /// The section for a number, and whether the minus sign has to be written.
    fn section(&self, value: f64) -> Option<(&Section, bool)> {
        let all = &self.sections;
        let negative = value < 0.0;
        if all.iter().all(|s| s.condition.is_none()) {
            return match all.len() {
                0 => None,
                1 => Some((&all[0], negative)),
                2 => Some((&all[usize::from(negative)], false)),
                _ => Some((&all[if negative { 1 } else if value == 0.0 { 2 } else { 0 }], false)),
            };
        }
        for (i, section) in all.iter().enumerate() {
            let last = i + 1 == all.len();
            // The usual limit of a section that has none.
            let condition = section.condition.or(match i {
                0 if all.len() > 2 => Some((Compare::Gt, 0.0)),
                0 => Some((Compare::Ge, 0.0)),
                1 if !last => Some((Compare::Lt, 0.0)),
                _ => None,
            });
            if condition.is_none_or(|c| holds(c, value)) {
                // A section only for negative numbers writes its own sign.
                let own = |c: Option<(Compare, f64)>| matches!(c, Some((Compare::Lt | Compare::Le, limit)) if limit <= 0.0);
                let signed = own(condition) || (all.len() == 2 && i == 1 && own(all[0].condition));
                return Some((section, negative && !signed));
            }
        }
        None
    }

    /// What a number shows, and in what colour when the format has one.
    pub fn number(&self, value: f64, regional: Regional) -> (String, Option<&'static str>) {
        let sign = |minus: bool, text: String| if minus { format!("-{text}") } else { text };
        let Some((section, minus)) = self.section(value) else {
            return (general(value, regional), None);
        };
        if section.is_date {
            return (date(section, value, regional), section.color);
        }
        let mut digits = Digits::of(value.abs());
        let text = if section.tokens.iter().any(|t| matches!(t, Token::Digit(_))) {
            let has = |t: fn(&Token) -> bool| section.tokens.iter().any(t);
            if has(|t| matches!(t, Token::Exponent(_))) {
                exponential(section, digits, regional)
            } else if let Some(text) = has(|t| matches!(t, Token::Slash)).then(|| fraction(section, value.abs(), regional)).flatten() {
                text
            } else {
                let (text, zero) = decimal(section, &mut digits, regional);
                return (sign(minus && !zero, text), section.color);
            }
        } else {
            let mut out = String::new();
            for token in &section.tokens {
                literal(token, value, regional, &mut out);
            }
            out
        };
        (sign(minus, text), section.color)
    }
}

/// A token that does not depend on the digits.
fn literal(token: &Token, value: f64, regional: Regional, out: &mut String) {
    match token {
        Token::Text(t) => out.push_str(t),
        Token::General | Token::Content => out.push_str(&general(value.abs(), regional)),
        Token::Percent => out.push('%'),
        Token::Slash => out.push('/'),
        Token::Point => out.push(regional.decimal),
        _ => {}
    }
}

/// The 15 digits that Excel keeps: `0.d1d2d3… x 10^exponent`.
#[derive(Debug, Clone)]
struct Digits {
    digits: Vec<u8>,
    exponent: i32,
}

impl Digits {
    fn of(value: f64) -> Digits {
        if value == 0.0 || !value.is_finite() {
            return Digits { digits: Vec::new(), exponent: 0 };
        }
        let text = format!("{value:.14e}");
        let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
        let digits: Vec<u8> = mantissa.bytes().filter(u8::is_ascii_digit).map(|b| b - b'0').collect();
        let mut out = Digits { digits, exponent: exponent.parse::<i32>().unwrap_or(0) + 1 };
        out.trim();
        out
    }

    fn trim(&mut self) {
        while self.digits.last() == Some(&0) {
            self.digits.pop();
        }
        if self.digits.is_empty() {
            self.exponent = 0;
        }
    }

    fn is_zero(&self) -> bool {
        self.digits.is_empty()
    }

    /// Rounds to some decimals, halves up.
    fn round(&mut self, decimals: i32) {
        let keep = self.exponent + decimals;
        if keep < 0 {
            self.digits.clear();
        } else if let Some(next) = self.digits.get(keep as usize).copied() {
            self.digits.truncate(keep as usize);
            if next >= 5 {
                let mut i = self.digits.len();
                loop {
                    if i == 0 {
                        self.digits.insert(0, 1);
                        self.exponent += 1;
                        break;
                    }
                    i -= 1;
                    if self.digits[i] < 9 {
                        self.digits[i] += 1;
                        break;
                    }
                    self.digits[i] = 0;
                }
            }
        }
        self.trim();
    }

    /// The digit of `10^power`.
    fn at(&self, power: i32) -> u8 {
        usize::try_from(self.exponent - 1 - power).ok().and_then(|i| self.digits.get(i)).copied().unwrap_or(0)
    }

    /// Digits before the point.
    fn whole(&self) -> i32 {
        if self.is_zero() { 0 } else { self.exponent.max(0) }
    }
}

fn digit(d: u8) -> char {
    char::from(b'0' + d)
}

/// `General`: as many digits as fit in 11 characters.
pub fn general(value: f64, regional: Regional) -> String {
    let mut digits = Digits::of(value.abs());
    if digits.is_zero() {
        return "0".to_string();
    }
    let mut text = String::new();
    if value < 0.0 {
        text.push('-');
    }
    let mut fixed = digits.clone();
    fixed.round(if fixed.exponent > 0 { (10 - fixed.exponent).max(0) } else { 9 });
    // Very small ones only when nothing is lost.
    let small = digits.exponent < -3;
    if fixed.whole() <= 11 && (!small || fixed.digits == digits.digits) {
        plain(&fixed, regional, &mut text);
        return text;
    }
    let long = !(-99..=99).contains(&(digits.exponent - 1));
    digits.round(if long { 4 } else { 5 } + 1 - digits.exponent);
    let exponent = digits.exponent - 1;
    digits.exponent = 1;
    plain(&digits, regional, &mut text);
    text.push_str(&format!("E{}{:02}", if exponent < 0 { '-' } else { '+' }, exponent.abs()));
    text
}

/// Every digit there is.
/// A number as a formula makes a text of it, with all its digits and not only the ones that fit in a cell.
pub fn as_text(value: f64, regional: Regional) -> String {
    let digits = Digits::of(value.abs());
    if digits.is_zero() || !(-8..=20).contains(&digits.exponent) {
        return general(value, regional);
    }
    let mut text = String::from(if value < 0.0 { "-" } else { "" });
    plain(&digits, regional, &mut text);
    text
}

fn plain(digits: &Digits, regional: Regional, out: &mut String) {
    if digits.whole() == 0 {
        out.push('0');
    }
    for power in (0..digits.whole()).rev() {
        out.push(digit(digits.at(power)));
    }
    let decimals = digits.digits.len() as i32 - digits.exponent;
    if decimals > 0 {
        out.push(regional.decimal);
        for i in 1..=decimals {
            out.push(digit(digits.at(-i)));
        }
    }
}

/// Writes the digits before the point in some tokens. The first place takes what does not fit.
fn write_whole(tokens: &[Token], digits: &Digits, grouped: bool, regional: Regional, value: f64, out: &mut String) {
    let places = tokens.iter().filter(|t| matches!(t, Token::Digit(_))).count() as i32;
    let mut place = places;
    let push = |power: i32, kind: char, out: &mut String| {
        let there = power < digits.whole();
        if !there && kind == '#' {
            return;
        }
        out.push(if there || kind == '0' { digit(digits.at(power)) } else { ' ' });
        if grouped && power > 0 && power % 3 == 0 {
            out.push(if there || kind == '0' { regional.thousands } else { ' ' });
        }
    };
    for token in tokens {
        let Token::Digit(kind) = token else {
            literal(token, value, regional, out);
            continue;
        };
        if place == places {
            for power in (place..digits.whole()).rev() {
                push(power, '0', out);
            }
        }
        place -= 1;
        push(place, *kind, out);
    }
}

/// Writes the digits after the point.
fn write_decimals(tokens: &[Token], digits: &Digits, regional: Regional, value: f64, out: &mut String) {
    let last = digits.digits.len() as i32 - digits.exponent;
    let mut place = 0;
    for token in tokens {
        let Token::Digit(kind) = token else {
            literal(token, value, regional, out);
            continue;
        };
        place += 1;
        match kind {
            _ if place <= last || *kind == '0' => out.push(digit(digits.at(-place))),
            '?' => out.push(' '),
            _ => {}
        }
    }
}

/// Where the point is, or where the digits end.
fn point(tokens: &[Token]) -> usize {
    tokens.iter().position(|t| matches!(t, Token::Point)).unwrap_or(tokens.len())
}

/// `#,##0.00`, `0%`, `0.0,"k"`… and whether every digit is a zero.
fn decimal(section: &Section, digits: &mut Digits, regional: Regional) -> (String, bool) {
    let tokens = &section.tokens;
    let is_digit = |t: &Token| matches!(t, Token::Digit(_));
    let split = point(tokens);
    let last_digit = tokens.iter().rposition(is_digit).unwrap_or(0);
    let last_whole = tokens[..split].iter().rposition(is_digit);
    let mut thousands = 0;
    let mut grouped = false;
    for (i, _) in tokens.iter().enumerate().filter(|(_, t)| matches!(t, Token::Comma)) {
        if i > last_digit || (i < split && last_whole.is_some_and(|l| i > l)) {
            thousands += 1;
        } else if i < split && tokens[..i].iter().any(is_digit) {
            grouped = true;
        }
    }
    let percent = tokens.iter().filter(|t| matches!(t, Token::Percent)).count() as i32;
    if !digits.is_zero() {
        digits.exponent += 2 * percent - 3 * thousands;
    }
    let places = tokens[split..].iter().filter(|t| is_digit(t)).count() as i32;
    digits.round(places);
    let mut out = String::new();
    write_whole(&tokens[..split], digits, grouped, regional, 0.0, &mut out);
    if split < tokens.len() {
        out.push(regional.decimal);
        write_decimals(&tokens[split + 1..], digits, regional, 0.0, &mut out);
    }
    (out, digits.is_zero())
}

/// `0.00E+00`, and `##0.0E+0`, whose exponents go in steps of three.
fn exponential(section: &Section, mut digits: Digits, regional: Regional) -> String {
    let tokens = &section.tokens;
    let at = tokens.iter().position(|t| matches!(t, Token::Exponent(_))).unwrap_or(tokens.len());
    let (mantissa, rest) = tokens.split_at(at);
    let count = |tokens: &[Token]| tokens.iter().filter(|t| matches!(t, Token::Digit(_))).count() as i32;
    let split = point(mantissa);
    let step = count(&mantissa[..split]).max(1);
    let decimals = count(&mantissa[split..]);
    let mut exponent = 0;
    if !digits.is_zero() {
        // Rounding can add a digit, and with it a step.
        for _ in 0..2 {
            let all = digits.exponent + exponent;
            exponent = (all - 1).div_euclid(step) * step;
            digits.exponent = all - exponent;
            digits.round(decimals);
        }
    }
    let mut out = String::new();
    let zeros: Vec<Token>;
    let mut whole = &mantissa[..split];
    if digits.is_zero() {
        zeros = whole.iter().map(|t| if matches!(t, Token::Digit(_)) { Token::Digit('0') } else { t.clone() }).collect();
        whole = &zeros;
    }
    write_whole(whole, &digits, false, regional, 0.0, &mut out);
    if split < mantissa.len() {
        out.push(regional.decimal);
        write_decimals(&mantissa[split + 1..], &digits, regional, 0.0, &mut out);
    }
    out.push('E');
    if exponent < 0 {
        out.push('-');
    } else if rest.first() == Some(&Token::Exponent(true)) {
        out.push('+');
    }
    write_whole(&rest[1..], &Digits::of(f64::from(exponent.abs())), false, regional, 0.0, &mut out);
    out
}

/// `# ?/?`, `?/8`… `None` when the slash does not divide anything.
fn fraction(section: &Section, value: f64, regional: Regional) -> Option<String> {
    let tokens = &section.tokens;
    let slash = tokens.iter().position(|t| matches!(t, Token::Slash))?;
    let is_digit = |t: &Token| matches!(t, Token::Digit(_));
    let start = slash - tokens[..slash].iter().rev().take_while(|t| is_digit(t)).count();
    let top = slash - start;
    // Either places, or a fixed number, which comes as a text and zeros.
    let mut end = slash + 1;
    let mut fixed = String::new();
    while let Some(token) = tokens.get(end) {
        match token {
            Token::Digit('0') if !fixed.is_empty() => fixed.push('0'),
            Token::Digit(_) if fixed.is_empty() => {}
            Token::Text(t) if end == slash + 1 && t.starts_with(|c: char| c.is_ascii_digit()) => fixed.push_str(t),
            _ => break,
        }
        end += 1;
    }
    let after = fixed.trim_start_matches(|c: char| c.is_ascii_digit()).to_string();
    fixed.truncate(fixed.len() - after.len());
    let bottom = if fixed.is_empty() { end - slash - 1 } else { fixed.len() };
    if top == 0 || bottom == 0 {
        return None;
    }
    // `0/0` shows a zero that `?/?` leaves in blank.
    let zeros = matches!(tokens[slash - 1], Token::Digit('0'));
    let whole_places = tokens[..start].iter().any(is_digit);
    let mut whole = if whole_places { value.floor() } else { 0.0 };
    let part = value - whole;
    let (mut above, below) = match fixed.parse::<u32>() {
        Ok(below) if below > 0 => ((part * f64::from(below) + 1e-9).round(), below),
        _ => nearest(part, 10u32.pow(bottom.min(4) as u32) - 1),
    };
    if whole_places && above >= f64::from(below) {
        whole += 1.0;
        above = 0.0;
    }
    let mut out = String::new();
    let mut whole_digits = Digits::of(whole);
    whole_digits.round(0);
    if zeros && whole == 0.0 {
        // Nothing before it.
    } else if whole_places && whole == 0.0 && above == 0.0 {
        // The only zero there is to see.
        let last = tokens[..start].iter().rposition(is_digit)?;
        let mut shown = tokens[..start].to_vec();
        shown[last] = Token::Digit('0');
        write_whole(&shown, &whole_digits, false, regional, 0.0, &mut out);
    } else {
        write_whole(&tokens[..start], &whole_digits, false, regional, 0.0, &mut out);
    }
    if above == 0.0 && whole_places && !zeros {
        out.push_str(&" ".repeat(top + 1 + bottom));
    } else {
        let above = format!("{above}");
        out.push_str(&" ".repeat(top.saturating_sub(above.len())));
        out.push_str(&above);
        out.push('/');
        let below = below.to_string();
        out.push_str(&below);
        out.push_str(&" ".repeat(bottom.saturating_sub(below.len())));
    }
    out.push_str(&after);
    for token in &tokens[end..] {
        literal(token, 0.0, regional, &mut out);
    }
    Some(out)
}

/// A near fraction whose denominator is not over `limit`: the last one of the continued fraction.
/// It is not always the nearest, but it is the one that Excel shows, with the errors of its sums.
fn nearest(value: f64, limit: u32) -> (f64, u32) {
    let limit = f64::from(limit);
    let mut rest = value;
    let (mut above, mut below) = ((0.0, 1.0), (1.0, 0.0));
    loop {
        let whole = rest.floor();
        let next = (whole * above.1 + above.0, whole * below.1 + below.0);
        if next.1 > limit {
            break;
        }
        (above, below) = ((above.1, next.0), (below.1, next.1));
        if rest - whole < 5e-8 {
            break;
        }
        rest = 1.0 / (rest - whole);
    }
    (above.1, below.1 as u32)
}

/// Year, month, day and day of the week (0 is Sunday) of a day number. As in Excel, 1900 has a
/// 29 February and a day 0.
fn civil(day: i64) -> (i64, usize, i64, usize) {
    let week = (day + 6).rem_euclid(7) as usize;
    if day == 0 {
        return (1900, 1, 0, week);
    }
    if day == 60 {
        return (1900, 2, 29, week);
    }
    // Days since 1 March of the year 0.
    let z = day + i64::from(day < 60) + 693_899;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month as usize, doy - (153 * mp + 2) / 5 + 1, week)
}

/// The last day that Excel knows, 31 December 9999.
const LAST_DAY: f64 = 2_958_466.0;

fn date(section: &Section, value: f64, regional: Regional) -> String {
    use Token as T;
    let elapsed = section.tokens.iter().filter(|t| matches!(t, T::Elapsed(..))).count();
    let only_elapsed = elapsed == 1 && section.tokens.iter().all(|t| matches!(t, T::Elapsed(..) | T::Text(_)));
    if (value < 0.0 && !only_elapsed) || value.abs() >= LAST_DAY && elapsed == 0 {
        // As in a cell where it does not fit.
        return "########".to_string();
    }
    let places = section.tokens.iter().find_map(|t| if let T::Fraction(n) = t { Some(*n as u32) } else { None }).unwrap_or(0).min(9);
    let unit = 10i64.pow(places);
    // Rounded to what is shown of a second, in the 15 digits that Excel keeps.
    let kept: f64 = format!("{:.14e}", value.abs()).parse().unwrap_or(value.abs());
    let ticks = (kept * 86_400.0 * unit as f64).round() as i64;
    let seconds = ticks / unit;
    let (day, clock) = (seconds / 86_400, seconds % 86_400);
    let (year, month, day_of_month, week) = civil(day);
    let names = section.language.unwrap_or(regional.language).names();
    let half = section.tokens.iter().any(|t| matches!(t, T::HalfDay(_)));
    let hour = clock / 3600;
    let mut out = String::new();
    if value < 0.0 && seconds > 0 {
        out.push('-');
    }
    let padded = |n: i64, width: usize| format!("{n:0width$}");
    for token in &section.tokens {
        match token {
            T::Year(n) if *n <= 2 => out.push_str(&padded(year % 100, 2)),
            T::Year(_) => out.push_str(&padded(year, 4)),
            T::Month(n @ 1..=2) => out.push_str(&padded(month as i64, *n)),
            T::Month(3) => out.push_str(names.short_months[month - 1]),
            T::Month(5) => out.extend(names.months[month - 1].chars().next()),
            T::Month(_) => out.push_str(names.months[month - 1]),
            T::Day(n @ 1..=2) => out.push_str(&padded(day_of_month, *n)),
            T::Day(3) => out.push_str(names.short_days[week]),
            T::Day(_) => out.push_str(names.days[week]),
            T::Hour(n) => out.push_str(&padded(if half { (hour + 11) % 12 + 1 } else { hour }, (*n).min(2))),
            T::Minute(n) => out.push_str(&padded(clock / 60 % 60, (*n).min(2))),
            T::Second(n) => out.push_str(&padded(clock % 60, (*n).min(2))),
            T::Fraction(n) => {
                out.push(regional.decimal);
                out.push_str(&padded(ticks % unit, *n));
            }
            T::Elapsed('h', n) => out.push_str(&padded(seconds / 3600, *n)),
            T::Elapsed('m', n) => out.push_str(&padded(seconds / 60, *n)),
            T::Elapsed(_, n) => out.push_str(&padded(seconds, *n)),
            T::HalfDay(short) => out.push_str(match (hour < 12, short) {
                (true, false) => "AM",
                (false, false) => "PM",
                (true, true) => "A",
                (false, true) => "P",
            }),
            _ => literal(token, value, regional, &mut out),
        }
    }
    out
}

thread_local! {
    static LAST: RefCell<Vec<(String, Rc<Format>)>> = const { RefCell::new(Vec::new()) };
}

/// The format of a code. The last one is kept, because the cells of a column share theirs.
pub fn of(code: &str) -> Rc<Format> {
    LAST.with_borrow_mut(|last| {
        if let Some(i) = last.iter().position(|(known, _)| known == code) {
            return last[i].1.clone();
        }
        if last.len() == 16 {
            last.remove(0);
        }
        let format = Rc::new(Format::parse(code, region()));
        last.push((code.to_string(), format.clone()));
        format
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Everything that Excel showed in the file of the corpus.
    #[test]
    fn shows_what_excel_shows() {
        let file = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/corpus/number-formats.json")).unwrap();
        let file: serde_json::Value = serde_json::from_str(&file).unwrap();
        assert_eq!((&file["decimal"], &file["thousands"]), (&".".into(), &",".into()), "written down with English settings");
        let (mut cells, mut wrong) = (0, Vec::new());
        for line in file["formats"].as_array().unwrap() {
            let code = line["format"].as_str().unwrap();
            // The short names in Spanish depend on the version of Windows (`ene.`, `sá.`), and
            // Excel rounds to zero before choosing the section only in the other one.
            if code.starts_with("[$-C0A]mmm-") || code.starts_with("[$-C0A]ddd ") || code.starts_with("0;[<-5]") {
                continue;
            }
            let format = Format::parse(code, EN);
            let fills = code.contains("* ") || code.contains("*-");
            for cell in line["cells"].as_array().unwrap() {
                let (value, excel) = (cell[0].as_f64().unwrap(), cell[1].as_str().unwrap());
                let ours = format.number(value, EN).0;
                let same = if excel.starts_with("####") {
                    ours.starts_with("####")
                } else if fills {
                    let bare = |t: &str| t.replace([' ', '-'], "");
                    bare(&ours) == bare(excel)
                } else {
                    ours == excel
                };
                cells += 1;
                if !same {
                    wrong.push(format!("{code}  {value}: Excel {excel:?}, here {ours:?}"));
                }
            }
        }
        assert!(cells > 1600);
        assert!(wrong.is_empty(), "{} of {cells}\n{}", wrong.len(), wrong.join("\n"));
    }

    #[test]
    fn in_spanish() {
        for (value, code, shown) in [
            (9360.0, r"#,##0.00\ [$€-C0A]", "9.360,00 €"),
            (45000.0, "[$-F800]dddd, mmmm dd, yyyy", "miércoles, 15 de marzo de 2023"),
            (45000.0, "[$-C0A]d\" de \"mmmm\" de \"yyyy;@", "15 de marzo de 2023"),
            (45000.0, "[$-409]mmmm d, yyyy;@", "March 15, 2023"),
            (45000.0, "d-mmm-yy", "15-mar-23"),
            (45000.75, "[$-F400]h:mm:ss AM/PM", "18:00:00"),
            (1234.5, "_-* #,##0.00 \"€\"_-;-* #,##0.00 \"€\"_-;_-* \"-\"?? \"€\"_-;_-@_-", " 1.234,50 € "),
            (0.5, "mm:ss.0", "00:00,0"),
        ] {
            assert_eq!(Format::parse(code, ES).number(value, ES).0, shown, "{code}");
        }
    }

    #[test]
    fn follows_the_region() {
        let usa = Region { decimal: ".".into(), thousands: ",".into(), date_order: DateOrder::Mdy, date_separator: "/".into(), ..Region::default() };
        let german = Region { decimal: ",".into(), thousands: ".".into(), date_order: DateOrder::Dmy, date_separator: ".".into(), ..Region::default() };
        // The words of a language that is not here are the English ones.
        let finnish = Region { short_date: Some("d.M.yyyy".into()), language: Some("fi-FI".into()), ..german.clone() };
        let odd = Region { short_date: Some("tomorrow".into()), date_separator: "/".into(), ..german.clone() };
        let iso = Region { decimal: ".".into(), thousands: " ".into(), date_order: DateOrder::Ymd, date_separator: "-".into(), ..Region::default() };
        let day = 46115.75;
        for (region, code, shown) in [
            (None, SHORT_DATE, "03/04/2026"),
            (None, SHORT_DATE_TIME, "03/04/2026 18:00"),
            (Some(&usa), SHORT_DATE, "4/3/2026"),
            (Some(&usa), SHORT_DATE_TIME, "4/3/2026 18:00"),
            (Some(&german), SHORT_DATE, "03.04.2026"),
            (Some(&german), "d/m/yy", "3.4.26"),
            (Some(&german), r"d\/m", "3/4"),
            (Some(&iso), SHORT_DATE, "2026-04-03"),
            (Some(&iso), "#,##0.0", "46 115.8"),
            (Some(&finnish), SHORT_DATE, "3.4.2026"),
            (Some(&finnish), "mmmm", "April"),
            (Some(&odd), SHORT_DATE, "03/04/2026"),
        ] {
            let regional = region.map_or(ES, |r| Regional::of(r).unwrap());
            assert_eq!(Format::parse(code, regional).number(day, regional).0, shown, "{code}");
        }
        assert_eq!(Regional::of(&Region { thousands: ".".into(), ..usa }), None);
    }

    #[test]
    fn texts() {
        let text = |code: &str| Format::parse(code, ES).text("hola").map(|t| t.0);
        assert_eq!(text("0.00"), None);
        assert_eq!(text("@"), Some("hola".into()));
        assert_eq!(text("\"<\"@\">\""), Some("<hola>".into()));
        assert_eq!(text("d/m/yyyy;@"), Some("hola".into()));
        assert_eq!(text(";;;"), Some(String::new()));
        assert_eq!(text("0;-0;;\"es \"@"), Some("es hola".into()));
    }
}
