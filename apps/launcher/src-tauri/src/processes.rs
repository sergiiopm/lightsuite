//! The processes of Windows, to know if an app is open. By its exe and not by its windows: each app also has a hidden one.

use std::path::Path;

use windows::core::PWSTR;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};

use crate::disk;
use crate::installed::Id;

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

/// Whether another program with that name runs, from any folder: the installers end by its name what they find, also a copy that
/// was never installed. In a test only the one of its folder counts, or the others and the PC would get in its way.
pub fn is_open(exe: &Path, only_there: bool) -> bool {
    let name = exe.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    // What cannot be known counts as open.
    let Ok(all) = all() else { return true };
    let own = unsafe { GetCurrentProcessId() };
    all.iter().filter(|process| process.id != own && process.name.to_lowercase() == name).any(|process| match path_of(process.id) {
        Some(path) => !only_there || disk::identity(Path::new(&path)) == disk::identity(exe),
        // It may have just ended, or belong to somebody else who also uses this PC.
        None => session(process.id).is_some_and(|s| Some(s) == session(own)),
    })
}

/// The apps whose installer runs, of any version and whoever started it. In a test, only from its folder.
pub fn installing(only_in: Option<&Path>) -> Vec<Id> {
    let Ok(all) = all() else { return Id::ALL.into() };
    let counts = |process: &Process| match (path_of(process.id), only_in) {
        (Some(path), Some(folder)) => Path::new(&path).parent().is_some_and(|parent| disk::identity(parent) == disk::identity(folder)),
        (Some(_), None) => true,
        (None, _) => session(process.id).is_some_and(|s| Some(s) == session(unsafe { GetCurrentProcessId() })),
    };
    let of = |process: &Process| {
        let name = process.name.to_lowercase();
        let product = name.strip_suffix("-setup.exe")?.split('_').next()?;
        let is_of = |id: &Id| id.editions().iter().any(|edition| edition.product.to_lowercase() == product);
        Id::ALL.into_iter().find(is_of).filter(|_| counts(process))
    };
    all.iter().filter_map(of).collect()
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
    fn an_open_app_is_known_by_its_name_or_its_path() {
        let folder = Folder::new();
        // A name that nobody else has.
        let exe = folder.0.join(format!("lightsuite-test-{}.exe", std::process::id()));
        std::fs::copy("C:\\Windows\\System32\\ping.exe", &exe).unwrap();
        assert!(!is_open(&exe, false) && !is_open(&exe, true));
        assert!(!is_open(&std::env::current_exe().unwrap(), true), "it is not another one");
        let mut app = Command::new(&exe).args(["-n", "30", "127.0.0.1"]).stdout(Stdio::null()).spawn().unwrap();
        assert!(is_open(&exe, true) && is_open(Path::new(&exe.to_string_lossy().to_uppercase()), true));
        assert!(has_children(std::process::id()) && !has_children(app.id()));
        // Installed in another folder, its installer would end this one too.
        std::fs::create_dir(folder.0.join("other")).unwrap();
        let other = folder.0.join("other").join(exe.file_name().unwrap());
        std::fs::copy(&exe, &other).unwrap();
        assert!(is_open(&other, false) && !is_open(&other, true));
        app.kill().unwrap();
        app.wait().unwrap();
        assert!(!is_open(&exe, false));
    }
}
