//! The way in from the interface. It only gives the name of one of the four apps, and of a document only a path of the lists.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State, WebviewWindow};

use crate::error::{Error, Result};
use crate::installed::Id;
use crate::renewal::Then;
use crate::suite::{Action, Problem, Snapshot, Suite};
use crate::{snap, window};

/// Off the main thread: a drive that does not answer would stop the window.
async fn work<T: Send + 'static>(run: impl FnOnce() -> T + Send + 'static) -> T {
    tauri::async_runtime::spawn_blocking(run).await.unwrap_or_else(|error| panic!("{error}"))
}

#[tauri::command]
pub async fn suite(suite: State<'_, Arc<Suite>>) -> std::result::Result<Snapshot, ()> {
    let suite = suite.inner().clone();
    Ok(work(move || suite.snapshot()).await)
}

#[tauri::command]
pub async fn act(app: Id, action: Action, suite: State<'_, Arc<Suite>>) -> std::result::Result<(), Problem> {
    let suite = suite.inner().clone();
    work(move || suite.act(app, action)).await
}

#[tauri::command]
pub async fn open_app(app: Id, suite: State<'_, Arc<Suite>>) -> std::result::Result<(), Problem> {
    let suite = suite.inner().clone();
    work(move || suite.open(app, None)).await
}

#[tauri::command]
pub async fn open_document(app: Id, path: PathBuf, suite: State<'_, Arc<Suite>>) -> std::result::Result<(), Problem> {
    let suite = suite.inner().clone();
    work(move || suite.open(app, Some(&path))).await
}

/// Puts the newer Lightsuite, whose window comes in the place of this one.
#[tauri::command]
pub async fn renew(window: WebviewWindow, suite: State<'_, Arc<Suite>>) -> std::result::Result<(), Problem> {
    let suite = suite.inner().clone();
    work(move || suite.renew()).await?;
    // As who uses it closes it, so that it remembers where it was.
    let _ = window.close();
    Ok(())
}

#[tauri::command]
pub fn window_ready(window: WebviewWindow, suite: State<'_, Arc<Suite>>) {
    window::show(&window);
    if Then::given() == Some(Then::Window) {
        let suite = suite.inner().clone();
        std::thread::spawn(move || suite.go_on());
    }
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) -> Result<()> {
    window.minimize().map_err(Error::unknown)
}

#[tauri::command]
pub fn window_toggle_maximize(window: WebviewWindow) -> Result<()> {
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized { window.unmaximize() } else { window.maximize() }.map_err(Error::unknown)
}

#[tauri::command]
pub fn window_is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
pub fn window_request_close(window: WebviewWindow) -> Result<()> {
    window.close().map_err(Error::unknown)
}

/// Commands that are not `async` run on the main thread, which owns the button.
#[tauri::command]
pub fn window_maximize_button(area: snap::Area, app: AppHandle, window: WebviewWindow) -> Result<()> {
    let scale = window.scale_factor().map_err(Error::unknown)?;
    snap::set(&app, window.hwnd().map_err(Error::unknown)?, scale, area).map_err(Error::unknown)
}
