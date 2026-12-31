//! What the browser under the page does by itself: it has keys of its own, and its processes can die.

use std::time::{Duration, Instant};

use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Settings3, COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::ProcessFailedEventHandler;
use windows::core::Interface;

use crate::{system, window};

/// Leaves the browser without its keys, except those of editing, as Ctrl+C or Ctrl+Z. F5 loaded the page again, Ctrl+P
/// printed the window and Ctrl+F searched it. The page only stops what it listens to, and under a dialog its shortcuts
/// rest: there F5 took everything written since the last recovery copy.
///
/// Right after the window is made. Once its page begins to load, this would only count for the next one. While the app
/// is being written they stay, to load the page again and to look inside.
pub fn turn_off_keys(window: &WebviewWindow) {
    if cfg!(dev) {
        return;
    }
    let _ = window.with_webview(|webview| {
        let turn_off = || unsafe {
            let settings = webview.controller().CoreWebView2()?.Settings()?;
            settings.cast::<ICoreWebView2Settings3>()?.SetAreBrowserAcceleratorKeysEnabled(false)
        };
        if let Err(e) = turn_off() {
            eprintln!("the browser keeps its keys: {e}");
        }
    });
}

/// A page that dies takes the window with it, so it loads again. It then offers the
/// recovery copies, as after any other crash. Not for ever if it dies on starting.
pub fn listen_to_failures(window: &WebviewWindow) -> tauri::Result<()> {
    const TIMES: usize = 3;
    const WITHIN: Duration = Duration::from_secs(60);
    const TOO_SOON: Duration = Duration::from_secs(10);
    let begin = Instant::now();
    let (app, label) = (window.app_handle().clone(), window.label().to_string());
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
            if whole && begin.elapsed() < TOO_SOON {
                system::stop_without_webview("");
            }
            if failures.len() > TIMES {
                // The other windows go on without this one.
                if whole || !window::give_up(&app, &label) {
                    system::stop_without_webview("");
                }
                return Ok(());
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
