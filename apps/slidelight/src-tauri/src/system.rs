//! What is asked of Windows itself.

use std::path::Path;

use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::LPARAM;
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::Graphics::Gdi::{EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, TEXTMETRICW};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems, ShellExecuteW};
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_SETFOREGROUND, SW_SHOWNORMAL};

use crate::error::{Code, Error, Result};

pub fn show_in_folder(path: &Path) -> Result<()> {
    if !path.exists() {
        return Err(Code::NotFound.into());
    }
    unsafe {
        let item = ILCreateFromPathW(&HSTRING::from(path));
        let shown = SHOpenFolderAndSelectItems(item, None, 0).map_err(Error::unknown);
        ILFree(Some(item));
        shown
    }
}

/// Links come from decks, so only the kinds that cannot run anything.
fn is_safe_link(url: &str) -> bool {
    let Some((scheme, _)) = url.split_once(':') else { return false };
    matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https" | "mailto" | "tel") && !url.chars().any(char::is_control)
}

/// In the browser or the mail program of the user.
pub fn open_link(url: &str) -> Result<()> {
    if !is_safe_link(url) {
        return Err(Error::new(Code::BlockedLink, url));
    }
    if crate::trouble::keeps("opened", url) {
        return Ok(());
    }
    with_com(|| {
        let result = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
        // By contract, values up to 32 are errors.
        if result.0 as usize > 32 {
            Ok(())
        } else {
            Err(Error::unknown(windows::core::Error::from_win32()))
        }
    })
}

/// The shell and the spelling checker ask for it in the thread that calls them.
pub fn with_com<T>(run: impl FnOnce() -> T) -> T {
    let ready = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
    let result = run();
    if ready {
        unsafe { CoUninitialize() };
    }
    result
}

/// Without WebView2 there is no page to explain anything, so Windows does. Then ends.
pub fn stop_without_webview(detail: &str) -> ! {
    const SPANISH: u16 = 0x0a;
    let text = if unsafe { GetUserDefaultUILanguage() } & 0x3ff == SPANISH {
        "Slidelight no puede abrir su ventana porque Microsoft Edge WebView2 no responde.\n\n\
         Vuelve a intentarlo. Si sigue igual, repara WebView2 en Configuración, Aplicaciones."
    } else {
        "Slidelight cannot open its window because Microsoft Edge WebView2 does not respond.\n\n\
         Try again. If it keeps happening, repair WebView2 in Settings, Apps."
    };
    let text = HSTRING::from(format!("{text}\n\n{detail}").trim_end());
    unsafe { MessageBoxW(None, &text, w!("Slidelight"), MB_ICONERROR | MB_SETFOREGROUND) };
    std::process::exit(1)
}

/// The families that Windows has, as it names them.
pub fn fonts() -> Vec<String> {
    unsafe extern "system" fn add(font: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, names: LPARAM) -> i32 {
        // SAFETY: Windows gives a whole LOGFONTW, and `names` is the list below, alive during the call.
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
    // SAFETY: the structures are those that Windows documents, and nothing is kept after the call.
    unsafe {
        let dc = GetDC(None);
        EnumFontFamiliesExW(dc, &all, Some(add), LPARAM(&raw mut names as isize), 0);
        ReleaseDC(None, dc);
    }
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

#[cfg(test)]
mod tests {
    use super::*;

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
