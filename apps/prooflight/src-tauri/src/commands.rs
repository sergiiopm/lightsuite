//! The commands behind `src/app/backend.ts`. Whatever touches the disk or a
//! document runs on a worker thread, so the window never waits for it.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use pdf::session::Edit;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, State, WebviewWindow};

use crate::allowed::Allowed;
use crate::dialogs::{self, Filter};
use crate::disk;
use crate::documents::{Outcome, Proof, Recognised, Recovery, Saved, Store};
use crate::error::{Error, Result};
use crate::jobs::Step;
use crate::page::Drops;
use crate::recent::{Recent, RecentFiles};
use crate::{paper, snap, system, trouble, window};

pub type Documents<'a> = State<'a, Arc<Store>>;
pub type Recents<'a> = State<'a, Arc<RecentFiles>>;
pub type Permits<'a> = State<'a, Arc<Allowed>>;

/// The files that wait to be opened, those of the start and those of later ones. When several are opened at
/// once with the app closed, all but the first come before the page can listen.
pub struct Startup(pub Mutex<Vec<String>>);

impl Startup {
    pub fn add(&self, files: Vec<String>) {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).extend(files);
    }
}

pub async fn work<T: Send + 'static>(run: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(Error::unknown)?
}

/// JSON text, serialized off the UI thread.
fn json(value: &impl serde::Serialize) -> Result<Response> {
    Ok(Response::new(serde_json::to_string(value).map_err(Error::unknown)?))
}

#[tauri::command]
pub async fn open_file(path: PathBuf, password: Option<String>, store: Documents<'_>, recent: Recents<'_>) -> Result<Response> {
    let (store, recent) = (store.inner().clone(), recent.inner().clone());
    work(move || {
        let opened = store.open(&path, password)?;
        recent.add(&path);
        json(&opened)
    })
    .await
}

#[tauri::command]
pub async fn reload_file(id: String, password: Option<String>, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.reload(&id, password)?)).await
}

#[tauri::command]
pub async fn close_file(id: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || {
        store.close(&id);
        Ok(())
    })
    .await
}

/// Long work, by the number that the window gave it when it asked for it. What is ready then is up to each one.
#[tauri::command]
pub async fn stop_job(id: String, job: u64, store: Documents<'_>) -> Result<()> {
    store.stop(&id, job)
}

#[tauri::command]
pub async fn is_scan(id: String, sheet: u32, store: Documents<'_>) -> Result<bool> {
    let store = store.inner().clone();
    work(move || store.is_scan(&id, sheet)).await
}

/// Recognises the text of the scanned pages, which goes into the document with `put_recognised`.
#[tauri::command]
pub async fn recognise(id: String, job: u64, steps: Channel<Step>, store: Documents<'_>) -> Result<Recognised> {
    let store = store.inner().clone();
    work(move || {
        let tell = move |step| {
            let _ = steps.send(step);
        };
        store.long(&id, job, tell, |progress| store.recognise(&id, progress))
    })
    .await
}

#[tauri::command]
pub async fn put_recognised(id: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.put_recognised(&id)?)).await
}

/// Makes the file as it would be saved, and says what it weighs and what it no longer has. Saving uses that same one.
#[tauri::command]
pub async fn outcome(id: String, store: Documents<'_>) -> Result<Outcome> {
    let store = store.inner().clone();
    work(move || store.outcome(&id)).await
}

/// The same with another size, to look at it before choosing. Its pages are asked for by its token.
#[tauri::command]
pub async fn prove(id: String, size: Option<pdf::order::Size>, store: Documents<'_>) -> Result<Proof> {
    let store = store.inner().clone();
    work(move || store.prove(&id, size)).await
}

#[tauri::command]
pub async fn save_file(id: String, path: PathBuf, overwrite: bool, store: Documents<'_>, recent: Recents<'_>, allowed: Permits<'_>) -> Result<Saved> {
    let (store, recent, allowed) = (store.inner().clone(), recent.inner().clone(), allowed.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        let saved = store.save(&id, &path, overwrite)?;
        recent.add(&path);
        Ok(saved)
    })
    .await
}

#[tauri::command]
pub async fn edit(id: String, edit: Edit, merge: bool, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || {
        trouble::refuse()?;
        json(&store.edit(&id, edit, merge)?)
    })
    .await
}

#[tauri::command]
pub async fn undo(id: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.undo(&id)?)).await
}

#[tauri::command]
pub async fn redo(id: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.redo(&id)?)).await
}

/// A file to join. Its pages come in with an edit.
#[tauri::command]
pub async fn add_file(id: String, path: PathBuf, password: Option<String>, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.add(&id, &path, password)?)).await
}

/// Another open document, as it is now, to join it.
#[tauri::command]
pub async fn add_open(id: String, other: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.add_open(&id, &other)?)).await
}

/// A new document with a page for each picture.
#[tauri::command]
pub async fn open_pictures(paths: Vec<PathBuf>, name: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.open_pictures(&paths, &name)?)).await
}

/// Some pages as pictures, beside each other.
#[tauri::command]
pub async fn save_pictures(id: String, sheets: Vec<u32>, path: PathBuf, store: Documents<'_>, recent: Recents<'_>, allowed: Permits<'_>) -> Result<Vec<PathBuf>> {
    let (store, recent, allowed) = (store.inner().clone(), recent.inner().clone(), allowed.inner().clone());
    work(move || {
        allowed.check(&path, &recent)?;
        store.save_pictures(&id, &sheets, &path)
    })
    .await
}

/// Some pages as a document of their own.
#[tauri::command]
pub async fn take_out(id: String, sheets: Vec<u32>, name: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.take_out(&id, &sheets, &name)?)).await
}

#[tauri::command]
pub async fn page_facts(id: String, source: usize, page: usize, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.source(&id, source)?.facts(page)?)).await
}

/// Goes over some pages and says where to go on.
#[tauri::command]
pub async fn search(id: String, source: usize, words: String, from: usize, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.source(&id, source)?.search(&words, from)?)).await
}

#[tauri::command]
pub async fn outline(id: String, source: usize, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.source(&id, source)?.outline()?)).await
}

/// The dialog of Windows and then the paper, with all the pages or only some. `current` counts from zero. False when the person cancels.
#[tauri::command]
pub async fn print_file(id: String, window: WebviewWindow, current: usize, sheets: Option<Vec<u32>>, store: Documents<'_>) -> Result<bool> {
    let (store, parent) = (store.inner().clone(), handle(&window)?);
    work(move || {
        let only = sheets.map(|s| store.pages_of(&id, &s)).transpose()?;
        let file = store.printable(&id)?;
        paper::print(parent, &store.name_of(&id)?, &file, current, only)
    })
    .await
}

#[tauri::command]
pub async fn save_snapshot(id: String, title: String, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    // Before going to the worker thread, where a later save could overtake it.
    let saves = store.saves(&id)?;
    work(move || store.snapshot(&id, saves, &title)).await
}

/// Those that exist. One that cannot be looked at counts, so that nobody writes over it unasked.
#[tauri::command]
pub async fn existing_files(paths: Vec<PathBuf>) -> Result<Vec<PathBuf>> {
    work(move || Ok(disk::existing(paths))).await
}

fn handle(window: &WebviewWindow) -> Result<isize> {
    Ok(window.hwnd().map_err(Error::unknown)?.0 as isize)
}

#[tauri::command]
pub async fn pick_open(window: WebviewWindow, filters: Vec<Filter>, multiple: bool, allowed: Permits<'_>) -> Result<Vec<PathBuf>> {
    let (allowed, parent) = (allowed.inner().clone(), handle(&window)?);
    work(move || {
        trouble::no_dialog()?;
        let chosen = dialogs::open(parent, filters, multiple)?;
        allowed.add(&chosen);
        Ok(chosen)
    })
    .await
}

/// Null only when the person cancels. A dialog that does not come up is an error.
#[tauri::command]
pub async fn pick_save(window: WebviewWindow, suggested: PathBuf, filters: Vec<Filter>, allowed: Permits<'_>) -> Result<Option<PathBuf>> {
    let (allowed, parent) = (allowed.inner().clone(), handle(&window)?);
    work(move || {
        trouble::no_dialog()?;
        let chosen = dialogs::save(parent, suggested, filters)?;
        allowed.add(chosen.as_slice());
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
pub async fn open_recovery(key: String, passwords: Vec<String>, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.open_recovery(&key, &passwords)?)).await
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
pub async fn open_link(url: String) -> Result<()> {
    work(move || system::open_link(&url)).await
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
