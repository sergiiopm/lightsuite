//! The WebView2 processes of a Doclight that was killed. They keep the data folder for
//! up to several seconds, and a webview made meanwhile waits for them, or joins them as
//! they end and never answers.

use std::io::ErrorKind;
use std::path::Path;
use std::time::{Duration, Instant};

use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, FILETIME, HANDLE};
use windows::Win32::System::RestartManager::{
    RmEndSession, RmGetList, RmRegisterResources, RmStartSession, CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RM_UNIQUE_PROCESS,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_TERMINATE,
};

/// A browser that ends by itself, as after closing the app, writes its data in this time.
const GRACE: Duration = Duration::from_millis(500);
const PATIENCE: Duration = Duration::from_secs(5);
const BROWSER: &str = "msedgewebview2.exe";

/// Waits until no browser uses the data folder, ending the one that takes too long. Only
/// for the single instance of the app: any browser there has lost its window. Gives the times
/// that it waited.
pub fn clear(data: &Path) -> u32 {
    let lock = data.join("EBWebView").join("lockfile");
    let start = Instant::now();
    let mut waits = 0;
    // The browser keeps this file open while it lives, and nobody can delete it.
    while std::fs::remove_file(&lock).is_err_and(|e| e.kind() != ErrorKind::NotFound) && start.elapsed() < PATIENCE {
        if start.elapsed() > GRACE {
            users_of(&lock).into_iter().for_each(end_browser);
        }
        std::thread::sleep(Duration::from_millis(15));
        waits += 1;
    }
    waits
}

/// The processes that have a file open.
fn users_of(file: &Path) -> Vec<RM_UNIQUE_PROCESS> {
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
    users[..count as usize].iter().map(|user| user.Process).collect()
}

fn start_time(process: HANDLE) -> Option<FILETIME> {
    let [mut start, mut end, mut kernel, mut user] = [FILETIME::default(); 4];
    unsafe { GetProcessTimes(process, &mut start, &mut end, &mut kernel, &mut user) }.ok().map(|()| start)
}

/// Ends a process if it is a WebView2 browser: an antivirus may also have the file open. By
/// its start time too, as another process may have taken the number of one that just ended.
fn end_browser(user: RM_UNIQUE_PROCESS) {
    let mut name = [0u16; 1024];
    let mut length = name.len() as u32;
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, false, user.dwProcessId) else { return };
        let known = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut length).is_ok();
        let path = String::from_utf16_lossy(&name[..length as usize]).to_lowercase();
        let same = start_time(process) == Some(user.ProcessStartTime);
        if known && same && path.ends_with(&format!("\\{BROWSER}")) {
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
        let users = users_of(&file);
        assert_eq!(users.iter().map(|u| u.dwProcessId).collect::<Vec<_>>(), [std::process::id()]);
        end_browser(users[0]);
        drop(open);
        assert!(users_of(&file).is_empty());
        std::fs::remove_file(file).unwrap();
    }

    /// A copy of a harmless program with the name of the browser, which waits.
    #[test]
    fn a_number_taken_by_another_browser_is_left_alone() {
        use std::os::windows::io::AsRawHandle;
        let folder = crate::disk::tests::Folder::new();
        let exe = folder.0.join(BROWSER);
        std::fs::copy("C:\\Windows\\System32\\ping.exe", &exe).unwrap();
        let mut other =
            std::process::Command::new(&exe).args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let start = start_time(HANDLE(other.as_raw_handle())).unwrap();
        let id = other.id();
        let named = |start| RM_UNIQUE_PROCESS { dwProcessId: id, ProcessStartTime: start };
        end_browser(named(FILETIME { dwLowDateTime: start.dwLowDateTime.wrapping_sub(1), ..start }));
        std::thread::sleep(Duration::from_millis(200));
        assert!(other.try_wait().unwrap().is_none(), "it ended another process");
        end_browser(named(start));
        assert_eq!(other.wait().unwrap().code(), Some(1));
    }

    #[test]
    fn a_free_folder_does_not_wait() {
        // Not measured with a clock, which on a busy PC also counts what the others do.
        assert_eq!(clear(Path::new("C:\\no\\such\\folder")), 0);
        let folder = crate::disk::tests::Folder::new();
        std::fs::create_dir(folder.0.join("EBWebView")).unwrap();
        folder.file("EBWebView\\lockfile", b"");
        // An antivirus may look at it first, so here the times do not matter.
        clear(&folder.0);
        assert!(!folder.0.join("EBWebView\\lockfile").exists());
    }
}
