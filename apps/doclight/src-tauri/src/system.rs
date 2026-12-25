//! Fonts, links and folders, through Windows itself.

use std::path::Path;

use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::LPARAM;
use windows::Win32::Globalization::{GetUserDefaultGeoName, GetUserDefaultUILanguage, LCIDToLocaleName};
use windows::Win32::Graphics::Gdi::{EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, TEXTMETRICW};
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{SHAddToRecentDocs, SHOpenFolderAndSelectItems, SHParseDisplayName, ShellExecuteW, SHARD_PATHW};
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_SETFOREGROUND, SW_SHOWNORMAL};

use crate::error::{Code, Error, Result};

/// Family names as Word lists them, "Calibri Light" apart from "Calibri".
pub fn fonts() -> Vec<String> {
    unsafe extern "system" fn add(font: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, names: LPARAM) -> i32 {
        let (names, face) = unsafe { (&mut *(names.0 as *mut Vec<String>), &(*font).lfFaceName) };
        let end = face.iter().position(|&c| c == 0).unwrap_or(face.len());
        let name = String::from_utf16_lossy(&face[..end]);
        // "@" marks the variant for vertical text.
        if !name.is_empty() && !name.starts_with('@') {
            names.push(name);
        }
        1
    }
    let mut names: Vec<String> = Vec::new();
    let all = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
    unsafe {
        let dc = GetDC(None);
        EnumFontFamiliesExW(dc, &all, Some(add), LPARAM(&raw mut names as isize), 0);
        ReleaseDC(None, dc);
    }
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

/// Whether Windows knows a family by this name, also by one of the old ones it translates.
pub fn has_font(name: &str) -> bool {
    unsafe extern "system" fn found(_: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, any: LPARAM) -> i32 {
        unsafe { *(any.0 as *mut bool) = true };
        0
    }
    let mut wanted = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
    // Windows cuts longer names, and always leaves a zero at the end.
    let end = wanted.lfFaceName.len() - 1;
    wanted.lfFaceName.iter_mut().zip(name.encode_utf16().take(end)).for_each(|(to, from)| *to = from);
    let mut any = false;
    unsafe {
        let dc = GetDC(None);
        EnumFontFamiliesExW(dc, &wanted, Some(found), LPARAM(&raw mut any as isize), 0);
        ReleaseDC(None, dc);
    }
    any && !name.is_empty()
}

#[derive(Debug, serde::Serialize)]
pub struct Region {
    /// Country chosen in Windows, for example "ES". Empty if it has no code of two letters.
    country: String,
    /// Language of the menus of Windows, for example "es-ES".
    language: String,
}

pub fn region() -> Region {
    let text = |buffer: &[u16], length: i32| String::from_utf16_lossy(&buffer[..(length.max(1) - 1) as usize]);
    let (mut country, mut language) = ([0u16; 16], [0u16; 85]);
    let country_length = unsafe { GetUserDefaultGeoName(&mut country) };
    let language_length = unsafe { LCIDToLocaleName(GetUserDefaultUILanguage().into(), Some(&mut language), 0) };
    let country = text(&country, country_length);
    // Some places, like "419" for Latin America, are numbers.
    let country = if country.len() == 2 { country } else { String::new() };
    Region { country, language: text(&language, language_length) }
}

/// Links come from documents, so only the kinds that cannot run anything.
pub fn is_safe_link(url: &str) -> bool {
    let Some((scheme, _)) = url.split_once(':') else { return false };
    matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https" | "mailto" | "tel") && !url.chars().any(char::is_control)
}

pub fn open_link(url: &str) -> Result<()> {
    if !is_safe_link(url) {
        return Err(Error::new(Code::BlockedLink, url));
    }
    launch(&HSTRING::from(url))
}

/// Shows one of our own text files in the program the user has for them.
pub fn open_text(path: &Path) -> Result<()> {
    if !path.is_file() {
        return Err(Error::new(Code::NotFound, path.display()));
    }
    // Tauri gives a path that starts with `\\?\`, which not every program understands.
    let text = path.to_string_lossy();
    launch(&HSTRING::from(text.strip_prefix(r"\\?\").filter(|p| p.as_bytes().get(1) == Some(&b':')).unwrap_or(&text)))
}

fn launch(what: &HSTRING) -> Result<()> {
    with_com(|| {
        let result = unsafe { ShellExecuteW(None, w!("open"), what, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
        // By contract, values up to 32 are errors.
        if result.0 as usize > 32 {
            Ok(())
        } else {
            Err(Error::unknown(windows::core::Error::from_win32()))
        }
    })
}

pub fn show_in_folder(path: &Path) -> Result<()> {
    if !path.exists() {
        return Err(Code::NotFound.into());
    }
    with_com(|| unsafe {
        let mut item = std::ptr::null_mut();
        SHParseDisplayName(&HSTRING::from(path), None, &mut item, 0, None).map_err(Error::unknown)?;
        let shown = SHOpenFolderAndSelectItems(item, None, 0).map_err(Error::unknown);
        CoTaskMemFree(Some(item.cast()));
        shown
    })
}

/// Adds the file to the recent ones of the taskbar button.
pub fn add_to_jump_list(path: &Path) {
    let path = HSTRING::from(path);
    unsafe { SHAddToRecentDocs(SHARD_PATHW.0 as u32, Some(path.as_ptr().cast())) };
}

/// Without WebView2 there is no page to explain anything, so Windows does. Then ends.
pub fn stop_without_webview(detail: &str) -> ! {
    const SPANISH: u16 = 0x0a;
    let text = if unsafe { GetUserDefaultUILanguage() } & 0x3ff == SPANISH {
        "Doclight no puede abrir su ventana porque Microsoft Edge WebView2 no responde.\n\n\
         Vuelve a intentarlo. Si sigue igual, repara WebView2 en Configuración, Aplicaciones."
    } else {
        "Doclight cannot open its window because Microsoft Edge WebView2 does not respond.\n\n\
         Try again. If it keeps happening, repair WebView2 in Settings, Apps."
    };
    let text = HSTRING::from(format!("{text}\n\n{detail}").trim_end());
    unsafe { MessageBoxW(None, &text, w!("Doclight"), MB_ICONERROR | MB_SETFOREGROUND) };
    std::process::exit(1)
}

pub fn with_com<T>(run: impl FnOnce() -> T) -> T {
    let ready = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
    let result = run();
    if ready {
        unsafe { CoUninitialize() };
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_region_has_a_language() {
        let region = region();
        assert!(region.language.len() >= 2, "{region:?}");
        assert!(region.country.is_empty() || region.country.chars().all(|c| c.is_ascii_uppercase()), "{region:?}");
    }

    #[test]
    fn fonts_are_sorted_and_unique() {
        let fonts = fonts();
        assert!(fonts.iter().any(|f| f == "Arial"), "{fonts:?}");
        assert!(fonts.is_sorted_by_key(|f| f.to_lowercase()));
        assert!(fonts.windows(2).all(|w| w[0] != w[1]) && fonts.iter().all(|f| !f.starts_with('@')));
    }

    #[test]
    fn knows_which_fonts_are_there() {
        for name in ["Arial", "times new roman", "Helvetica"] {
            assert!(has_font(name), "{name}");
        }
        for name in ["", "No Such Font", "Arial Nowhere"] {
            assert!(!has_font(name), "{name}");
        }
        // The names of the list are the ones asked for.
        assert!(fonts().iter().all(|name| has_font(name)));
    }

    #[test]
    fn only_harmless_links_leave_the_app() {
        for url in ["https://example.com/?a=1&b=2", "HTTP://a.b", "mailto:a@b.c", "tel:+34600"] {
            assert!(is_safe_link(url), "{url}");
        }
        for url in ["file:///C:/a.exe", "C:\\a.exe", "calc.exe", "javascript:x", "ms-msdt:/id", "\\\\server\\a", "https", "http://a\r\nb"] {
            assert_eq!(open_link(url).unwrap_err().code, Code::BlockedLink, "{url}");
        }
    }
}
