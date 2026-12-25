//! The commands behind `src/app/backend.native.ts`. Whatever touches the disk or a
//! document runs on a worker thread, so the window never waits for it.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use docx::model::MediaInfo;
use serde::Deserialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};

use crate::disk;
use crate::documents::{Edited, Format, Opened, Recovery, Saved, Snapshot, Store};
use crate::error::{Code, Error, Result};
use crate::media::percent_decode;
use crate::page::{self, Drops};
use crate::recent::{Recent, RecentFiles};
use crate::spelling::{self, Misspelled};
use crate::text::Text;
use crate::{snap, system, window};

type Documents<'a> = State<'a, Arc<Store>>;
type Recents<'a> = State<'a, Arc<RecentFiles>>;

/// Files given when the app started.
pub struct Startup(pub Mutex<Vec<String>>);
/// Whether opening a file shows it in the taskbar menu. Off with a data folder of its own, as tests use.
pub struct JumpList(pub bool);

async fn work<T: Send + 'static>(run: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(Error::unknown)?
}

/// The document as JSON text, serialized off the UI thread.
fn json(opened: &Opened) -> Result<Response> {
    Ok(Response::new(serde_json::to_string(opened).map_err(Error::unknown)?))
}

fn header(request: &Request<'_>, name: &str) -> Result<String> {
    let value = request.headers().get(name).and_then(|v| v.to_str().ok());
    value.map(percent_decode).ok_or_else(|| Error::unknown(format!("missing header {name}")))
}

fn body(request: &Request<'_>) -> Result<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err(Error::unknown("expected bytes")),
    }
}

fn parse<T: for<'a> Deserialize<'a>>(bytes: &[u8]) -> Result<T> {
    serde_json::from_slice(bytes).map_err(Error::unknown)
}

fn remember(recent: &RecentFiles, path: &Path, jump_list: bool) {
    recent.add(path);
    if jump_list {
        system::add_to_jump_list(path);
    }
}

#[tauri::command]
pub async fn open_document(
    path: PathBuf,
    as_template: bool,
    store: Documents<'_>,
    recent: Recents<'_>,
    jump: State<'_, JumpList>,
) -> Result<Response> {
    let (store, recent, jump) = (store.inner().clone(), recent.inner().clone(), jump.0);
    work(move || {
        let opened = store.open(&path, as_template)?;
        if !as_template {
            remember(&recent, &path, jump);
        }
        json(&opened)
    })
    .await
}

#[tauri::command]
pub async fn reload_document(id: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.reload(&id)?)).await
}

#[tauri::command]
pub async fn new_docx(store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.new_docx()?)).await
}

#[tauri::command]
pub async fn new_text(format: Format, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.new_text(format)?)).await
}

async fn save(
    request: Request<'_>,
    store: Documents<'_>,
    recent: Recents<'_>,
    jump: State<'_, JumpList>,
    write: impl FnOnce(&Store, &str, &Path, &[u8], bool) -> Result<Saved> + Send + 'static,
) -> Result<Saved> {
    let (id, path, overwrite) =
        (header(&request, "id")?, PathBuf::from(header(&request, "path")?), header(&request, "overwrite")? == "true");
    let bytes = body(&request)?;
    let (store, recent, jump) = (store.inner().clone(), recent.inner().clone(), jump.0);
    work(move || {
        let saved = write(&store, &id, &path, &bytes, overwrite)?;
        remember(&recent, &path, jump);
        Ok(saved)
    })
    .await
}

#[tauri::command]
pub async fn save_docx(request: Request<'_>, store: Documents<'_>, recent: Recents<'_>, jump: State<'_, JumpList>) -> Result<Saved> {
    save(request, store, recent, jump, |store, id, path, bytes, overwrite| store.save_docx(id, path, parse::<Edited>(bytes)?, overwrite))
        .await
}

#[tauri::command]
pub async fn save_text(request: Request<'_>, store: Documents<'_>, recent: Recents<'_>, jump: State<'_, JumpList>) -> Result<Saved> {
    save(request, store, recent, jump, |store, id, path, bytes, overwrite| store.save_text(id, path, &parse::<Text>(bytes)?, overwrite))
        .await
}

#[tauri::command]
pub async fn export_text(request: Request<'_>) -> Result<Saved> {
    let (path, bytes) = (PathBuf::from(header(&request, "path")?), body(&request)?);
    work(move || {
        if Format::of(&path)? == Format::Docx {
            return Err(Code::UnsupportedFormat.into());
        }
        disk::write(&path, &parse::<Text>(&bytes)?.encode()?)?;
        Ok(Saved::new(&path))
    })
    .await
}

#[tauri::command]
pub async fn close_document(id: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || {
        store.close(&id);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn add_media(request: Request<'_>, store: Documents<'_>) -> Result<MediaInfo> {
    let (id, bytes, store) = (header(&request, "id")?, body(&request)?, store.inner().clone());
    work(move || store.add_media(&id, bytes)).await
}

#[tauri::command]
pub async fn read_file(path: PathBuf) -> Result<Response> {
    work(move || Ok(Response::new(disk::read(&path)?.0))).await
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

#[tauri::command]
pub async fn pick_open(window: WebviewWindow, filters: Vec<Filter>, multiple: bool) -> Result<Vec<PathBuf>> {
    work(move || {
        let dialog = dialog(&window, &filters);
        Ok(if multiple { paths(dialog.blocking_pick_files().unwrap_or_default()) } else { paths(dialog.blocking_pick_file()) })
    })
    .await
}

#[tauri::command]
pub async fn pick_save(window: WebviewWindow, suggested: PathBuf, filters: Vec<Filter>) -> Result<Option<PathBuf>> {
    work(move || {
        let mut dialog = dialog(&window, &filters).set_file_name(crate::documents::name(&suggested));
        if let Some(folder) = suggested.parent().filter(|p| p.is_dir()) {
            dialog = dialog.set_directory(folder);
        }
        Ok(paths(dialog.blocking_save_file()).pop())
    })
    .await
}

#[tauri::command]
pub async fn pick_folder(window: WebviewWindow) -> Result<Option<PathBuf>> {
    work(move || Ok(paths(dialog(&window, &[]).blocking_pick_folder()).pop())).await
}

#[tauri::command]
pub async fn dropped_paths(ticket: String, drops: State<'_, Arc<Drops>>) -> Result<Vec<String>> {
    let drops = drops.inner().clone();
    work(move || Ok(drops.take(&ticket))).await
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
pub async fn clear_recent(recent: Recents<'_>) -> Result<()> {
    recent.clear();
    Ok(())
}

#[tauri::command]
pub async fn save_snapshot(request: Request<'_>, store: Documents<'_>) -> Result<()> {
    let (id, title, bytes, store) = (header(&request, "id")?, header(&request, "title")?, body(&request)?, store.inner().clone());
    // Before going to the worker thread, where a later save could overtake it.
    let saves = store.saves(&id)?;
    work(move || {
        let content = match parse::<Text>(&bytes) {
            Ok(text) => Snapshot::Text(text),
            Err(_) => Snapshot::Docx(Box::new(parse(&bytes)?)),
        };
        store.snapshot(&id, saves, &title, content)
    })
    .await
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
pub async fn installed_fonts() -> Result<Vec<String>> {
    work(|| Ok(system::fonts())).await
}

#[tauri::command]
pub async fn open_external(url: String) -> Result<()> {
    work(move || system::open_link(&url)).await
}

#[tauri::command]
pub async fn show_in_folder(path: PathBuf) -> Result<()> {
    work(move || system::show_in_folder(&path)).await
}

#[tauri::command]
pub fn region() -> system::Region {
    system::region()
}

#[tauri::command]
pub async fn check_word(word: String, language: Option<String>) -> Result<Option<Misspelled>> {
    work(move || Ok(spelling::check(&word, language.as_deref()))).await
}

#[tauri::command]
pub async fn add_to_dictionary(word: String, language: Option<String>) -> Result<()> {
    work(move || spelling::add(&word, language.as_deref())).await
}

#[tauri::command]
pub async fn export_pdf(path: PathBuf, window: WebviewWindow) -> Result<Saved> {
    work(move || {
        disk::write(&path, &page::pdf(&window)?)?;
        Ok(Saved::new(&path))
    })
    .await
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
