//! The commands behind `src/app/backend.native.ts`. Whatever touches the disk or a
//! document runs on a worker thread, so the window never waits for it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use docx::model::MediaInfo;
use serde::Deserialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::window::Color;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};

use crate::allowed::Allowed;
use crate::disk;
use crate::documents::{Edited, Format, Opened, Recovery, Saved, Snapshot, Store};
use crate::error::{Code, Error, Result};
use crate::media::percent_decode;
use crate::joining::{self, Held};
use crate::moving;
use crate::office_fonts::{Found, OfficeFonts};
use crate::page::{self, Drops};
use crate::recent::{Recent, RecentFiles};
use crate::spelling::{self, Misspelled};
use crate::text::Text;
use crate::{snap, system, window};

type Documents<'a> = State<'a, Arc<Store>>;
type Recents<'a> = State<'a, Arc<RecentFiles>>;
type Permits<'a> = State<'a, Arc<Allowed>>;

/// The files that wait to be opened in each window, those of the start and those of later ones. When several are opened
/// at once with the app closed, all but the first come before the page can listen.
#[derive(Default)]
pub struct Startup(Mutex<HashMap<String, Vec<String>>>);

impl Startup {
    pub fn add(&self, window: &str, files: Vec<String>) {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).entry(window.into()).or_default().extend(files);
    }

    pub fn take(&self, window: &str) -> Vec<String> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).remove(window).unwrap_or_default()
    }
}

/// Whether opening a file shows it in the taskbar menu. Off with a data folder of its own, as tests use.
pub struct JumpList(pub bool);

async fn work<T: Send + 'static>(run: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(Error::unknown)?
}

/// The document as JSON text, serialized off the UI thread. It belongs to the window that asked for it.
fn give(store: &Store, window: &WebviewWindow, opened: &Opened) -> Result<Response> {
    store.settle(&opened.id, Some(window.label()))?;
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
    window: WebviewWindow,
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
        give(&store, &window, &opened)
    })
    .await
}

#[tauri::command]
pub async fn reload_document(id: String, window: WebviewWindow, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || give(&store, &window, &store.reload(&id)?)).await
}

#[tauri::command]
pub async fn new_docx(window: WebviewWindow, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || give(&store, &window, &store.new_docx()?)).await
}

#[tauri::command]
pub async fn new_text(format: Format, window: WebviewWindow, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || give(&store, &window, &store.new_text(format)?)).await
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
pub async fn export_text(request: Request<'_>, allowed: Permits<'_>, recent: Recents<'_>) -> Result<Saved> {
    let (path, bytes) = (PathBuf::from(header(&request, "path")?), body(&request)?);
    let (allowed, recent) = (allowed.inner().clone(), recent.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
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
pub async fn copy_parts(from: String, to: String, ids: Vec<String>, store: Documents<'_>) -> Result<Vec<Option<MediaInfo>>> {
    let store = store.inner().clone();
    work(move || store.copy_parts(&from, &to, &ids)).await
}

/// Not in the background, so that a document closed right after is still found.
#[tauri::command]
pub fn hold_copied(id: String, store: Documents<'_>) -> Result<()> {
    store.hold_copied(&id)
}

/// The same reason.
#[tauri::command]
pub fn hold_printed(id: Option<String>, window: WebviewWindow, store: Documents<'_>) -> Result<()> {
    store.hold_printed(window.label(), id.as_deref())
}

#[tauri::command]
pub async fn read_file(path: PathBuf, allowed: Permits<'_>, recent: Recents<'_>) -> Result<Response> {
    let (allowed, recent) = (allowed.inner().clone(), recent.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        Ok(Response::new(disk::read(&path)?.0))
    })
    .await
}

/// Those that exist. One that cannot be looked at counts, so that nobody writes over it unasked.
#[tauri::command]
pub async fn existing_files(paths: Vec<PathBuf>) -> Result<Vec<PathBuf>> {
    work(move || Ok(disk::existing(paths))).await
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
pub async fn pick_folder(window: WebviewWindow, allowed: Permits<'_>) -> Result<Option<PathBuf>> {
    let allowed = allowed.inner().clone();
    work(move || {
        let chosen = paths(dialog(&window, &[]).blocking_pick_folder()).pop();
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
pub async fn open_recovery(key: String, window: WebviewWindow, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || give(&store, &window, &store.open_recovery(&key)?)).await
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

/// Of the fonts of a document, which are on this PC and which come from Office.
#[tauri::command]
pub async fn find_fonts(fonts: State<'_, Arc<OfficeFonts>>, names: Vec<String>) -> Result<Vec<Found>> {
    let fonts = fonts.inner().clone();
    work(move || Ok(fonts.find(names, system::look_for_font))).await
}

#[tauri::command]
pub async fn open_external(url: String) -> Result<()> {
    work(move || system::open_link(&url)).await
}

/// The licenses of what Doclight is made with, which the installer leaves next to the program.
#[tauri::command]
pub async fn show_notices(app: AppHandle) -> Result<()> {
    let folder = app.path().resource_dir().map_err(Error::unknown)?;
    work(move || system::open_text(&folder.join("THIRD-PARTY-NOTICES.txt"))).await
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
pub async fn export_pdf(path: PathBuf, window: WebviewWindow, allowed: Permits<'_>, recent: Recents<'_>) -> Result<Saved> {
    let (allowed, recent) = (allowed.inner().clone(), recent.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        page::write_pdf(&window, &path)?;
        Ok(Saved::new(&path))
    })
    .await
}

/// `#rrggbb`.
fn color(text: &str) -> Option<Color> {
    let part = |at: usize| u8::from_str_radix(text.get(at..at + 2)?, 16).ok();
    Some(Color(part(1)?, part(3)?, part(5)?, 255))
}

/// Opens a window for a document that `send_document` gives it later, and answers with its label.
#[tauri::command]
pub async fn open_window(held: Option<Held>, background: String, window: WebviewWindow) -> Result<String> {
    work(move || moving::open(window.app_handle(), window.label(), held, color(&background))).await
}

/// That document does not go there.
#[tauri::command]
pub async fn give_up_window(label: String, app: AppHandle) -> Result<()> {
    work(move || {
        moving::give_up(&app, &label);
        Ok(())
    })
    .await
}

/// Ends when the page of the other window has the document. If it fails, the document is still of this one.
#[tauri::command]
pub async fn send_document(request: Request<'_>, window: WebviewWindow) -> Result<()> {
    let (id, to, content) = (header(&request, "id")?, header(&request, "to")?, body(&request)?);
    work(move || moving::send(window.app_handle(), window.label(), &to, &id, content)).await
}

/// What another window sent, one at a time, and nothing when there is no more. A new window waits here for its first one.
#[tauri::command]
pub async fn take_document(window: WebviewWindow) -> Result<Response> {
    work(move || Ok(Response::new(moving::take(&window).unwrap_or_default()))).await
}

#[tauri::command]
pub fn document_arrived(id: String, window: WebviewWindow) -> bool {
    moving::arrived(&window, &id)
}

#[tauri::command]
pub fn document_refused(id: String, window: WebviewWindow) {
    moving::refused(&window, &id);
}

/// Goes to the window that has a document. False if it is in none.
#[tauri::command]
pub fn show_document(id: String, app: AppHandle, store: Documents<'_>) -> bool {
    let Some(home) = store.home(&id) else { return false };
    window::tell(&app, &home, "show-document", id);
    window::focus(&app, &home);
    true
}

#[tauri::command]
pub fn window_list(app: AppHandle) -> Vec<window::Listed> {
    window::listed(&app)
}

#[tauri::command]
pub fn window_ready(window: WebviewWindow) {
    window::show(&window);
}

#[tauri::command]
pub fn startup_files(window: WebviewWindow, startup: State<'_, Startup>) -> Vec<String> {
    startup.take(window.label())
}

/// `document` is its name alone, for the menus of the other windows.
#[tauri::command]
pub fn window_title(title: String, document: String, window: WebviewWindow) -> Result<()> {
    window::title(&window, document);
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
pub fn window_guard_close(guarded: bool, window: WebviewWindow) {
    window::guard(&window, guarded);
}

#[tauri::command]
pub fn window_close_seen(window: WebviewWindow) {
    window::close_seen(&window);
}

#[tauri::command]
pub async fn window_destroy(window: WebviewWindow) -> Result<()> {
    work(move || {
        window::destroy(&window);
        Ok(())
    })
    .await
}

/// By its only tab. Windows carries it until the button is up.
#[tauri::command]
pub fn window_drag(held: Held, window: WebviewWindow) -> Result<()> {
    window::drag(&window, held).map_err(Error::unknown)
}

/// Commands that are not `async` run on the main thread, which owns the button.
#[tauri::command]
pub fn window_maximize_button(area: Option<snap::Area>, app: AppHandle, window: WebviewWindow) -> Result<()> {
    let Some(area) = area else {
        snap::remove(window.label());
        return Ok(());
    };
    let scale = window.scale_factor().map_err(Error::unknown)?;
    snap::set(&app, window.label(), window.hwnd().map_err(Error::unknown)?, scale, area).map_err(Error::unknown)
}

/// Where the page takes tabs that come from other windows. None while it cannot, as under a question.
#[tauri::command]
pub fn window_bar(area: Option<snap::Area>, window: WebviewWindow) -> Result<()> {
    joining::set_bar(window.label(), window.hwnd().map_err(Error::unknown)?, area);
    Ok(())
}

/// The tab that the mouse has over this window is in its bar.
#[tauri::command]
pub fn guest_shown(window: WebviewWindow) {
    joining::guest_shown(window.label());
}

/// The window that this one was let go over, once.
#[tauri::command]
pub fn take_join(window: WebviewWindow) -> Option<String> {
    joining::take(window.label())
}

/// This window is not going away.
#[tauri::command]
pub fn join_ended(window: WebviewWindow) {
    joining::end(window.label());
}
