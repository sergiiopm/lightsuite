//! The dialogs of Windows to open and save. Straight to Windows, because the usual libraries answer
//! "cancelled" also when the dialog could not be shown, and a save would be lost without a word.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use windows::core::{Result as Win, HRESULT, HSTRING, PCWSTR};
use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{
    FileOpenDialog, FileSaveDialog, IFileDialog, IFileOpenDialog, IFileSaveDialog, IShellItem, SHCreateItemFromParsingName, FOS_ALLOWMULTISELECT,
    FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
};

use crate::error::{Code, Error, Result};

#[derive(Debug, Clone, Deserialize)]
pub struct Filter {
    pub name: String,
    pub extensions: Vec<String>,
}

/// Runs in a thread of its own, because a dialog needs one that nobody else has prepared for COM.
/// `None` only when the person cancelled.
fn show<T: Send + 'static>(run: impl FnOnce() -> Win<T> + Send + 'static) -> Result<Option<T>> {
    let shown = std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()?;
        let result = run();
        CoUninitialize();
        result
    });
    match shown.join() {
        Ok(Ok(chosen)) => Ok(Some(chosen)),
        Ok(Err(e)) if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => Ok(None),
        Ok(Err(e)) => Err(Error::new(Code::NoDialog, e)),
        Err(_) => Err(Error::new(Code::NoDialog, "panic")),
    }
}

fn prepare(dialog: &IFileDialog, filters: &[Filter]) -> Win<()> {
    let texts: Vec<(HSTRING, HSTRING)> = filters
        .iter()
        .map(|f| (HSTRING::from(&f.name), HSTRING::from(f.extensions.iter().map(|e| format!("*.{e}")).collect::<Vec<_>>().join(";"))))
        .collect();
    let types: Vec<COMDLG_FILTERSPEC> =
        texts.iter().map(|(name, spec)| COMDLG_FILTERSPEC { pszName: PCWSTR(name.as_ptr()), pszSpec: PCWSTR(spec.as_ptr()) }).collect();
    unsafe {
        dialog.SetFileTypes(&types)?;
        if let Some(extension) = filters.first().and_then(|f| f.extensions.first()) {
            dialog.SetDefaultExtension(&HSTRING::from(extension))?;
        }
    }
    Ok(())
}

fn path_of(item: &IShellItem) -> Win<PathBuf> {
    unsafe {
        let name = item.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = PathBuf::from(name.to_hstring().to_os_string());
        CoTaskMemFree(Some(name.0 as *const _));
        Ok(path)
    }
}

/// `parent` as a number, because a handle does not go to another thread.
pub fn open(parent: isize, filters: Vec<Filter>, multiple: bool) -> Result<Vec<PathBuf>> {
    let chosen = show(move || unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        let many = if multiple { FOS_ALLOWMULTISELECT } else { Default::default() };
        dialog.SetOptions(FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | FOS_NOCHANGEDIR | many)?;
        prepare(&dialog, &filters)?;
        dialog.Show(Some(HWND(parent as *mut _)))?;
        let items = dialog.GetResults()?;
        (0..items.GetCount()?).map(|n| path_of(&items.GetItemAt(n)?)).collect::<Win<Vec<_>>>()
    });
    Ok(chosen?.unwrap_or_default())
}

pub fn save(parent: isize, suggested: PathBuf, filters: Vec<Filter>) -> Result<Option<PathBuf>> {
    show(move || unsafe {
        let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(FOS_FORCEFILESYSTEM | FOS_OVERWRITEPROMPT | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR)?;
        prepare(&dialog, &filters)?;
        // Without them the dialog is still of use, so they never stop it.
        let _ = dialog.SetFileName(&HSTRING::from(crate::documents::name(&suggested)));
        if let Some(folder) = suggested.parent().filter(|p| p.is_dir()).and_then(|p| folder(p).ok()) {
            let _ = dialog.SetFolder(&folder);
        }
        dialog.Show(Some(HWND(parent as *mut _)))?;
        path_of(&dialog.GetResult()?)
    })
}

fn folder(path: &Path) -> Win<IShellItem> {
    unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None) }
}
