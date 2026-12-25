//! The window: no native frame, a remembered place, and closing with confirmation.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WindowEvent};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::UI::WindowsAndMessaging::{GetWindowPlacement, SetWindowPlacement, SW_HIDE, WINDOWPLACEMENT};

use crate::documents::Store;
use crate::snap;

pub const LABEL: &str = "main";
/// How long the page may take to show itself, or to answer that it saw a close request.
const PATIENCE: Duration = Duration::from_secs(4);

pub struct WindowState {
    file: PathBuf,
    shown: AtomicBool,
    maximized: AtomicBool,
    /// The interface asks before closing.
    guarded: AtomicBool,
    /// Since when a close request has no answer.
    asked: Mutex<Option<Instant>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct Place {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    maximized: bool,
}

impl WindowState {
    pub fn new(file: PathBuf) -> Self {
        WindowState {
            file,
            shown: AtomicBool::new(false),
            maximized: AtomicBool::new(false),
            guarded: AtomicBool::new(false),
            asked: Mutex::new(None),
        }
    }

    fn asked(&self) -> MutexGuard<'_, Option<Instant>> {
        self.asked.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn state(app: &AppHandle) -> tauri::State<'_, WindowState> {
    app.state()
}

pub fn main(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

fn placement(hwnd: HWND) -> Option<WINDOWPLACEMENT> {
    let mut placement = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    unsafe { GetWindowPlacement(hwnd, &mut placement) }.ok()?;
    Some(placement)
}

fn remember(window: &WebviewWindow) {
    let Some(placement) = window.hwnd().ok().and_then(placement) else { return };
    let RECT { left, top, right, bottom } = placement.rcNormalPosition;
    let place = Place { left, top, right, bottom, maximized: window.is_maximized().unwrap_or(false) };
    if let Ok(bytes) = serde_json::to_vec(&place) {
        let _ = crate::disk::write_own(&state(window.app_handle()).file, &bytes);
    }
}

/// Puts the hidden window where it was. Windows moves it if that screen is gone.
pub fn restore(window: &WebviewWindow) {
    let app = window.app_handle();
    let place = std::fs::read(&state(app).file).ok().and_then(|b| serde_json::from_slice::<Place>(&b).ok());
    let (Some(place), Ok(hwnd)) = (place, window.hwnd()) else { return };
    if let Some(mut placement) = placement(hwnd) {
        placement.rcNormalPosition = RECT { left: place.left, top: place.top, right: place.right, bottom: place.bottom };
        placement.showCmd = SW_HIDE.0 as u32;
        let _ = unsafe { SetWindowPlacement(hwnd, &placement) };
    }
    state(app).maximized.store(place.maximized, Ordering::Relaxed);
}

/// Shows the window if it is still hidden. The page calls it when it has something
/// to show; a timer does if the page never gets there.
pub fn show(window: &WebviewWindow) {
    let state = state(window.app_handle());
    if state.shown.swap(true, Ordering::Relaxed) {
        return;
    }
    if state.maximized.load(Ordering::Relaxed) {
        let _ = window.maximize();
    }
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn show_soon(window: &WebviewWindow) {
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PATIENCE);
        show(&window);
    });
}

/// For a second launch, which hands its files to this window.
pub fn focus(app: &AppHandle) {
    if let Some(window) = main(app) {
        show(&window);
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    let app = window.app_handle();
    let state = state(app);
    match event {
        WindowEvent::Resized(_) => {
            let maximized = window.is_maximized().unwrap_or(false);
            if state.shown.load(Ordering::Relaxed) && state.maximized.swap(maximized, Ordering::Relaxed) != maximized {
                let _ = app.emit("window-maximized", maximized);
            }
            snap::place(None);
        }
        WindowEvent::ScaleFactorChanged { scale_factor, .. } => snap::place(Some(*scale_factor)),
        WindowEvent::CloseRequested { api, .. } => {
            if let Some(window) = main(app) {
                remember(&window);
            }
            let mut asked = state.asked();
            // A page that hangs cannot answer. Trying again later closes anyway, and
            // the recovery snapshots stay.
            let hung = asked.is_some_and(|since| since.elapsed() > PATIENCE);
            if state.guarded.load(Ordering::Relaxed) && !hung {
                api.prevent_close();
                asked.get_or_insert_with(Instant::now);
                let _ = app.emit("close-requested", ());
            }
        }
        _ => {}
    }
}

/// A page that loads again, also after a crash, has no listeners and no documents yet.
pub fn reset(app: &AppHandle) {
    app.state::<Arc<Store>>().abandon();
    guard(app, false);
    close_seen(app);
    snap::remove();
}

pub fn guard(app: &AppHandle, guarded: bool) {
    state(app).guarded.store(guarded, Ordering::Relaxed);
}

pub fn close_seen(app: &AppHandle) {
    *state(app).asked() = None;
}

/// The interface agreed to close, so nothing is left to recover.
pub fn destroy(app: &AppHandle) {
    app.state::<Arc<Store>>().close_all();
    if let Some(window) = main(app) {
        let _ = window.destroy();
    }
}
