//! What is asked of Windows itself.

use std::path::Path;

use windows::core::{w, HSTRING};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_SETFOREGROUND};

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
