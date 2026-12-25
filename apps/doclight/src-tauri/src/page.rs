//! What needs the WebView2 behind the page: PDF, and the paths of dropped files.

use std::borrow::Cow;
use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::sync::mpsc::sync_channel;
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2, COREWEBVIEW2_PROCESS_FAILED_KIND,
    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::{take_pwstr, CallDevToolsProtocolMethodCompletedHandler, ProcessFailedEventHandler, WebMessageReceivedEventHandler};
use windows::core::{Interface, HSTRING, PWSTR};

use crate::error::{Error, Result};
use crate::{disk, system};

const PDF_TIME: Duration = Duration::from_secs(300);
/// Of the PDF in each answer. It is five times as much for a moment, in base64 and with two bytes for each letter.
const PIECE: usize = 4 << 20;

/// The page as `@media print` leaves it. The DevTools command is the same engine as
/// `PrintToPdf`, but it also respects the size of each `@page`, so that a landscape
/// section works, and adds the heading outline and the accessibility tags. The browser
/// keeps the PDF, which can be hundreds of megabytes, and gives it a piece at a time.
pub fn write_pdf(window: &WebviewWindow, path: &Path) -> Result<()> {
    #[derive(serde::Deserialize)]
    struct Printed {
        stream: String,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Piece<'a> {
        #[serde(borrow)]
        data: Cow<'a, str>,
        #[serde(default)]
        base64_encoded: bool,
        eof: bool,
    }
    let limit = Instant::now() + PDF_TIME;
    let options = serde_json::json!({
        "preferCSSPageSize": true, "printBackground": true, "displayHeaderFooter": false,
        "marginTop": 0, "marginBottom": 0, "marginLeft": 0, "marginRight": 0,
        "generateDocumentOutline": true, "generateTaggedPDF": true, "transferMode": "ReturnAsStream",
    });
    let answer = devtools(window, "Page.printToPDF", &options, limit)?;
    let Printed { stream } = serde_json::from_str(&answer).map_err(Error::unknown)?;
    let next = serde_json::json!({ "handle": stream, "size": PIECE });
    let written = disk::write_pieces(path, |file| loop {
        let answer = devtools(window, "IO.read", &next, limit)?;
        let piece: Piece = serde_json::from_str(&answer).map_err(Error::unknown)?;
        let bytes = match piece.base64_encoded {
            true => STANDARD.decode(piece.data.as_bytes()).map_err(Error::unknown)?,
            false => piece.data.into_owned().into_bytes(),
        };
        file.write_all(&bytes).map_err(|e| Error::io(&e, path))?;
        if piece.eof {
            return Ok(());
        }
    });
    // Without this the browser would keep it until it ends.
    let closed = devtools(window, "IO.close", &serde_json::json!({ "handle": stream }), Instant::now() + Duration::from_secs(10));
    if let Err(e) = closed {
        eprintln!("the browser keeps a PDF: {e:?}");
    }
    written
}

/// Asks the browser and waits for the answer, until `limit`.
fn devtools(window: &WebviewWindow, method: &'static str, parameters: &serde_json::Value, limit: Instant) -> Result<String> {
    let (sender, receiver) = sync_channel::<std::result::Result<String, String>>(1);
    let parameters = HSTRING::from(parameters.to_string());
    window
        .with_webview(move |webview| {
            let failed = sender.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, json| {
                let _ = sender.send(status.map(|()| json).map_err(|e| e.to_string()));
                Ok(())
            }));
            let call = || unsafe {
                webview.controller().CoreWebView2()?.CallDevToolsProtocolMethod(&HSTRING::from(method), &parameters, &handler)
            };
            if let Err(e) = call() {
                let _ = failed.send(Err(e.to_string()));
            }
        })
        .map_err(Error::unknown)?;
    receiver.recv_timeout(limit.saturating_duration_since(Instant::now())).map_err(Error::unknown)?.map_err(Error::unknown)
}

/// A page that dies takes the window with it, so it loads again. It then offers the
/// recovery copies, as after any other crash. Not for ever if it dies on starting.
pub fn listen_to_failures(window: &WebviewWindow) -> tauri::Result<()> {
    const TIMES: usize = 3;
    const WITHIN: Duration = Duration::from_secs(60);
    const TOO_SOON: Duration = Duration::from_secs(10);
    let begin = Instant::now();
    let app = window.app_handle().clone();
    window.with_webview(move |webview| {
        let mut failures: Vec<Instant> = Vec::new();
        let handler = ProcessFailedEventHandler::create(Box::new(move |view, args| {
            let (Some(view), Some(args)) = (view, args) else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            unsafe { args.ProcessFailedKind(&mut kind)? };
            let whole = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
            // WebView2 starts its other processes again by itself, and one that does not
            // respond may still do it.
            if !whole && kind != COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                return Ok(());
            }
            failures.retain(|at| at.elapsed() < WITHIN);
            failures.push(Instant::now());
            if failures.len() > TIMES || (whole && begin.elapsed() < TOO_SOON) {
                system::stop_without_webview("");
            }
            if whole {
                // Nothing is left to load a page in.
                app.request_restart();
                return Ok(());
            }
            unsafe { view.Reload() }
        }));
        let mut token = 0;
        let mut add = || unsafe { webview.controller().CoreWebView2()?.add_ProcessFailed(&handler, &mut token) };
        if let Err(e) = add() {
            eprintln!("a crash of the page will not be noticed: {e}");
        }
    })
}

/// Paths of dropped files by ticket. The page posts the files to the browser
/// process, which is the only one that knows where they are, and asks here for them.
#[derive(Default)]
pub struct Drops {
    paths: Mutex<HashMap<String, Vec<String>>>,
    arrived: Condvar,
}

impl Drops {
    fn put(&self, ticket: String, paths: Vec<String>) {
        let mut all = self.paths.lock().unwrap_or_else(PoisonError::into_inner);
        // Tickets nobody asked for don't pile up.
        if all.len() > 20 {
            all.clear();
        }
        all.insert(ticket, paths);
        self.arrived.notify_all();
    }

    pub fn take(&self, ticket: &str) -> Vec<String> {
        let all = self.paths.lock().unwrap_or_else(PoisonError::into_inner);
        let waited = self.arrived.wait_timeout_while(all, Duration::from_secs(2), |all| !all.contains_key(ticket));
        waited.unwrap_or_else(PoisonError::into_inner).0.remove(ticket).unwrap_or_default()
    }
}

pub fn listen_to_drops(window: &WebviewWindow, drops: Arc<Drops>) -> tauri::Result<()> {
    window.with_webview(move |webview| {
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut message = PWSTR::null();
            unsafe { args.TryGetWebMessageAsString(&mut message)? };
            let message = take_pwstr(message);
            let Some(ticket) = message.strip_prefix("doclight:") else { return Ok(()) };
            let objects = unsafe { args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()? };
            let mut count = 0;
            unsafe { objects.Count(&mut count)? };
            let path = |i: u32| -> windows::core::Result<String> {
                let mut path = PWSTR::null();
                unsafe { objects.GetValueAtIndex(i)?.cast::<ICoreWebView2File>()?.Path(&mut path)? };
                Ok(take_pwstr(path))
            };
            drops.put(ticket.to_string(), (0..count).filter_map(|i| path(i).ok()).collect());
            Ok(())
        }));
        let mut token = 0;
        let mut add = || unsafe { webview.controller().CoreWebView2()?.add_WebMessageReceived(&handler, &mut token) };
        if let Err(e) = add() {
            eprintln!("dropped files will not be available: {e}");
        }
    })
}
