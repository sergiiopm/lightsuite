//! Runs the app on a desktop nobody sees, so that tests never open a window on the
//! user's screen: `hidden <exe> [arguments]`. With `DOCLIGHT_OWN_CLIPBOARD` the desktop
//! is in another window station, which has its own clipboard but where Windows says
//! that no window is visible. Prints `pid <n>`, then answers one line
//! per line of input:
//!
//! - `button <hover|press|release|leave>`: the mouse over the maximize button. Answers
//!   what the button says it is to Windows, 9 being a maximize button.
//! - `window`: place, visibility and whether it is maximized.
//! - `close`: what Alt+F4 does.
//! - `in <text>|<any of those above, or key>`: the same, in the window with that text in its title.
//! - `key <number>`: a key pressed for real, by its number in Windows. The browser hears it as well, and not
//!   only the page, as with the keys that Playwright sends.
//! - `windows`: class and title of every visible window, separated by `|`.
//! - `answer <path>`: writes the path in the file dialog and accepts it.
//! - `dismiss`: closes the open dialog.
//! - `run <file>`: starts the app again with a file, and waits for it to end.
//! - `twin <folder>|<file>`: the same, with another way to write its data folder.
//! - `memory`: private bytes, in MB, of the app now and at most, and of it with its browser now and at most, and
//!   what Windows can still give. The most is since `memory start`, which has to come first.
//! - `restart`: kills the app and starts it again at once, with no file. Answers its `pid <n>`.
//! - `clipboard <format>=<file>|…`: puts the files in the clipboard, with the names of their formats.
//! - `copied <format>=<file>`: writes in the file what the clipboard has. Both only with a clipboard
//!   of its own.
//!
//! The app is killed when the input ends.

use std::io::BufRead;
use std::sync::{Mutex, PoisonError};

use windows::core::{w, BOOL, HSTRING, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, RECT, WAIT_OBJECT_0, WPARAM};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::ProcessStatus::{GetPerformanceInfo, GetProcessMemoryInfo, PERFORMANCE_INFORMATION, PROCESS_MEMORY_COUNTERS_EX};
use windows::Win32::System::StationsAndDesktops::{
    CreateDesktopW, CreateWindowStationW, EnumDesktopWindows, GetUserObjectInformationW, SetProcessWindowStation, SetThreadDesktop,
    DESKTOP_CONTROL_FLAGS, DESKTOP_CREATEWINDOW, DESKTOP_ENUMERATE, DESKTOP_READOBJECTS, DESKTOP_WRITEOBJECTS, HDESK, UOI_NAME,
};
use windows::Win32::System::Threading::{
    CreateProcessW, OpenProcess, TerminateProcess, WaitForSingleObject, PROCESS_CREATION_FLAGS, PROCESS_INFORMATION,
    PROCESS_QUERY_LIMITED_INFORMATION, STARTUPINFOW,
};
use windows::Win32::UI::Controls::EM_SETSEL;
use windows::Win32::UI::WindowsAndMessaging::*;

fn text(read: impl Fn(&mut [u16]) -> i32) -> String {
    let mut buffer = [0u16; 256];
    let length = read(&mut buffer) as usize;
    String::from_utf16_lossy(&buffer[..length])
}

struct Found {
    hwnd: HWND,
    pid: u32,
    class: String,
}

fn windows_of(desktop: HDESK) -> Vec<Found> {
    unsafe extern "system" fn look(hwnd: HWND, list: LPARAM) -> BOOL {
        let list = unsafe { &mut *(list.0 as *mut Vec<Found>) };
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        list.push(Found { hwnd, pid, class: text(|b| unsafe { GetClassNameW(hwnd, b) }) });
        true.into()
    }
    let mut list = Vec::new();
    let _ = unsafe { EnumDesktopWindows(Some(desktop), Some(look), LPARAM(&raw mut list as isize)) };
    list
}

/// The one with this text in its title, which any has if it is empty.
fn main_window(desktop: HDESK, pid: u32, title: &str) -> Option<HWND> {
    let is_it = |w: &Found| w.pid == pid && w.class == "Tauri Window" && text(|b| unsafe { GetWindowTextW(w.hwnd, b) }).contains(title);
    windows_of(desktop).into_iter().find(is_it).map(|w| w.hwnd)
}

/// The box for the name, which the dialogs to save, to open and to choose a folder keep in different places.
fn name_box(dialog: HWND) -> Option<HWND> {
    unsafe extern "system" fn look(hwnd: HWND, found: LPARAM) -> BOOL {
        let found = unsafe { &mut *(found.0 as *mut Option<HWND>) };
        let id = unsafe { GetDlgCtrlID(hwnd) };
        if text(|b| unsafe { GetClassNameW(hwnd, b) }) == "Edit" && matches!(id, 1001 | 1148 | 1152) {
            *found = Some(hwnd);
        }
        true.into()
    }
    let mut found = None;
    let _ = unsafe { EnumChildWindows(Some(dialog), Some(look), LPARAM(&raw mut found as isize)) };
    found
}

fn dialog(desktop: HDESK, line: &str) -> Option<String> {
    let visible = windows_of(desktop).into_iter().filter(|w| unsafe { IsWindowVisible(w.hwnd) }.as_bool());
    if line == "windows" {
        let names = visible.map(|w| format!("{} {}", w.class, text(|b| unsafe { GetWindowTextW(w.hwnd, b) })));
        return Some(names.collect::<Vec<_>>().join("|"));
    }
    let dialog = visible.into_iter().find(|w| w.class == "#32770")?.hwnd;
    let press = |id: i32| unsafe { PostMessageW(Some(dialog), WM_COMMAND, WPARAM(id as usize), LPARAM(0)) }.ok();
    if let Some(path) = line.strip_prefix("answer ") {
        let name = name_box(dialog)?;
        let send = |message, w: usize, l: isize| unsafe { SendMessageW(name, message, Some(WPARAM(w)), Some(LPARAM(l))) }.0;
        // The dialog writes its own suggestion when it finishes loading.
        std::thread::sleep(std::time::Duration::from_millis(800));
        // Typed, because the dialog does not notice a text that is set, and would save
        // with its suggestion wherever the user was last.
        send(EM_SETSEL, 0, -1);
        path.encode_utf16().for_each(|c| _ = send(WM_CHAR, c.into(), 0));
        std::thread::sleep(std::time::Duration::from_millis(200));
        // The dialog for folders only listens to its button.
        let button = unsafe { GetDlgItem(Some(dialog), IDOK.0) }.ok()?;
        return unsafe { PostMessageW(Some(button), BM_CLICK, WPARAM(0), LPARAM(0)) }.ok().map(|()| "ok".into());
    }
    press(IDCANCEL.0).map(|()| "ok".into())
}

/// The window of the browser that takes the keys, inside the one of the app.
fn browser_window(window: HWND) -> Option<HWND> {
    unsafe extern "system" fn look(hwnd: HWND, found: LPARAM) -> BOOL {
        let is_it = text(|b| unsafe { GetClassNameW(hwnd, b) }) == "Chrome_WidgetWin_1";
        if is_it {
            unsafe { *(found.0 as *mut Option<HWND>) = Some(hwnd) };
        }
        (!is_it).into()
    }
    let mut found = None;
    let _ = unsafe { EnumChildWindows(Some(window), Some(look), LPARAM(&raw mut found as isize)) };
    found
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
            Some(format!(
                "{hit} {} {} {} {} {first}",
                client.right - rect.left,
                rect.top - client.top,
                rect.right - rect.left,
                rect.bottom - rect.top
            ))
        }
        ("window", _) => {
            unsafe { GetWindowRect(window, &mut rect) }.ok()?;
            let (shown, zoomed) = unsafe { (IsWindowVisible(window).as_bool(), IsZoomed(window).as_bool()) };
            Some(format!("{} {} {} {} {shown} {zoomed}", rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top))
        }
        ("close", _) => unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) }.ok().map(|()| "ok".into()),
        ("key", number) => {
            let (browser, key) = (browser_window(window)?, WPARAM(number.parse().ok()?));
            unsafe {
                PostMessageW(Some(browser), WM_KEYDOWN, key, LPARAM(1)).ok()?;
                PostMessageW(Some(browser), WM_KEYUP, key, LPARAM(0xc000_0001_u32 as isize)).ok()?;
            }
            Some("ok".into())
        }
        _ => None,
    }
}

fn private_bytes(pid: u32) -> usize {
    let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
    let size = std::mem::size_of_val(&counters) as u32;
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return 0 };
        let _ = GetProcessMemoryInfo(process, (&raw mut counters).cast(), size);
        let _ = CloseHandle(process);
    }
    counters.PrivateUsage
}

/// What Windows can still give to all the processes, in memory and on the disk.
fn left() -> usize {
    let mut all = PERFORMANCE_INFORMATION::default();
    let size = std::mem::size_of_val(&all) as u32;
    let _ = unsafe { GetPerformanceInfo(&mut all, size) };
    (all.CommitLimit - all.CommitTotal) * all.PageSize
}

/// The app, and the app with every process that comes from it.
fn memory(app: u32) -> (usize, usize) {
    let mut family = vec![app];
    let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    if let Ok(list) = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) } {
        // A process comes after the one that started it, except when a number is used again.
        while unsafe { Process32NextW(list, &mut entry) }.is_ok() {
            if family.contains(&entry.th32ParentProcessID) && !family.contains(&entry.th32ProcessID) {
                family.push(entry.th32ProcessID);
            }
        }
        let _ = unsafe { CloseHandle(list) };
    }
    let own = private_bytes(app);
    (own, own + family[1..].iter().map(|pid| private_bytes(*pid)).sum::<usize>())
}

/// The app that is watched, and the most that it and its family have used.
static WATCHED: Mutex<Option<(u32, usize, usize)>> = Mutex::new(None);

fn watch() {
    loop {
        std::thread::sleep(std::time::Duration::from_millis(20));
        let Some((app, ..)) = *WATCHED.lock().unwrap_or_else(PoisonError::into_inner) else { continue };
        let (own, all) = memory(app);
        if let Some(most) = &mut *WATCHED.lock().unwrap_or_else(PoisonError::into_inner) {
            *most = (most.0, most.1.max(own), most.2.max(all));
        }
    }
}

fn start(desktop: &str, exe: &str, arguments: impl Iterator<Item = String>) -> windows::core::Result<PROCESS_INFORMATION> {
    let wide = |s: String| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let mut line = wide(arguments.fold(format!("\"{exe}\""), |line, a| format!("{line} \"{a}\"")));
    let mut place = wide(desktop.to_string());
    let startup =
        STARTUPINFOW { cb: std::mem::size_of::<STARTUPINFOW>() as u32, lpDesktop: PWSTR(place.as_mut_ptr()), ..Default::default() };
    let mut process = PROCESS_INFORMATION::default();
    let line = Some(PWSTR(line.as_mut_ptr()));
    unsafe { CreateProcessW(None, line, None, None, false, PROCESS_CREATION_FLAGS(0), None, None, &startup, &mut process)? };
    Ok(process)
}

/// The clipboard, declared here because the apps do not ask `windows` for it.
mod clipboard {
    use std::ffi::c_void;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(window: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, memory: *mut c_void) -> *mut c_void;
        fn GetClipboardData(format: u32) -> *mut c_void;
        fn RegisterClipboardFormatW(name: windows::core::PCWSTR) -> u32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, size: usize) -> *mut c_void;
        fn GlobalLock(memory: *mut c_void) -> *mut u8;
        fn GlobalUnlock(memory: *mut c_void) -> i32;
        fn GlobalSize(memory: *mut c_void) -> usize;
    }

    fn format(name: &str) -> u32 {
        unsafe { RegisterClipboardFormatW(windows::core::PCWSTR(windows::core::HSTRING::from(name).as_ptr())) }
    }

    pub fn answer(line: &str) -> Option<()> {
        std::env::var_os("DOCLIGHT_OWN_CLIPBOARD")?;
        let (command, what) = line.split_once(' ')?;
        if unsafe { OpenClipboard(std::ptr::null_mut()) } == 0 {
            return None;
        }
        let done = what.split('|').map(|one| one.split_once('=')).map(|one| {
            let (name, file) = one?;
            if command == "copied" {
                let memory = unsafe { GetClipboardData(format(name)) };
                if memory.is_null() {
                    return None;
                }
                let bytes = unsafe { std::slice::from_raw_parts(GlobalLock(memory), GlobalSize(memory)) }.to_vec();
                unsafe { GlobalUnlock(memory) };
                return std::fs::write(file, bytes).ok();
            }
            let mut bytes = std::fs::read(file).ok()?;
            bytes.push(0);
            unsafe {
                let memory = GlobalAlloc(2, bytes.len());
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), GlobalLock(memory), bytes.len());
                GlobalUnlock(memory);
                (!SetClipboardData(format(name), memory).is_null()).then_some(())
            }
        });
        if command == "clipboard" {
            unsafe { EmptyClipboard() };
        }
        let done = done.collect::<Option<Vec<()>>>();
        unsafe { CloseClipboard() };
        done.map(|_| ())
    }
}

fn own_station() -> windows::core::Result<String> {
    const ALL_ACCESS: u32 = 0x37f;
    let mut name = [0u16; 128];
    let size = std::mem::size_of_val(&name) as u32;
    unsafe {
        // Only administrators may choose its name.
        let station = CreateWindowStationW(None, 0, ALL_ACCESS, None)?;
        SetProcessWindowStation(station)?;
        GetUserObjectInformationW(HANDLE(station.0), UOI_NAME, Some(name.as_mut_ptr().cast()), size, None)?;
    }
    Ok(String::from_utf16_lossy(&name).trim_end_matches('\0').to_string())
}

fn main() -> windows::core::Result<()> {
    let name = format!("doclight-test-{}", std::process::id());
    let access = DESKTOP_CREATEWINDOW.0 | DESKTOP_ENUMERATE.0 | DESKTOP_READOBJECTS.0 | DESKTOP_WRITEOBJECTS.0;
    let station = if std::env::var_os("DOCLIGHT_OWN_CLIPBOARD").is_some() { own_station()? } else { "winsta0".into() };
    let desktop = unsafe { CreateDesktopW(&HSTRING::from(&name), None, None, DESKTOP_CONTROL_FLAGS(0), access, None)? };
    let place = format!("{station}\\{name}");
    let mut arguments = std::env::args().skip(1);
    let exe = arguments.next().unwrap_or_default();
    let mut process = start(&place, &exe, arguments)?;
    unsafe { SetThreadDesktop(desktop)? };
    println!("pid {}", process.dwProcessId);
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if let Some(file) = line.strip_prefix("run ") {
            let ended = start(&place, &exe, [file.to_string()].into_iter())
                .map(|p| unsafe { WaitForSingleObject(p.hProcess, 20_000) } == WAIT_OBJECT_0);
            println!("{}", ended.unwrap_or(false));
            continue;
        }
        if let Some((folder, file)) = line.strip_prefix("twin ").and_then(|l| l.split_once('|')) {
            const DATA: &str = "DOCLIGHT_DATA_DIR";
            let before = std::env::var_os(DATA).unwrap_or_default();
            std::env::set_var(DATA, folder);
            let ended = start(&place, &exe, [file.to_string()].into_iter()).map(|p| unsafe {
                let ended = WaitForSingleObject(p.hProcess, 20_000) == WAIT_OBJECT_0;
                let _ = TerminateProcess(p.hProcess, 1);
                ended
            });
            std::env::set_var(DATA, before);
            println!("{}", ended.unwrap_or(false));
            continue;
        }
        if line.starts_with("memory") {
            let (own, all) = memory(process.dwProcessId);
            let mut watched = WATCHED.lock().unwrap_or_else(PoisonError::into_inner);
            if watched.is_none() {
                std::thread::spawn(watch);
            }
            if line == "memory start" || watched.is_none() {
                *watched = Some((process.dwProcessId, own, all));
            }
            let (_, most, most_all) = watched.unwrap_or_default();
            println!("{} {} {} {} {}", own >> 20, most >> 20, all >> 20, most_all >> 20, left() >> 20);
            continue;
        }
        if line == "restart" {
            unsafe {
                TerminateProcess(process.hProcess, 1)?;
                WaitForSingleObject(process.hProcess, 5_000);
            }
            process = start(&place, &exe, std::iter::empty())?;
            println!("pid {}", process.dwProcessId);
            continue;
        }
        if line.starts_with("clipboard ") || line.starts_with("copied ") {
            println!("{}", clipboard::answer(&line).map_or("none", |()| "ok"));
            continue;
        }
        if line == "windows" || line == "dismiss" || line.starts_with("answer ") {
            println!("{}", dialog(desktop, &line).unwrap_or_else(|| "none".into()));
            continue;
        }
        let (title, line) = line.strip_prefix("in ").and_then(|l| l.split_once('|')).unwrap_or(("", &line));
        let window = main_window(desktop, process.dwProcessId, title);
        println!("{}", window.and_then(|w| answer(w, line.trim())).unwrap_or_else(|| "none".into()));
    }
    let _ = unsafe { TerminateProcess(process.hProcess, 0) };
    Ok(())
}
