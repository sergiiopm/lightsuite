//! What is asked of Windows itself.

use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, MessageBoxW, MB_ICONERROR, MB_SETFOREGROUND, SM_SHUTTINGDOWN};

/// Whether nobody else in this session has taken that name. It is taken until this program ends.
pub fn take(name: &str) -> bool {
    // Windows lets go of the handle, and of the name, at the end.
    unsafe { CreateMutexW(None, false, &HSTRING::from(name)).is_ok() && GetLastError() != ERROR_ALREADY_EXISTS }
}

/// The user goes out, or the PC is turned off. What starts now is cut halfway.
pub fn is_ending() -> bool {
    unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) != 0 }
}

/// Without WebView2 there is no page to explain anything, so Windows does. Then ends.
pub fn stop_without_webview(detail: &str) -> ! {
    const SPANISH: u16 = 0x0a;
    let text = if unsafe { GetUserDefaultUILanguage() } & 0x3ff == SPANISH {
        "Lightsuite no puede abrir su ventana porque Microsoft Edge WebView2 no responde.\n\n\
         Vuelve a intentarlo. Si sigue igual, repara WebView2 en Configuración, Aplicaciones."
    } else {
        "Lightsuite cannot open its window because Microsoft Edge WebView2 does not respond.\n\n\
         Try again. If it keeps happening, repair WebView2 in Settings, Apps."
    };
    let text = HSTRING::from(format!("{text}\n\n{detail}").trim_end());
    unsafe { MessageBoxW(None, &text, w!("Lightsuite"), MB_ICONERROR | MB_SETFOREGROUND) };
    std::process::exit(1)
}
