//! How this user writes numbers and dates, as Windows has it in "Region". Excel reads the same.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemRegion {
    /// Name of the locale, such as `es-ES`: for the names of the months.
    pub name: String,
    pub decimal: String,
    pub thousands: String,
    /// Between the arguments of a formula and the fields of a CSV.
    pub list: String,
    /// The pattern of the short date, such as `dd/MM/yyyy`.
    pub date: String,
    /// The pattern of the hour, such as `H:mm:ss`.
    pub time: String,
    /// The symbol of the currency, and whether it goes before the number.
    pub currency: String,
    pub currency_before: bool,
}

/// Tests of the app put one here, with the fields in order and `|` between them.
const OTHER: &str = "SHEETLIGHT_REGION";

#[tauri::command]
pub fn system_region() -> Option<SystemRegion> {
    match std::env::var(OTHER) {
        Ok(text) => parse(&text),
        Err(_) => read(),
    }
}

fn parse(text: &str) -> Option<SystemRegion> {
    let fields: Vec<&str> = text.split('|').collect();
    let [name, decimal, thousands, list, date, time, currency, place] = fields[..] else { return None };
    let [name, decimal, thousands, list, date, time, currency] = [name, decimal, thousands, list, date, time, currency].map(ToString::to_string);
    Some(SystemRegion { name, decimal, thousands, list, date, time, currency, currency_before: before(place) })
}

/// `iCurrency`: 0 and 2 before the number, 1 and 3 after it.
fn before(place: &str) -> bool {
    matches!(place, "0" | "2")
}

#[cfg(windows)]
fn read() -> Option<SystemRegion> {
    use windows::core::PCWSTR;
    use windows::Win32::Globalization::{GetLocaleInfoEx, GetUserDefaultLocaleName, LOCALE_ICURRENCY, LOCALE_SCURRENCY, LOCALE_SDECIMAL, LOCALE_SLIST, LOCALE_SSHORTDATE, LOCALE_STHOUSAND, LOCALE_STIMEFORMAT};

    let text = |buffer: &[u16], length: i32| String::from_utf16_lossy(&buffer[..usize::try_from(length - 1).unwrap_or(0)]);
    // A null name is the user, with what they changed by hand.
    let info = |kind: u32| {
        let mut buffer = [0u16; 85];
        // SAFETY: Windows writes at most the length of the buffer.
        let length = unsafe { GetLocaleInfoEx(PCWSTR::null(), kind, Some(&mut buffer)) };
        (length > 0).then(|| text(&buffer, length))
    };
    let mut buffer = [0u16; 85];
    // SAFETY: as above.
    let length = unsafe { GetUserDefaultLocaleName(&mut buffer) };
    Some(SystemRegion {
        name: text(&buffer, length),
        decimal: info(LOCALE_SDECIMAL)?,
        thousands: info(LOCALE_STHOUSAND)?,
        list: info(LOCALE_SLIST)?,
        date: info(LOCALE_SSHORTDATE)?,
        time: info(LOCALE_STIMEFORMAT)?,
        currency: info(LOCALE_SCURRENCY)?,
        currency_before: before(&info(LOCALE_ICURRENCY)?),
    })
}

#[cfg(not(windows))]
fn read() -> Option<SystemRegion> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_of_a_test_is_read_in_order() {
        let region = parse("es-ES|,|.|;|dd/MM/yyyy|H:mm:ss|€|3").unwrap();
        assert_eq!((region.decimal.as_str(), region.thousands.as_str(), region.list.as_str()), (",", ".", ";"));
        assert_eq!((region.name.as_str(), region.date.as_str(), region.time.as_str()), ("es-ES", "dd/MM/yyyy", "H:mm:ss"));
        assert_eq!((region.currency.as_str(), region.currency_before), ("€", false));
        assert!(parse("es-ES|,").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn windows_tells_the_one_of_this_user() {
        let region = read().unwrap();
        assert!(!region.name.is_empty() && !region.decimal.is_empty() && !region.list.is_empty());
        assert!(region.date.contains('y') && region.date.contains('M') && region.date.contains('d'), "{region:?}");
    }
}
