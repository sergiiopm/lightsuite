//! The commands behind `src/app/backend.ts`. Whatever touches the disk or a
//! deck runs on a worker thread, so the window never waits for it.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use pptx::{Changed, Composition, Edit, Fitted};
use serde::Deserialize;
use tauri::ipc::Response;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};

use crate::allowed::Allowed;
use crate::disk;
use crate::documents::{Opened, Recovery, Saved, Store};
use crate::error::{Error, Result};
use crate::page::Drops;
use crate::recent::{Recent, RecentFiles};
use crate::{snap, system, window};

type Documents<'a> = State<'a, Arc<Store>>;
type Recents<'a> = State<'a, Arc<RecentFiles>>;
type Permits<'a> = State<'a, Arc<Allowed>>;

/// Files given when the app started.
pub struct Startup(pub Mutex<Vec<String>>);

async fn work<T: Send + 'static>(run: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(Error::unknown)?
}

/// JSON text, serialized off the UI thread.
fn json(value: &impl serde::Serialize) -> Result<Response> {
    Ok(Response::new(serde_json::to_string(value).map_err(Error::unknown)?))
}

#[tauri::command]
pub async fn new_deck(language: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.new_deck(&language)?)).await
}

#[tauri::command]
pub async fn open_deck(path: PathBuf, store: Documents<'_>, recent: Recents<'_>) -> Result<Response> {
    let (store, recent) = (store.inner().clone(), recent.inner().clone());
    work(move || {
        let opened: Opened = store.open(&path)?;
        recent.add(&path);
        json(&opened)
    })
    .await
}

#[tauri::command]
pub async fn reload_deck(id: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.reload(&id)?)).await
}

#[tauri::command]
pub async fn close_deck(id: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || {
        store.close(&id);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn save_deck(
    id: String,
    path: PathBuf,
    overwrite: bool,
    store: Documents<'_>,
    recent: Recents<'_>,
    allowed: Permits<'_>,
) -> Result<Saved> {
    let (store, recent, allowed) = (store.inner().clone(), recent.inner().clone(), allowed.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        let saved = store.save(&id, &path, overwrite)?;
        recent.add(&path);
        Ok(saved)
    })
    .await
}

/// Carets are opaque here: they come back with undo and redo.
#[tauri::command]
pub async fn deck_edit(
    id: String,
    edit: Edit,
    merge: bool,
    before: Option<String>,
    after: Option<String>,
    store: Documents<'_>,
) -> Result<Changed> {
    let store = store.inner().clone();
    work(move || store.edit(&id, edit, merge, before, after)).await
}

#[tauri::command]
pub async fn deck_undo(id: String, store: Documents<'_>) -> Result<Option<Changed>> {
    let store = store.inner().clone();
    work(move || store.undo(&id)).await
}

#[tauri::command]
pub async fn deck_redo(id: String, store: Documents<'_>) -> Result<Option<Changed>> {
    let store = store.inner().clone();
    work(move || store.redo(&id)).await
}

/// What the page measured of a slide. False when the slide is not that one any more.
#[tauri::command]
pub async fn deck_fit(id: String, slide: u32, rev: u64, texts: Vec<Fitted>, store: Documents<'_>) -> Result<bool> {
    let store = store.inner().clone();
    work(move || store.fit(&id, slide, rev, &texts)).await
}

#[tauri::command]
pub async fn deck_render(id: String, slides: Vec<u32>, store: Documents<'_>) -> Result<Vec<String>> {
    let store = store.inner().clone();
    work(move || store.render(&id, &slides)).await
}

#[tauri::command]
pub async fn deck_previews(id: String, slide: u32, store: Documents<'_>) -> Result<Vec<(Composition, String)>> {
    let store = store.inner().clone();
    work(move || store.previews(&id, slide)).await
}

/// How a slide is drawn, and the faces the page has to declare for it.
#[tauri::command]
pub fn slide_styles() -> [&'static str; 2] {
    [pptx::STYLE, pptx::FACES]
}

#[tauri::command]
pub async fn save_snapshot(id: String, title: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    // Before going to the worker thread, where a later save could overtake it.
    let saves = store.saves(&id)?;
    work(move || store.snapshot(&id, saves, &title)).await
}

/// Covers the whole screen while presenting.
#[tauri::command]
pub fn window_fullscreen(on: bool, window: WebviewWindow) -> Result<()> {
    snap::remove();
    window.set_fullscreen(on).map_err(Error::unknown)
}

#[derive(Deserialize)]
pub struct Filter {
    name: String,
    extensions: Vec<String>,
}

fn dialog(window: &WebviewWindow, filters: &[Filter]) -> FileDialogBuilder<tauri::Wry> {
    filters.iter().fold(window.dialog().file().set_parent(window), |dialog, filter| {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        dialog.add_filter(&filter.name, &extensions)
    })
}

fn paths(chosen: impl IntoIterator<Item = FilePath>) -> Vec<PathBuf> {
    chosen.into_iter().filter_map(|p| p.into_path().ok()).collect()
}

/// Those that exist. One that cannot be looked at counts, so that nobody writes over it unasked.
#[tauri::command]
pub async fn existing_files(paths: Vec<PathBuf>) -> Result<Vec<PathBuf>> {
    work(move || Ok(disk::existing(paths))).await
}

#[tauri::command]
pub async fn pick_open(window: WebviewWindow, filters: Vec<Filter>, multiple: bool, allowed: Permits<'_>) -> Result<Vec<PathBuf>> {
    let allowed = allowed.inner().clone();
    work(move || {
        let dialog = dialog(&window, &filters);
        let chosen = if multiple { paths(dialog.blocking_pick_files().unwrap_or_default()) } else { paths(dialog.blocking_pick_file()) };
        allowed.add(&chosen);
        Ok(chosen)
    })
    .await
}

#[tauri::command]
pub async fn pick_save(window: WebviewWindow, suggested: PathBuf, filters: Vec<Filter>, allowed: Permits<'_>) -> Result<Option<PathBuf>> {
    let allowed = allowed.inner().clone();
    work(move || {
        let mut dialog = dialog(&window, &filters).set_file_name(crate::documents::name(&suggested));
        if let Some(folder) = suggested.parent().filter(|p| p.is_dir()) {
            dialog = dialog.set_directory(folder);
        }
        let chosen = paths(dialog.blocking_save_file()).pop();
        allowed.add(&chosen);
        Ok(chosen)
    })
    .await
}

#[tauri::command]
pub async fn dropped_paths(ticket: String, drops: State<'_, Arc<Drops>>, allowed: Permits<'_>) -> Result<Vec<String>> {
    let (drops, allowed) = (drops.inner().clone(), allowed.inner().clone());
    work(move || {
        let paths = drops.take(&ticket);
        allowed.add(&paths);
        Ok(paths)
    })
    .await
}

#[tauri::command]
pub async fn recent_files(recent: Recents<'_>) -> Result<Vec<Recent>> {
    let recent = recent.inner().clone();
    work(move || Ok(recent.list())).await
}

#[tauri::command]
pub async fn forget_recent(path: PathBuf, recent: Recents<'_>) -> Result<()> {
    recent.forget(&path);
    Ok(())
}

#[tauri::command]
pub async fn discard_snapshot(id: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || store.discard_snapshot(&id)).await
}

#[tauri::command]
pub async fn recoveries(store: Documents<'_>) -> Result<Vec<Recovery>> {
    let store = store.inner().clone();
    work(move || Ok(store.recoveries())).await
}

#[tauri::command]
pub async fn open_recovery(key: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.open_recovery(&key)?)).await
}

#[tauri::command]
pub async fn discard_recovery(key: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || store.discard_recovery(&key)).await
}

#[tauri::command]
pub async fn show_in_folder(path: PathBuf) -> Result<()> {
    work(move || system::show_in_folder(&path)).await
}

#[tauri::command]
pub fn window_ready(window: WebviewWindow) {
    window::show(&window);
}

#[tauri::command]
pub fn startup_files(startup: State<'_, Startup>) -> Vec<String> {
    std::mem::take(&mut *startup.0.lock().unwrap_or_else(PoisonError::into_inner))
}

#[tauri::command]
pub fn window_title(title: String, window: WebviewWindow) -> Result<()> {
    window.set_title(&title).map_err(Error::unknown)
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

#[tauri::command]
pub fn window_guard_close(guarded: bool, app: AppHandle) {
    window::guard(&app, guarded);
}

#[tauri::command]
pub fn window_close_seen(app: AppHandle) {
    window::close_seen(&app);
}

#[tauri::command]
pub async fn window_destroy(app: AppHandle) -> Result<()> {
    work(move || {
        window::destroy(&app);
        Ok(())
    })
    .await
}

/// Commands that are not `async` run on the main thread, which owns the button.
#[tauri::command]
pub fn window_maximize_button(area: Option<snap::Area>, app: AppHandle, window: WebviewWindow) -> Result<()> {
    let Some(area) = area else {
        snap::remove();
        return Ok(());
    };
    let scale = window.scale_factor().map_err(Error::unknown)?;
    snap::set(&app, window.hwnd().map_err(Error::unknown)?, scale, area).map_err(Error::unknown)
}
