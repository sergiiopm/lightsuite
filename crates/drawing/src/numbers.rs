//! Numbers written as their format code says, as the labels of a chart need.

/// Marks of this PC for decimals and thousands, which PowerPoint uses whatever the language of the deck.
fn marks() -> &'static (String, String) {
    static MARKS: std::sync::OnceLock<(String, String)> = std::sync::OnceLock::new();
    MARKS.get_or_init(system)
}

#[cfg(windows)]
fn system() -> (String, String) {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocaleInfoEx(name: *const u16, what: u32, out: *mut u16, size: i32) -> i32;
    }
    let get = |what: u32, usual: &str| {
        let mut out = [0u16; 8];
        // SAFETY: no name is the user's own, and the size is the one of `out`.
        let n = unsafe { GetLocaleInfoEx(std::ptr::null(), what, out.as_mut_ptr(), out.len() as i32) };
        if n > 0 { String::from_utf16_lossy(&out[..n as usize - 1]) } else { usual.into() }
    };
    (get(0xE, "."), get(0xF, ","))
}
#[cfg(not(windows))]
fn system() -> (String, String) {
    (".".into(), ",".into())
}

pub fn format(value: f64, code: &str) -> String {
    let (decimal, thousand) = marks();
    write(value, code, decimal, thousand)
}

fn write(value: f64, code: &str, decimal: &str, thousand: &str) -> String {
    let sections = sections(code);
    let blank = |s: &str| s.trim().is_empty();
    let (section, value) = match sections.as_slice() {
        [] => return general(value, decimal),
        [one] if blank(one) => return general(value, decimal),
        [one] => (one, value),
        [_, below, ..] if value < 0.0 => (below, -value),
        [_, _, zero, ..] if value == 0.0 => (zero, value),
        [one, ..] => (one, value),
    };
    let tokens = tokens(section);
    if tokens.iter().any(|t| matches!(t, Token::Date(_))) {
        return date(value, &tokens);
    }
    number(value, &tokens, decimal, thousand)
}

enum Token {
    /// `0`, `#`, `?`, `.`, `,`, `%` or `E`.
    Digit(char),
    General,
    Text(String),
    Date(String),
}

fn sections(code: &str) -> Vec<String> {
    let mut all = vec![String::new()];
    let (mut quoted, mut chars) = (false, code.chars());
    while let Some(c) = chars.next() {
        match c {
            '"' => quoted = !quoted,
            ';' if !quoted => {
                all.push(String::new());
                continue;
            }
            _ => {}
        }
        if let Some(last) = all.last_mut() {
            last.push(c);
            if c == '\\' {
                last.extend(chars.next());
            }
        }
    }
    all
}

fn tokens(section: &str) -> Vec<Token> {
    let chars: Vec<char> = section.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    let lower = section.to_lowercase();
    let general = lower.find("general").map(|at| lower[..at].chars().count());
    while let Some(&c) = chars.get(i) {
        if general == Some(i) {
            out.push(Token::General);
            i += 7;
            continue;
        }
        i += 1;
        match c {
            '"' => {
                let end = chars[i..].iter().position(|&c| c == '"').map_or(chars.len(), |n| i + n);
                out.push(Token::Text(chars[i..end].iter().collect()));
                i = end + 1;
            }
            '\\' => {
                out.extend(chars.get(i).map(|c| Token::Text(c.to_string())));
                i += 1;
            }
            // As wide as another letter, and that letter as many times as they fit.
            '_' => {
                out.push(Token::Text(" ".into()));
                i += 1;
            }
            '*' => i += 1,
            '[' => {
                let end = chars[i..].iter().position(|&c| c == ']').map_or(chars.len(), |n| i + n);
                let inside: String = chars[i..end].iter().collect();
                if let Some(currency) = inside.strip_prefix('$') {
                    out.push(Token::Text(currency.split('-').next().unwrap_or_default().into()));
                } else if inside.to_lowercase().chars().all(|c| "hms".contains(c)) && !inside.is_empty() {
                    out.push(Token::Date(inside.to_lowercase()));
                }
                i = end + 1;
            }
            '0' | '#' | '?' | '.' | ',' | '%' => out.push(Token::Digit(c)),
            'E' if matches!(chars.get(i), Some('+' | '-')) => {
                out.push(Token::Digit('E'));
                i += 1;
            }
            'y' | 'Y' | 'm' | 'M' | 'd' | 'D' | 'h' | 'H' | 's' | 'S' => {
                let same = chars[i..].iter().take_while(|n| n.eq_ignore_ascii_case(&c)).count();
                out.push(Token::Date(c.to_lowercase().to_string().repeat(same + 1)));
                i += same;
            }
            'A' | 'a' if chars[i..].iter().take(4).collect::<String>().eq_ignore_ascii_case("M/PM") => {
                out.push(Token::Date("a".into()));
                i += 4;
            }
            c => out.push(Token::Text(c.to_string())),
        }
    }
    out
}

/// As many decimals as it has, up to eleven figures.
fn general(value: f64, decimal: &str) -> String {
    if value == 0.0 || !value.is_finite() {
        return "0".into();
    }
    let figures = value.abs().log10().floor() as i32;
    // A small one keeps its zeros while it is no longer than `0.0000005`.
    let after = || format!("{:.8e}", value.abs()).split('e').next().map_or(0, |m| m.trim_end_matches('0').len().saturating_sub(2)) as i32 - figures;
    if figures > 10 || figures < -4 && after() > 7 {
        let text = format!("{value:.5e}");
        let (m, e) = text.split_once('e').unwrap_or((&text, "0"));
        let m = m.trim_end_matches('0').trim_end_matches('.').replace('.', decimal);
        let e: i32 = e.parse().unwrap_or(0);
        return format!("{m}E{}{:02}", if e < 0 { '-' } else { '+' }, e.abs());
    }
    let text = format!("{value:.*}", (9 - figures).clamp(0, 9) as usize);
    let text = if text.contains('.') { text.trim_end_matches('0').trim_end_matches('.') } else { &text };
    text.replace('.', decimal)
}

fn number(value: f64, tokens: &[Token], decimal: &str, thousand: &str) -> String {
    let digits: Vec<char> = tokens.iter().filter_map(|t| if let Token::Digit(c) = t { Some(*c) } else { None }).collect();
    let place = |c: &char| matches!(c, '0' | '#' | '?');
    let point = digits.iter().position(|&c| c == '.');
    let whole = &digits[..point.unwrap_or(digits.len())];
    let last = whole.iter().rposition(place);
    // A comma after the last figure divides by a thousand, and one between them parts the thousands.
    let parted = last.is_some_and(|at| whole[..at].iter().any(|&c| c == ',') && whole[..at].iter().any(place));
    let power = digits.iter().position(|&c| c == 'E');
    let part = point.map_or(&[][..], |at| &digits[at..power.unwrap_or(digits.len()).max(at)]);
    let after = if part.is_empty() { &whole[last.unwrap_or(whole.len())..] } else { &part[part.iter().rposition(place).unwrap_or(0)..] };
    let scale = after.iter().filter(|&&c| c == ',').count();
    let least = part.iter().filter(|&&c| c == '0').count();
    let most = part.iter().filter(|c| place(c)).count();
    let mut v = value.abs() / 1000f64.powi(scale as i32) * 100f64.powi(digits.iter().filter(|&&c| c == '%').count() as i32);
    let mut exponent = 0;
    if power.is_some() && v > 0.0 {
        exponent = v.log10().floor() as i32;
        v /= 10f64.powi(exponent);
    }
    // Halves go away from zero, also those that are a bit less because of how they are kept.
    let text = format!("{:.*}", most.min(15), v * (1.0 + 1e-14));
    let (int, frac) = text.split_once('.').unwrap_or((&text, ""));
    let zeros = whole.iter().filter(|&&c| c == '0').count();
    let int = if int == "0" { "" } else { int };
    let int = format!("{}{int}", "0".repeat(zeros.saturating_sub(int.len())));
    let int = if parted {
        let n = int.len();
        int.chars().enumerate().map(|(i, c)| if i > 0 && (n - i) % 3 == 0 { format!("{thousand}{c}") } else { c.to_string() }).collect()
    } else {
        int
    };
    let mut frac = frac.to_string();
    while frac.len() > least && frac.ends_with('0') {
        frac.pop();
    }
    let nothing = !int.chars().chain(frac.chars()).any(|c| c.is_ascii_digit() && c != '0');
    let mut out = String::from(if value < 0.0 && !nothing { "-" } else { "" });
    let mut done = false;
    for t in tokens {
        match t {
            Token::Text(s) => out.push_str(s),
            Token::General => out.push_str(&general(value.abs(), decimal)),
            Token::Digit('%') => out.push('%'),
            Token::Digit('E') => out.push_str(&format!("E{}{:02}", if exponent < 0 { '-' } else { '+' }, exponent.abs())),
            Token::Digit(_) if !done => {
                done = true;
                out.push_str(&int);
                if !frac.is_empty() || least > 0 {
                    out.push_str(decimal);
                    out.push_str(&frac);
                }
            }
            _ => {}
        }
    }
    out
}

/// Year, month and day of a serial number of Excel.
pub fn day(serial: f64) -> (i64, u32, u32) {
    // Excel believes that 1900 had a 29 of February.
    let days = serial.floor() as i64 + if serial < 60.0 { 1 } else { 0 };
    let z = days - 25_569 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month as u32, (doy - (153 * mp + 2) / 5 + 1) as u32)
}

const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK: [&str; 7] = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

fn date(value: f64, tokens: &[Token]) -> String {
    let (y, m, d) = day(value);
    let seconds = ((value - value.floor()) * 86_400.0).round() as u64;
    let (hour, minute, second) = (seconds / 3600 % 24, seconds / 60 % 60, seconds % 60);
    let kind = |t: &Token| if let Token::Date(s) = t { s.chars().next() } else { None };
    let half = tokens.iter().any(|t| kind(t) == Some('a'));
    let mut out = String::new();
    for (i, t) in tokens.iter().enumerate() {
        let Token::Date(s) = t else {
            match t {
                Token::Text(s) => out.push_str(s),
                Token::Digit(c) if matches!(c, '.' | ',') => out.push(*c),
                _ => {}
            }
            continue;
        };
        let two = |v: u64| if s.len() > 1 { format!("{v:02}") } else { v.to_string() };
        // Minutes when they are next to hours or seconds.
        let minutes = tokens[..i].iter().rev().find_map(kind) == Some('h') || tokens[i + 1..].iter().find_map(kind) == Some('s');
        let month = MONTHS[(m as usize - 1) % 12];
        out.push_str(&match s.as_bytes()[0] {
            b'y' if s.len() > 2 => y.to_string(),
            b'y' => format!("{:02}", y.rem_euclid(100)),
            b'm' if minutes => two(minute),
            b'm' => match s.len() {
                1 | 2 => two(m.into()),
                3 => month[..3].into(),
                5 => month[..1].into(),
                _ => month.into(),
            },
            b'd' if s.len() > 2 => {
                let name = WEEK[(value.floor() as i64).rem_euclid(7) as usize];
                if s.len() == 3 { name[..3].into() } else { name.into() }
            }
            b'd' => two(d.into()),
            b'h' => two(if half { (hour + 11) % 12 + 1 } else { hour }),
            b's' => two(second),
            _ => if hour < 12 { "AM".into() } else { "PM".into() },
        });
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn writes_as_the_code_says() {
        let f = |v: f64, code: &str| super::write(v, code, ".", ",");
        for (v, code, text) in [
            (1234.5, "General", "1234.5"),
            (0.1 + 0.2, "General", "0.3"),
            (4.0, "", "4"),
            (1234567.891, "#,##0.00", "1,234,567.89"),
            (-1234.0, "#,##0", "-1,234"),
            (0.256, "0%", "26%"),
            (0.005, "0.0%", "0.5%"),
            (3.0, "0.0\\x", "3.0x"),
            (1250.0, "_-* #,##0_-;\\-* #,##0_-;_-* \"-\"??_-", " 1,250 "),
            (-5.0, "#,##0;(#,##0)", "(5)"),
            (1_500_000.0, "0.0,,\"M\"", "1.5M"),
            (12.0, "[$€-407]#,##0", "€12"),
            (0.0, "#,##0;-#,##0;\"nil\"", "nil"),
            (45_292.0, "mmm\\-yy", "Jan-24"),
            (45_292.0, "m/d/yyyy", "1/1/2024"),
            (45_292.75, "dddd d, h:mm AM/PM", "Monday 1, 6:00 PM"),
            (0.4, "#", ""),
            (123456.0, "0.00E+00", "1.23E+05"),
            (0.000_000_5, "General", "0.0000005"),
            (0.000_000_52, "General", "5.2E-07"),
            (0.000_052, "General", "0.000052"),
            (2.5, "0", "3"),
        ] {
            assert_eq!(f(v, code), text, "{v} as {code}");
        }
        for code in ["\"", "[", "\\", "_", "*", ";;;", "[$", "€é\"", "ıGeneral", "aM/P", "E+", "E+0.0", "A"] {
            f(-12.5, code);
        }
    }
}
