//! The WebView2 processes of a Doclight that was killed. They keep the data folder for
//! up to several seconds, and a webview made meanwhile waits for them, or joins them as
//! they end and never answers.

use std::io::ErrorKind;
use std::path::Path;
use std::time::{Duration, Instant};

use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
use windows::Win32::System::RestartManager::{
    RmEndSession, RmGetList, RmRegisterResources, RmStartSession, CCH_RM_SESSION_KEY, RM_PROCESS_INFO,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};

/// A browser that ends by itself, as after closing the app, writes its data in this time.
const GRACE: Duration = Duration::from_millis(500);
const PATIENCE: Duration = Duration::from_secs(5);
const BROWSER: &str = "msedgewebview2.exe";

/// Waits until no browser uses the data folder, ending the one that takes too long. Only
/// for the single instance of the app: any browser there has lost its window.
pub fn clear(data: &Path) {
    let lock = data.join("EBWebView").join("lockfile");
    let start = Instant::now();
    // The browser keeps this file open while it lives, and nobody can delete it.
    while std::fs::remove_file(&lock).is_err_and(|e| e.kind() != ErrorKind::NotFound) && start.elapsed() < PATIENCE {
        if start.elapsed() > GRACE {
            users_of(&lock).into_iter().for_each(end_browser);
        }
        std::thread::sleep(Duration::from_millis(15));
    }
}

/// The processes that have a file open.
fn users_of(file: &Path) -> Vec<u32> {
    let mut session = 0;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    let name = HSTRING::from(file);
    let mut users = [RM_PROCESS_INFO::default(); 8];
    let (mut needed, mut count, mut reasons) = (0, users.len() as u32, 0);
    unsafe {
        if RmStartSession(&mut session, None, PWSTR(key.as_mut_ptr())) != ERROR_SUCCESS {
            return Vec::new();
        }
        let _ = RmRegisterResources(session, Some(&[PCWSTR(name.as_ptr())]), None, None);
        if RmGetList(session, &mut needed, &mut count, Some(users.as_mut_ptr()), &mut reasons) != ERROR_SUCCESS {
            count = 0;
        }
        let _ = RmEndSession(session);
    }
    users[..count as usize].iter().map(|user| user.Process.dwProcessId).collect()
}

/// Ends a process if it is a WebView2 browser: an antivirus may also have the file open.
fn end_browser(pid: u32) {
    let mut name = [0u16; 1024];
    let mut length = name.len() as u32;
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, false, pid) else { return };
        let known = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut length).is_ok();
        let path = String::from_utf16_lossy(&name[..length as usize]).to_lowercase();
        if known && path.ends_with(&format!("\\{BROWSER}")) {
            let _ = TerminateProcess(process, 1);
        }
        let _ = CloseHandle(process);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_who_has_a_file_open_and_only_ends_browsers() {
        let file = std::env::temp_dir().join(format!("doclight-leftover-{}", std::process::id()));
        let open = std::fs::File::create(&file).unwrap();
        assert_eq!(users_of(&file), [std::process::id()]);
        end_browser(std::process::id());
        drop(open);
        assert!(users_of(&file).is_empty());
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn a_free_folder_does_not_wait() {
        let start = Instant::now();
        clear(Path::new("C:\\no\\such\\folder"));
        assert!(start.elapsed() < GRACE);
    }
}
