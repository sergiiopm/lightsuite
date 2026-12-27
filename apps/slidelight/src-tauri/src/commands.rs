//! The commands behind `src/app/backend.ts`. Whatever touches the disk or a
//! deck runs on a worker thread, so the window never waits for it.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use pptx::{Changed, Composition, Edit, Fitted, Media, ShapeKey, ShapeView, Theme};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, State, WebviewWindow};

use crate::allowed::Allowed;
use crate::dialogs::{self, Filter};
use crate::disk;
use crate::documents::{Lacks, Layouts, Opened, Recovery, ReelAt, Saved, Store};
use crate::error::{Error, Result};
use crate::page::Drops;
use crate::recent::{Recent, RecentFiles};
use crate::spelling::{self, Misspelled};
use crate::{snap, system, trouble, window};

type Documents<'a> = State<'a, Arc<Store>>;
type Recents<'a> = State<'a, Arc<RecentFiles>>;
type Permits<'a> = State<'a, Arc<Allowed>>;

/// The files that wait to be opened, those of the start and those of later ones. When several are opened at
/// once with the app closed, all but the first come before the page can listen.
pub struct Startup(pub Mutex<Vec<String>>);

impl Startup {
    pub fn add(&self, files: Vec<String>) {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).extend(files);
    }
}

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
    work(move || {
        trouble::refuse()?;
        trouble::slow_edit();
        store.edit(&id, edit, merge, before, after)
    })
    .await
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

/// A picture that is about to go on a slide, as raw bytes. Of a drawing come its PNG and then the SVG itself.
#[tauri::command]
pub async fn stash_media(request: Request<'_>, store: Documents<'_>) -> Result<u64> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err(Error::unknown("a picture without bytes")) };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let (store, id, svg, mut bytes) = (store.inner().clone(), header("x-deck"), header("x-svg").parse().unwrap_or(0usize), bytes.clone());
    work(move || {
        let drawing = (svg > 0).then(|| bytes.split_off(bytes.len().saturating_sub(svg)));
        store.stash(&id, Media::new(bytes, drawing)?)
    })
    .await
}

#[tauri::command]
pub async fn deck_theme(id: String, store: Documents<'_>) -> Result<Theme> {
    let store = store.inner().clone();
    work(move || store.theme(&id)).await
}

#[tauri::command]
pub async fn deck_looks(id: String, slide: u32, store: Documents<'_>) -> Result<Vec<(&'static str, Theme, String)>> {
    let store = store.inner().clone();
    work(move || store.looks(&id, slide)).await
}

/// `with`: what the slide has in each of its layouts, and not the layouts empty.
#[tauri::command]
pub async fn deck_layouts(id: String, slide: u32, with: bool, store: Documents<'_>) -> Result<Layouts> {
    let store = store.inner().clone();
    work(move || store.layouts(&id, slide, with)).await
}

/// The shapes of a slide, for the canvas.
#[tauri::command]
pub async fn deck_shapes(id: String, slide: u32, store: Documents<'_>) -> Result<Vec<ShapeView>> {
    let store = store.inner().clone();
    work(move || store.shapes(&id, slide)).await
}

/// Every text of some slides with its place, for what looks at words.
#[tauri::command]
pub async fn deck_texts(id: String, slides: Vec<u32>, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.texts(&id, &slides)?)).await
}

/// Some slides of others as they are read, each with how far it can be trusted.
#[tauri::command]
pub async fn deck_read(id: String, slides: Vec<u32>, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.read(&id, &slides)?)).await
}

/// Keeps what was copied, for a slide of any deck. Nothing changes in this one.
#[tauri::command]
pub async fn deck_copy(id: String, key: String, slide: Option<u32>, shapes: Vec<ShapeKey>, lines: Vec<u32>, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || store.copy(&id, key, slide, &shapes, &lines)).await
}

/// Keeps whole slides, for any deck. Nothing changes in this one.
#[tauri::command]
pub async fn deck_carry(id: String, key: String, slides: Vec<u32>, store: Documents<'_>) -> Result<()> {
    let store = store.inner().clone();
    work(move || store.carry(&id, key, &slides)).await
}

#[tauri::command]
pub async fn deck_adopt(id: String, key: String, lines: Vec<(u32, u32)>, store: Documents<'_>) -> Result<Vec<u32>> {
    let store = store.inner().clone();
    work(move || store.adopt(&id, &key, &lines)).await
}

/// The slide as an edit would leave it, while something is being dragged.
#[tauri::command]
pub async fn deck_preview(id: String, slide: u32, edit: Edit, store: Documents<'_>) -> Result<String> {
    let store = store.inner().clone();
    work(move || store.preview(&id, slide, edit)).await
}

/// How a slide is drawn, and the faces the page has to declare for it.
#[tauri::command]
pub async fn slide_styles() -> Result<[String; 2]> {
    // The first time it looks at every font of the PC.
    work(|| Ok([pptx::STYLE.into(), pptx::local_faces() + &pptx::office_faces(|id, _| crate::media::font_address(id))])).await
}

/// The outlines of the shapes that can be drawn, each at the size asked for: a path, and whether it is filled and has a line.
#[tauri::command]
pub async fn shape_outlines(shapes: Vec<(String, f64, f64)>) -> Result<Vec<Vec<(String, bool, bool)>>> {
    let pieces = |(name, w, h): &(String, f64, f64)| pptx::outline(name, *w, *h).unwrap_or_default().into_iter().map(|p| (p.d, p.fill != "none", p.stroke)).collect();
    work(move || Ok(shapes.iter().map(pieces).collect())).await
}

/// What the deck shows otherwise than PowerPoint: fonts that this PC does not have, and objects that are not drawn.
#[tauri::command]
pub async fn deck_lacks(id: String, store: Documents<'_>) -> Result<Lacks> {
    let store = store.inner().clone();
    work(move || store.lacks(&id)).await
}

/// The videos and sounds of the deck, with whether each one can be reached.
#[tauri::command]
pub async fn deck_reels(id: String, store: Documents<'_>) -> Result<Vec<ReelAt>> {
    let store = store.inner().clone();
    work(move || store.reels(&id)).await
}

/// The comments of the slides that have any.
#[tauri::command]
pub async fn deck_remarks(id: String, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.remarks(&id)?)).await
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
pub async fn open_link(url: String) -> Result<()> {
    work(move || system::open_link(&url)).await
}

#[tauri::command]
pub async fn check_word(word: String, language: Option<String>) -> Result<Option<Misspelled>> {
    work(move || Ok(spelling::check(&word, language.as_deref()))).await
}

#[tauri::command]
pub async fn add_to_dictionary(word: String, language: Option<String>) -> Result<()> {
    work(move || if trouble::keeps("learned", &word) { Ok(()) } else { spelling::add(&word, language.as_deref()) }).await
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

/// How the texts of some slides look, with everything they inherit.
#[tauri::command]
pub async fn deck_styles(id: String, slides: Vec<u32>, store: Documents<'_>) -> Result<Response> {
    let store = store.inner().clone();
    work(move || json(&store.styles(&id, &slides)?)).await
}

/// Letters that are on the page, each after its change, and what the page has to know of their looks.
#[tauri::command]
pub async fn relook(letters: Vec<(pptx::Wear, pptx::Letters)>) -> Result<Response> {
    let new: Vec<pptx::Wear> = letters.iter().map(|(now, change)| pptx::relook(now, change)).collect();
    let looks = pptx::describe(new.iter().filter_map(|w| w.look.as_deref()));
    json(&(new, looks))
}

#[tauri::command]
pub async fn installed_fonts() -> Result<Vec<String>> {
    work(|| Ok(system::fonts())).await
}
