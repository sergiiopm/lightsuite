//! The PDF of what the page has prepared for printing.

use std::sync::mpsc::sync_channel;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri::WebviewWindow;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::HSTRING;

use crate::engine::types::EngineError;
use crate::files::atomic_write;

const PDF_TIME: Duration = Duration::from_secs(300);

fn failed(error: impl std::fmt::Display) -> EngineError {
    EngineError::internal(format!("No se pudo crear el PDF: {error}"))
}

/// Writes the page as `@media print` leaves it. The DevTools command, as in Doclight, respects
/// the size of each `@page`, so that every sheet has its own paper.
#[tauri::command]
pub async fn export_pdf(path: String, window: WebviewWindow) -> Result<(), EngineError> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = pdf(&window)?;
        atomic_write(&path, &bytes)
    })
    .await
    .map_err(failed)?
}

fn pdf(window: &WebviewWindow) -> Result<Vec<u8>, EngineError> {
    #[derive(serde::Deserialize)]
    struct Printed {
        data: String,
    }
    let options = serde_json::json!({
        "preferCSSPageSize": true, "printBackground": true, "displayHeaderFooter": false,
        "marginTop": 0, "marginBottom": 0, "marginLeft": 0, "marginRight": 0,
    });
    let options = HSTRING::from(options.to_string());
    let (sender, receiver) = sync_channel::<Result<String, String>>(1);
    window
        .with_webview(move |webview| {
            let refused = sender.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, json| {
                let _ = sender.send(status.map(|()| json).map_err(|e| e.to_string()));
                Ok(())
            }));
            let call = || unsafe {
                webview.controller().CoreWebView2()?.CallDevToolsProtocolMethod(&HSTRING::from("Page.printToPDF"), &options, &handler)
            };
            if let Err(e) = call() {
                let _ = refused.send(Err(e.to_string()));
            }
        })
        .map_err(failed)?;
    let answer = receiver.recv_timeout(PDF_TIME).map_err(failed)?.map_err(failed)?;
    let printed: Printed = serde_json::from_str(&answer).map_err(failed)?;
    STANDARD.decode(printed.data).map_err(failed)
}
