//! What leaves the app other than the deck itself: PDF files and paper.

use std::path::PathBuf;
use std::sync::mpsc::sync_channel;
use std::sync::Arc;
use std::time::Duration;

use tauri::{State, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_16, COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM};
use windows::core::Interface;

use crate::allowed::Allowed;
use crate::disk;
use crate::error::{Error, Result};
use crate::page;
use crate::recent::RecentFiles;
use crate::trouble;

/// The page as it is laid out for paper goes to a PDF, at the size its own `@page` says.
#[tauri::command]
pub async fn export_pdf(
    path: PathBuf,
    window: WebviewWindow,
    allowed: State<'_, Arc<Allowed>>,
    recent: State<'_, Arc<RecentFiles>>,
) -> Result<()> {
    let (allowed, recent) = (allowed.inner().clone(), recent.inner().clone());
    let work = move || {
        allowed.check(&path, &recent)?;
        disk::write(&path, &page::pdf(&window)?).map(|_| ())
    };
    tauri::async_runtime::spawn_blocking(work).await.map_err(Error::unknown)?
}

/// Opens the print dialog of Windows over the window. It answers as soon as the dialog is asked for:
/// the page hears `afterprint` when it is over.
#[tauri::command]
pub async fn print_page(window: WebviewWindow) -> Result<()> {
    if trouble::no_print_dialog() {
        return Ok(());
    }
    let (sender, receiver) = sync_channel(1);
    window
        .with_webview(move |webview| {
            let show = || unsafe {
                webview.controller().CoreWebView2()?.cast::<ICoreWebView2_16>()?.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM)
            };
            let _ = sender.send(show().map_err(|e| e.to_string()));
        })
        .map_err(Error::unknown)?;
    let asked = move || receiver.recv_timeout(Duration::from_secs(10)).map_err(Error::unknown)?.map_err(Error::unknown);
    tauri::async_runtime::spawn_blocking(asked).await.map_err(Error::unknown)?
}
