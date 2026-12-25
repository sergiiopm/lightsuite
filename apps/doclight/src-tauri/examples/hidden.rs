//! Runs the app on a desktop nobody sees, so that tests never open a window on the
//! user's screen: `hidden <exe> [arguments]`. Prints `pid <n>`, then answers one line
//! per line of input:
//!
//! - `button <hover|press|release|leave>`: the mouse over the maximize button. Answers
//!   what the button says it is to Windows, 9 being a maximize button.
//! - `window`: place, visibility and whether it is maximized.
//! - `close`: what Alt+F4 does.
//! - `run <file>`: starts the app again with a file, and waits for it to end.
//!
//! The app is killed when the input ends.

use std::io::BufRead;

use windows::core::{w, BOOL, HSTRING, PWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, RECT, WAIT_OBJECT_0, WPARAM};
use windows::Win32::System::StationsAndDesktops::{
    CreateDesktopW, EnumDesktopWindows, SetThreadDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_CREATEWINDOW, DESKTOP_ENUMERATE,
    DESKTOP_READOBJECTS, DESKTOP_WRITEOBJECTS, HDESK,
};
use windows::Win32::System::Threading::{CreateProcessW, TerminateProcess, WaitForSingleObject, PROCESS_CREATION_FLAGS, PROCESS_INFORMATION, STARTUPINFOW};
use windows::Win32::UI::WindowsAndMessaging::*;

fn main_window(desktop: HDESK, pid: u32) -> Option<HWND> {
    struct Search(u32, Option<HWND>);
    unsafe extern "system" fn look(hwnd: HWND, search: LPARAM) -> BOOL {
        let search = unsafe { &mut *(search.0 as *mut Search) };
        let (mut pid, mut class) = (0, [0u16; 64]);
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        let length = unsafe { GetClassNameW(hwnd, &mut class) } as usize;
        if pid == search.0 && String::from_utf16_lossy(&class[..length]) == "Tauri Window" {
            search.1 = Some(hwnd);
        }
        true.into()
    }
    let mut search = Search(pid, None);
    let _ = unsafe { EnumDesktopWindows(Some(desktop), Some(look), LPARAM(&raw mut search as isize)) };
    search.1
}

fn answer(window: HWND, line: &str) -> Option<String> {
    let mut rect = RECT::default();
    let send = |hwnd, message, wparam: u32| unsafe { SendMessageW(hwnd, message, Some(WPARAM(wparam as usize)), Some(LPARAM(0))) }.0;
    match line.split_once(' ').unwrap_or((line, "")) {
        ("button", action) => {
            let button = unsafe { FindWindowExW(Some(window), None, w!("DoclightMaximizeButton"), None) }.ok()?;
            match action {
                "hover" => send(button, WM_NCMOUSEMOVE, HTMAXBUTTON),
                "press" => send(button, WM_NCLBUTTONDOWN, HTMAXBUTTON),
                "release" => send(button, WM_NCLBUTTONUP, HTMAXBUTTON),
                _ => send(button, WM_NCMOUSELEAVE, 0),
            };
            let hit = send(button, WM_NCHITTEST, 0);
            let mut client = RECT::default();
            unsafe { GetWindowRect(button, &mut rect).and_then(|()| GetWindowRect(window, &mut client)) }.ok()?;
            let first = unsafe { GetWindow(window, GW_CHILD) }.ok()? == button;
            Some(format!("{hit} {} {} {} {} {first}", client.right - rect.left, rect.top - client.top, rect.right - rect.left, rect.bottom - rect.top))
        }
        ("window", _) => {
            unsafe { GetWindowRect(window, &mut rect) }.ok()?;
            let (shown, zoomed) = unsafe { (IsWindowVisible(window).as_bool(), IsZoomed(window).as_bool()) };
            Some(format!("{} {} {} {} {shown} {zoomed}", rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top))
        }
        ("close", _) => unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) }.ok().map(|()| "ok".into()),
        _ => None,
    }
}

fn start(desktop: &str, exe: &str, arguments: impl Iterator<Item = String>) -> windows::core::Result<PROCESS_INFORMATION> {
    let wide = |s: String| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let mut line = wide(arguments.fold(format!("\"{exe}\""), |line, a| format!("{line} \"{a}\"")));
    let mut place = wide(format!("winsta0\\{desktop}"));
    let startup =
        STARTUPINFOW { cb: std::mem::size_of::<STARTUPINFOW>() as u32, lpDesktop: PWSTR(place.as_mut_ptr()), ..Default::default() };
    let mut process = PROCESS_INFORMATION::default();
    let line = Some(PWSTR(line.as_mut_ptr()));
    unsafe { CreateProcessW(None, line, None, None, false, PROCESS_CREATION_FLAGS(0), None, None, &startup, &mut process)? };
    Ok(process)
}

fn main() -> windows::core::Result<()> {
    let name = format!("doclight-test-{}", std::process::id());
    let access = DESKTOP_CREATEWINDOW.0 | DESKTOP_ENUMERATE.0 | DESKTOP_READOBJECTS.0 | DESKTOP_WRITEOBJECTS.0;
    let desktop = unsafe { CreateDesktopW(&HSTRING::from(&name), None, None, DESKTOP_CONTROL_FLAGS(0), access, None)? };
    let mut arguments = std::env::args().skip(1);
    let exe = arguments.next().unwrap_or_default();
    let process = start(&name, &exe, arguments)?;
    unsafe { SetThreadDesktop(desktop)? };
    println!("pid {}", process.dwProcessId);
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if let Some(file) = line.strip_prefix("run ") {
            let ended = start(&name, &exe, [file.to_string()].into_iter()).map(|p| unsafe { WaitForSingleObject(p.hProcess, 20_000) } == WAIT_OBJECT_0);
            println!("{}", ended.unwrap_or(false));
            continue;
        }
        let window = main_window(desktop, process.dwProcessId);
        println!("{}", window.and_then(|w| answer(w, line.trim())).unwrap_or_else(|| "none".into()));
    }
    let _ = unsafe { TerminateProcess(process.hProcess, 0) };
    Ok(())
}
