//! The windows: no native frame, a remembered place, and closing with confirmation. Each one has its own page with its
//! own documents, and all of them share the browser.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::webview::PageLoadEvent;
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{ClientToScreen, GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowPlacement, GetWindowRect, SetWindowPlacement, SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
    WINDOWPLACEMENT,
};

use crate::commands::Startup;
use crate::documents::Store;
use crate::moving::Parcels;
use crate::joining::{self, Held};
use crate::{browser, page, snap};

/// The window of the start. The others are `w2`, `w3`…
pub const FIRST: &str = "main";
/// How long the page may take to show itself, or to answer that it saw a close request.
pub const PATIENCE: Duration = Duration::from_secs(4);
/// From a window to the next one, when nobody says where it goes.
const STEP: f64 = 32.0;

#[derive(Default)]
struct One {
    label: String,
    /// The name of its document.
    title: String,
    shown: bool,
    maximized: bool,
    /// The interface asks before closing.
    guarded: bool,
    /// Since when a close request has no answer.
    asked: Option<Instant>,
    /// The highest is the window that was used last.
    used: u64,
}

pub struct Windows {
    /// Of the app, with the place of the last window that closed.
    data: PathBuf,
    all: Mutex<Vec<One>>,
    count: AtomicU64,
}

/// What a page knows of the other windows.
#[derive(Debug, Clone, Serialize)]
pub struct Listed {
    label: String,
    title: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct Place {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    maximized: bool,
}

impl Windows {
    pub fn new(data: PathBuf) -> Self {
        Windows { data, all: Mutex::default(), count: AtomicU64::new(1) }
    }

    fn all(&self) -> MutexGuard<'_, Vec<One>> {
        self.all.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn with<T>(&self, label: &str, act: impl FnOnce(&mut One) -> T) -> Option<T> {
        self.all().iter_mut().find(|w| w.label == label).map(act)
    }

    fn file(&self) -> PathBuf {
        self.data.join("window.json")
    }

    /// Never the one of a window that has been there.
    pub fn new_label(&self) -> String {
        format!("w{}", self.count.fetch_add(1, Ordering::Relaxed) + 1)
    }

    fn list(&self) -> Vec<Listed> {
        self.all().iter().map(|w| Listed { label: w.label.clone(), title: w.title.clone() }).collect()
    }

    fn last(&self) -> Option<String> {
        self.all().iter().max_by_key(|w| w.used).map(|w| w.label.clone())
    }
}

fn windows(app: &AppHandle) -> tauri::State<'_, Windows> {
    app.state()
}

/// Says something to the page of one window.
pub fn tell<T: Serialize + Clone>(app: &AppHandle, label: &str, event: &str, what: T) {
    let _ = app.emit_to(label, event, what);
}

/// Every page knows which windows there are.
fn tell_all(app: &AppHandle) {
    let _ = app.emit("windows", windows(app).list());
}

pub fn listed(app: &AppHandle) -> Vec<Listed> {
    windows(app).list()
}

/// Makes a hidden window and loads the page in it. On the main thread, so that nothing of the page runs before it is
/// ready, but not inside a call from a page: there WebView2 would wait for itself.
pub fn open(app: &AppHandle, label: &str, background: Option<Color>) -> tauri::Result<WebviewWindow> {
    let mut config = app.config().app.windows.first().cloned().ok_or(tauri::Error::WindowNotFound)?;
    config.label = label.into();
    config.background_color = background.or(config.background_color);
    let used = windows(app).count.load(Ordering::Relaxed);
    windows(app).all().push(One { label: label.into(), used, ..One::default() });
    let built = build(app, &config);
    if built.is_err() {
        windows(app).all().retain(|w| w.label != label);
    }
    tell_all(app);
    built
}

fn build(app: &AppHandle, config: &tauri::utils::config::WindowConfig) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::from_config(app, config)?
        .data_directory(windows(app).data.clone())
        // For the paste command of the menus. The page only ever runs our own code.
        .enable_clipboard_access()
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Started {
                reset(&window);
            }
        })
        .build()?;
    browser::turn_off_keys(&window);
    page::listen_to_drops(&window, app.state::<Arc<page::Drops>>().inner().clone())?;
    browser::listen_to_failures(&window)?;
    Ok(window)
}

fn placement(hwnd: HWND) -> Option<WINDOWPLACEMENT> {
    let mut placement = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    unsafe { GetWindowPlacement(hwnd, &mut placement) }.ok()?;
    Some(placement)
}

pub fn scale(hwnd: HWND) -> f64 {
    f64::from(unsafe { GetDpiForWindow(hwnd) }.max(1)) / 96.0
}

fn remember(window: &WebviewWindow) {
    let Some(placement) = window.hwnd().ok().and_then(placement) else { return };
    let RECT { left, top, right, bottom } = placement.rcNormalPosition;
    let place = Place { left, top, right, bottom, maximized: window.is_maximized().unwrap_or(false) };
    if let Ok(bytes) = serde_json::to_vec(&place) {
        let _ = crate::disk::write_own(&windows(window.app_handle()).file(), &bytes);
    }
}

/// Puts a hidden window there. Windows moves it if that screen is gone.
fn put(hwnd: HWND, rect: RECT) {
    // On a screen with another scale the window changes its size by itself, once.
    for _ in 0..2 {
        let Some(mut placement) = placement(hwnd).filter(|now| now.rcNormalPosition != rect) else { return };
        placement.rcNormalPosition = rect;
        placement.showCmd = SW_HIDE.0 as u32;
        let _ = unsafe { SetWindowPlacement(hwnd, &placement) };
    }
}

/// Where the last one was.
pub fn restore(window: &WebviewWindow) {
    let windows = windows(window.app_handle());
    let place = std::fs::read(windows.file()).ok().and_then(|b| serde_json::from_slice::<Place>(&b).ok());
    let (Some(place), Ok(hwnd)) = (place, window.hwnd()) else { return };
    put(hwnd, RECT { left: place.left, top: place.top, right: place.right, bottom: place.bottom });
    windows.with(window.label(), |w| w.maximized = place.maximized);
}

/// How a window fits in a screen.
struct Fit {
    width: i32,
    height: i32,
    scale: f64,
    /// The part of the screen that the taskbar leaves free.
    room: RECT,
    /// From the corner of the window to that of its page. Between them is the border that it is resized by.
    inset: POINT,
}

/// Gives a hidden window the size of another one, without maximizing, on the screen where `at` is and never larger than
/// it. `corner` says where its corner goes.
fn place(hwnd: HWND, from: HWND, at: POINT, corner: impl FnOnce(&Fit) -> (i32, i32)) {
    let Some(size) = placement(from).map(|p| p.rcNormalPosition) else { return };
    let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    let (mut inside, mut outside) = (POINT::default(), RECT::default());
    unsafe {
        let _ = GetMonitorInfoW(MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST), &mut info);
        // First to its screen, which can have another scale.
        let _ = SetWindowPos(hwnd, None, at.x, at.y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        let _ = ClientToScreen(hwnd, &mut inside);
        let _ = GetWindowRect(hwnd, &mut outside);
    }
    let (room, change) = (info.rcWork, scale(hwnd) / scale(from));
    let side = |length: i32, most: i32| ((f64::from(length) * change).round() as i32).min(most);
    let fit = Fit {
        width: side(size.right - size.left, room.right - room.left),
        height: side(size.bottom - size.top, room.bottom - room.top),
        scale: scale(hwnd),
        room,
        inset: POINT { x: inside.x - outside.left, y: inside.y - outside.top },
    };
    let (left, top) = corner(&fit);
    let _ = unsafe { SetWindowPos(hwnd, None, left, top, fit.width, fit.height, SWP_NOZORDER | SWP_NOACTIVATE) };
}

/// A bit lower and to the right of another one, or in the middle of its screen if that one fills it.
pub fn place_beside(window: &WebviewWindow, source: &WebviewWindow) {
    let (Ok(hwnd), Ok(from)) = (window.hwnd(), source.hwnd()) else { return };
    let mut rect = RECT::default();
    let _ = unsafe { GetWindowRect(from, &mut rect) };
    let fills = source.is_maximized().unwrap_or(false);
    let middle = POINT { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    place(hwnd, from, middle, |fit| {
        let step = (STEP * fit.scale).round() as i32;
        let along = |before: i32, size: i32, start: i32, end: i32| match before + step {
            _ if fills => (start + end - size) / 2,
            next if next + size > end => start,
            next => next,
        };
        (along(rect.left, fit.width, fit.room.left, fit.room.right), along(rect.top, fit.height, fit.room.top, fit.room.bottom))
    });
}

pub fn pointer() -> POINT {
    let mut pointer = POINT::default();
    let _ = unsafe { GetCursorPos(&mut pointer) };
    pointer
}

/// With the pointer over this point of its page, in CSS pixels. It can have a part out of the screen only while it is
/// carried. Answers with the place of the pointer.
pub fn place_under_pointer(window: &WebviewWindow, source: &WebviewWindow, held: (f64, f64), carried: bool) -> POINT {
    let pointer = pointer();
    if let (Ok(hwnd), Ok(from)) = (window.hwnd(), source.hwnd()) {
        place_under(hwnd, from, pointer, held, carried);
    }
    pointer
}

/// The mouse, whose button went down over this point of the page, moves the window from now on.
pub fn drag(window: &WebviewWindow, held: Held) -> tauri::Result<()> {
    let start = joining::Start::of(window);
    if let Some(at) = window.hwnd().ok().and_then(|hwnd| on_screen(hwnd, (held.x, held.y))) {
        catch_up(window, at);
    }
    joining::carry(window, held, start)
}

/// Where a point of its page is on the screen. None if the window is maximized or has a part of the screen, because then
/// Windows gives it its size back, under the pointer, as soon as it moves.
fn on_screen(hwnd: HWND, held: (f64, f64)) -> Option<POINT> {
    let size = |rect: RECT| (rect.right - rect.left, rect.bottom - rect.top);
    let mut now = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut now) }.ok()?;
    if size(now) != size(placement(hwnd)?.rcNormalPosition) {
        return None;
    }
    point_of(hwnd, held)
}

fn point_of(hwnd: HWND, (x, y): (f64, f64)) -> Option<POINT> {
    let away = |css: f64| (css * scale(hwnd)).round() as i32;
    let mut at = POINT { x: away(x), y: away(y) };
    unsafe { ClientToScreen(hwnd, &mut at) }.as_bool().then_some(at)
}

/// Puts it with this point of its page under the pointer again, wherever the pointer went without it.
pub fn bring_under(window: &WebviewWindow, held: (f64, f64)) {
    // On a screen with another scale the window changes its size by itself, once.
    for _ in 0..2 {
        if let Some(at) = window.hwnd().ok().and_then(|hwnd| point_of(hwnd, held)) {
            catch_up(window, at);
        }
    }
}

/// Moves it by what the pointer has moved since it was there. On a busy PC that is a lot while a window is being shown.
pub fn catch_up(window: &WebviewWindow, since: POINT) {
    let (Ok(hwnd), now, mut rect) = (window.hwnd(), pointer(), RECT::default()) else { return };
    unsafe {
        if GetWindowRect(hwnd, &mut rect).is_ok() {
            let (left, top) = (rect.left + now.x - since.x, rect.top + now.y - since.y);
            let _ = SetWindowPos(hwnd, None, left, top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }
}

fn place_under(hwnd: HWND, from: HWND, pointer: POINT, (x, y): (f64, f64), carried: bool) {
    place(hwnd, from, pointer, |fit| {
        let away = |css: f64| (css * fit.scale).round() as i32;
        let (left, top) = (pointer.x - away(x) - fit.inset.x, pointer.y - away(y) - fit.inset.y);
        if carried {
            return (left, top);
        }
        let RECT { left: start, top: above, right, bottom } = fit.room;
        (left.min(right - fit.width).max(start), top.min(bottom - fit.height).max(above))
    });
}

/// Shows the window if it is still hidden. The page calls it when it has something
/// to show; a timer does if the page never gets there.
pub fn show(window: &WebviewWindow) {
    let first = windows(window.app_handle()).with(window.label(), |w| (!std::mem::replace(&mut w.shown, true)).then_some(w.maximized));
    let Some(Some(maximized)) = first else { return };
    if maximized {
        let _ = window.maximize();
    }
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn show_after(window: &WebviewWindow, wait: Duration) {
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(wait);
        show(&window);
    });
}

pub fn focus(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        show(&window);
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Files that were opened from outside go to the window that was used last, which comes to the front.
pub fn give_files(app: &AppHandle, files: Vec<String>) {
    let Some(last) = windows(app).last() else { return };
    if !files.is_empty() {
        app.state::<Startup>().add(&last, files);
        tell(app, &last, "open-files", ());
    }
    focus(app, &last);
}

pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    let (app, label) = (window.app_handle(), window.label());
    let windows = windows(app);
    match event {
        WindowEvent::Focused(true) => {
            let used = windows.count.fetch_add(1, Ordering::Relaxed) + 1;
            windows.with(label, |w| w.used = used);
        }
        WindowEvent::Resized(_) => {
            let maximized = window.is_maximized().unwrap_or(false);
            if windows.with(label, |w| w.shown && std::mem::replace(&mut w.maximized, maximized) != maximized) == Some(true) {
                tell(app, label, "window-maximized", maximized);
            }
            snap::place(label, None);
        }
        WindowEvent::ScaleFactorChanged { scale_factor, .. } => snap::place(label, Some(*scale_factor)),
        WindowEvent::CloseRequested { api, .. } => {
            if let Some(window) = app.get_webview_window(label) {
                remember(&window);
            }
            let ask = windows.with(label, |w| {
                // A page that hangs cannot answer. Trying again later closes anyway, and
                // the recovery snapshots stay.
                let hung = w.asked.is_some_and(|since| since.elapsed() > PATIENCE);
                let ask = w.guarded && !hung;
                if ask {
                    w.asked.get_or_insert_with(Instant::now);
                }
                ask
            });
            if ask == Some(true) {
                api.prevent_close();
                tell(app, label, "close-requested", ());
            }
        }
        WindowEvent::Destroyed => gone(app, label),
        _ => {}
    }
}

/// What a window leaves when it goes, also when nobody could ask about its documents.
fn gone(app: &AppHandle, label: &str) {
    snap::remove(label);
    joining::window_gone(label);
    app.state::<Parcels>().window_gone(label);
    app.state::<Arc<Store>>().abandon(label);
    windows(app).all().retain(|w| w.label != label);
    let files = app.state::<Startup>().take(label);
    if !files.is_empty() {
        give_files(app, files);
    }
    tell_all(app);
}

/// A page that loads again, also after a crash, has no listeners and no documents yet.
fn reset(window: &WebviewWindow) {
    let (app, label) = (window.app_handle(), window.label());
    app.state::<Parcels>().page_gone(label);
    app.state::<Arc<Store>>().abandon(label);
    guard(window, false);
    close_seen(window);
    snap::remove(label);
    joining::page_gone(label);
}

pub fn guard(window: &WebviewWindow, guarded: bool) {
    windows(window.app_handle()).with(window.label(), |w| w.guarded = guarded);
}

pub fn close_seen(window: &WebviewWindow) {
    windows(window.app_handle()).with(window.label(), |w| w.asked = None);
}

/// The name of the document goes to the other windows, for their menus.
pub fn title(window: &WebviewWindow, document: String) {
    let changed = windows(window.app_handle()).with(window.label(), |w| std::mem::replace(&mut w.title, document.clone()) != document);
    if changed == Some(true) {
        tell_all(window.app_handle());
    }
}

/// The interface agreed to close, so nothing is left to recover.
pub fn destroy(window: &WebviewWindow) {
    window.app_handle().state::<Arc<Store>>().close_all(window.label());
    let _ = window.destroy();
}

/// Only this window, while there are others: its page does not come back. What was not saved stays to be recovered.
pub fn give_up(app: &AppHandle, label: &str) -> bool {
    let window = app.get_webview_window(label).filter(|_| windows(app).all().len() > 1);
    let others = window.is_some();
    // Not here, inside what the browser is telling.
    std::thread::spawn(move || window.map(|w| w.destroy()));
    others
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::{w, BOOL};
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};
    use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WINDOW_EX_STYLE, WS_OVERLAPPEDWINDOW};

    /// What the taskbar leaves free on each screen of this PC.
    fn screens() -> Vec<RECT> {
        unsafe extern "system" fn add(monitor: HMONITOR, _: HDC, _: *mut RECT, all: LPARAM) -> BOOL {
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            unsafe {
                if GetMonitorInfoW(monitor, &mut info).as_bool() {
                    (*(all.0 as *mut Vec<RECT>)).push(info.rcWork);
                }
            }
            true.into()
        }
        let mut all: Vec<RECT> = Vec::new();
        let _ = unsafe { EnumDisplayMonitors(None, None, Some(add), LPARAM(&raw mut all as isize)) };
        all
    }

    /// Never shown.
    fn window(at: RECT) -> HWND {
        let (width, height) = (at.right - at.left, at.bottom - at.top);
        unsafe { CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), None, WS_OVERLAPPEDWINDOW, at.left, at.top, width, height, None, None, None, None) }.unwrap()
    }

    fn rect(hwnd: HWND) -> RECT {
        let mut rect = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut rect) }.unwrap();
        rect
    }

    #[test]
    fn a_window_goes_to_the_screen_of_the_pointer() {
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let screens = screens();
        for from in &screens {
            let source = window(RECT { left: from.left + 40, top: from.top + 40, right: from.left + 740, bottom: from.top + 540 });
            for to in &screens {
                let points = [to.left + 1, (to.left + to.right) / 2, to.right - 2].map(|x| [to.top + 1, (to.top + to.bottom) / 2, to.bottom - 2].map(|y| POINT { x, y }));
                for pointer in points.into_iter().flatten() {
                    let there = window(RECT { left: 0, top: 0, right: 300, bottom: 200 });
                    place_under(there, source, pointer, (84.0, 17.0), true);
                    let mut inside = POINT::default();
                    let _ = unsafe { ClientToScreen(there, &mut inside) };
                    let away = |css: f64| (css * scale(there)).round() as i32;
                    assert_eq!((pointer.x - inside.x, pointer.y - inside.y), (away(84.0), away(17.0)), "{pointer:?} of {to:?}");
                    assert_eq!(on_screen(there, (84.0, 17.0)), Some(pointer));
                    // Let go before there was a window, it is whole on the screen of the pointer.
                    place_under(there, source, pointer, (84.0, 17.0), false);
                    let at = rect(there);
                    assert!(at.left >= to.left && at.top >= to.top && at.right <= to.right && at.bottom <= to.bottom, "{at:?} for {pointer:?} of {to:?}");
                    if from == to {
                        assert_eq!((at.right - at.left, at.bottom - at.top), (700, 500));
                    }
                    unsafe { DestroyWindow(there) }.unwrap();
                }
            }
            unsafe { DestroyWindow(source) }.unwrap();
        }
    }
}
