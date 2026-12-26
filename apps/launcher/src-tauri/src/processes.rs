//! The processes of Windows, to know if an app is open. By the path of its exe and not by its windows: each app also has a
//! hidden one.

use std::path::Path;

use windows::core::PWSTR;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};

use crate::disk;

struct Process {
    id: u32,
    parent: u32,
    name: String,
}

fn all() -> windows::core::Result<Vec<Process>> {
    let mut list = Vec::new();
    let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        while Process32NextW(snapshot, &mut entry).is_ok() {
            let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..end]);
            list.push(Process { id: entry.th32ProcessID, parent: entry.th32ParentProcessID, name });
        }
        let _ = CloseHandle(snapshot);
    }
    Ok(list)
}

fn path_of(id: u32) -> Option<String> {
    let mut name = vec![0u16; 32768];
    let mut length = name.len() as u32;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id).ok()?;
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut length);
        let _ = CloseHandle(process);
        read.ok()?;
    }
    Some(String::from_utf16_lossy(&name[..length as usize]))
}

fn session(id: u32) -> Option<u32> {
    let mut session = 0;
    unsafe { ProcessIdToSessionId(id, &mut session) }.ok().map(|()| session)
}

/// Whether the program is running. What cannot be known counts as open, because an installer would end it without asking.
pub fn is_open(exe: &Path) -> bool {
    let name = exe.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    let wanted = disk::identity(exe);
    let Ok(all) = all() else { return true };
    all.iter().filter(|process| process.name.to_lowercase() == name).any(|process| match path_of(process.id) {
        Some(path) => disk::identity(Path::new(&path)) == wanted,
        // It may have just ended, or belong to somebody else who also uses this PC.
        None => session(process.id).is_some_and(|s| Some(s) == session(unsafe { GetCurrentProcessId() })),
    })
}

/// Whether a process that this one started is still there. The uninstaller goes on in a copy of itself.
pub fn has_children(id: u32) -> bool {
    all().is_ok_and(|all| all.iter().any(|process| process.parent == id && process.id != id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;
    use std::process::{Command, Stdio};

    #[test]
    fn an_open_app_is_known_by_its_path() {
        let folder = Folder::new();
        let exe = folder.0.join("doclight-beta.exe");
        std::fs::copy("C:\\Windows\\System32\\ping.exe", &exe).unwrap();
        assert!(!is_open(&exe));
        let mut app = Command::new(&exe).args(["-n", "30", "127.0.0.1"]).stdout(Stdio::null()).spawn().unwrap();
        assert!(is_open(&exe) && is_open(Path::new(&exe.to_string_lossy().to_uppercase())));
        assert!(has_children(std::process::id()) && !has_children(app.id()));
        // Another program with the same name, as the Doclight of always.
        std::fs::create_dir(folder.0.join("other")).unwrap();
        let other = folder.0.join("other\\doclight-beta.exe");
        std::fs::copy(&exe, &other).unwrap();
        assert!(!is_open(&other));
        app.kill().unwrap();
        app.wait().unwrap();
        assert!(!is_open(&exe));
    }
}
