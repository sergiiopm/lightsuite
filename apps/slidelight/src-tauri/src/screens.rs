//! Presenting on more than one screen: which ones there are, and the window that the audience sees.
//!
//! The main window covers its own screen while a presentation lasts and goes back to its place after.
//! The other window, `show`, only draws what the main page tells it. Screens are asked for every half
//! second, because a projector can be plugged in or pulled out at any moment.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED};
use webview2_com::ProcessFailedEventHandler;
use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
use windows::Win32::UI::WindowsAndMessaging::{GetWindowPlacement, SetWindowPlacement, WINDOWPLACEMENT};

use crate::error::{Error, Result};
use crate::{snap, trouble, window, DATA_FOLDER};

pub const LABEL: &str = "show";
const LOOK: Duration = Duration::from_millis(500);

/// In pixels of the whole desktop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Screen {
    name: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
    primary: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Screens {
    list: Vec<Screen>,
    /// Name of the one with the main window.
    own: String,
    /// Name of the one that the audience sees.
    audience: Option<String>,
}

#[derive(Default)]
pub struct Showing {
    /// Changes with each presentation, so that the watch of the last one ends.
    turn: AtomicU64,
    places: Mutex<Places>,
}
#[derive(Default)]
struct Places {
    on: bool,
    /// Where the main window was before presenting.
    home: Option<WINDOWPLACEMENT>,
    audience: Option<Screen>,
    /// Only with screens that a test made up.
    own: Option<String>,
}

impl Showing {
    fn places(&self) -> MutexGuard<'_, Places> {
        self.places.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn known(app: &AppHandle) -> tauri::State<'_, Showing> {
    app.state()
}

fn main(app: &AppHandle) -> Result<WebviewWindow> {
    window::main(app).ok_or_else(|| Error::unknown("no window"))
}

fn look(app: &AppHandle) -> Result<Screens> {
    let audience = known(app).places().audience.as_ref().map(|s| s.name.clone());
    if let Some(list) = trouble::screens() {
        let own = known(app).places().own.clone().filter(|own| list.iter().any(|s| s.name == *own));
        let own = own.or_else(|| list.first().map(|s| s.name.clone())).unwrap_or_default();
        return Ok(Screens { list, own, audience });
    }
    let main = main(app)?;
    let primary = main.primary_monitor().map_err(Error::unknown)?;
    let name = |m: &tauri::Monitor| m.name().cloned().unwrap_or_else(|| format!("{},{}", m.position().x, m.position().y));
    let first = primary.as_ref().map(name);
    let list: Vec<Screen> = main
        .available_monitors()
        .map_err(Error::unknown)?
        .iter()
        .map(|m| Screen {
            name: name(m),
            x: m.position().x,
            y: m.position().y,
            width: m.size().width,
            height: m.size().height,
            scale: m.scale_factor(),
            primary: Some(name(m)) == first,
        })
        .collect();
    let own = main.current_monitor().map_err(Error::unknown)?.as_ref().map(name).or(first).unwrap_or_default();
    Ok(Screens { list, own, audience })
}

/// All of a screen. The size goes after the place, because Windows changes it when the scale changes.
fn cover(window: &WebviewWindow, screen: &Screen) -> Result<()> {
    let place = PhysicalPosition::new(screen.x, screen.y);
    let size = PhysicalSize::new(screen.width, screen.height);
    window.set_fullscreen(false).map_err(Error::unknown)?;
    window.set_position(place).map_err(Error::unknown)?;
    window.set_size(size).map_err(Error::unknown)?;
    window.set_position(place).map_err(Error::unknown)?;
    if trouble::screens().is_none() {
        // The taskbar goes behind.
        window.set_fullscreen(true).map_err(Error::unknown)?;
    }
    Ok(())
}

fn close_audience(app: &AppHandle) {
    known(app).places().audience = None;
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

/// Looks at the screens until the presentation ends. The computer does not go to sleep meanwhile.
/// `told`: what the page knows, so that nothing that changes from then on is missed.
fn watch(app: AppHandle, turn: u64, told: Screens) {
    std::thread::spawn(move || {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED) };
        let mut last = told;
        while known(&app).turn.load(Ordering::SeqCst) == turn {
            std::thread::sleep(LOOK);
            let Ok(now) = look(&app) else { continue };
            if known(&app).turn.load(Ordering::SeqCst) != turn {
                break;
            }
            if last.list == now.list && last.own == now.own {
                continue;
            }
            settle(&app, &last, &now);
            if let Ok(now) = look(&app) {
                let _ = app.emit("screens-changed", &now);
                last = now;
            }
        }
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    });
}

/// Both windows after a change of the screens. Windows moves the ones whose screen is gone.
fn settle(app: &AppHandle, before: &Screens, now: &Screens) {
    let find = |screens: &Screens, name: &str| screens.list.iter().find(|s| s.name == name).cloned();
    let audience = known(app).places().audience.clone();
    if let Some(had) = audience {
        match find(now, &had.name).filter(|s| s.name != now.own) {
            None => close_audience(app),
            Some(screen) if screen != had => {
                if let Some(window) = app.get_webview_window(LABEL) {
                    let _ = cover(&window, &screen);
                }
                known(app).places().audience = Some(screen);
            }
            Some(_) => {}
        }
    }
    let own = find(now, &now.own);
    if own != find(before, &before.own) {
        if let (Some(screen), Ok(window)) = (own, main(app)) {
            let _ = cover(&window, &screen);
        }
    }
}

/// The main window covers its screen. Answers which others there are.
#[tauri::command]
pub async fn show_start(app: AppHandle) -> Result<Screens> {
    let window = main(&app)?;
    let turn = known(&app).turn.fetch_add(1, Ordering::SeqCst) + 1;
    {
        let mut placement = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
        let hwnd = window.hwnd().map_err(Error::unknown)?;
        let showing = known(&app);
        let mut places = showing.places();
        places.on = true;
        places.home = unsafe { GetWindowPlacement(hwnd, &mut placement) }.ok().map(|()| placement);
    }
    let inner = app.clone();
    // The button belongs to the main thread.
    let _ = app.run_on_main_thread(snap::remove);
    window.set_fullscreen(true).map_err(Error::unknown)?;
    let screens = look(&app)?;
    watch(inner, turn, screens.clone());
    Ok(screens)
}

/// Shows the audience's window on a screen, and the main one on another if both were on the same.
#[tauri::command]
pub async fn show_open(name: String, app: AppHandle) -> Result<Screens> {
    let now = look(&app)?;
    let find = |name: &str| now.list.iter().find(|s| s.name == name).cloned();
    let screen = find(&name).ok_or_else(|| Error::unknown("no such screen"))?;
    if name == now.own {
        let other = now.audience.as_deref().and_then(find).or_else(|| now.list.iter().find(|s| s.name != name).cloned());
        let other = other.ok_or_else(|| Error::unknown("only one screen"))?;
        cover(&main(&app)?, &other)?;
        known(&app).places().own = Some(other.name);
    }
    if !known(&app).places().on {
        return look(&app);
    }
    let window = match app.get_webview_window(LABEL) {
        Some(window) => window,
        None => create(&app)?,
    };
    cover(&window, &screen)?;
    known(&app).places().audience = Some(screen);
    window.show().map_err(Error::unknown)?;
    let _ = window.set_always_on_top(true);
    let _ = main(&app)?.set_focus();
    // It may have ended while the window was being made.
    if !known(&app).places().on {
        close_audience(&app);
    }
    look(&app)
}

fn create(app: &AppHandle) -> Result<WebviewWindow> {
    let data = std::env::var_os(DATA_FOLDER).map(std::path::PathBuf::from);
    let data = data.map_or_else(|| app.path().app_local_data_dir(), Ok).map_err(Error::unknown)?;
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("show.html".into()))
        .title("Slidelight")
        .data_directory(data)
        .decorations(false)
        .shadow(false)
        .focused(false)
        .skip_taskbar(true)
        .visible(false)
        .background_color(Color(0, 0, 0, 255))
        .build()
        .map_err(Error::unknown)?;
    // A page that dies loads again, and then asks for the slide.
    let _ = window.with_webview(|webview| {
        let handler = ProcessFailedEventHandler::create(Box::new(|view, args| {
            let (Some(view), Some(args)) = (view, args) else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            unsafe { args.ProcessFailedKind(&mut kind)? };
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                unsafe { view.Reload()? };
            }
            Ok(())
        }));
        let mut token = 0;
        let _ = unsafe { webview.controller().CoreWebView2().and_then(|view| view.add_ProcessFailed(&handler, &mut token)) };
    });
    Ok(window)
}

/// Everything as it was before presenting.
#[tauri::command]
pub async fn show_end(app: AppHandle) -> Result<()> {
    let home = end(&app);
    let window = main(&app)?;
    window.set_fullscreen(false).map_err(Error::unknown)?;
    if let (Some(home), Ok(hwnd)) = (home, window.hwnd()) {
        let _ = unsafe { SetWindowPlacement(hwnd, &home) };
    }
    Ok(())
}

/// Without the main window, which may be the one that goes away.
pub fn end(app: &AppHandle) -> Option<WINDOWPLACEMENT> {
    let showing = known(app);
    showing.turn.fetch_add(1, Ordering::SeqCst);
    let home = {
        let mut places = showing.places();
        places.on = false;
        places.own = None;
        places.home.take()
    };
    close_audience(app);
    home
}

/// A page that starts again knows nothing of the presentation of the last one.
pub fn reset(app: &AppHandle) {
    if known(app).places().on {
        end(app);
        if let Ok(window) = main(app) {
            let _ = window.set_fullscreen(false);
        }
    }
}

pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        // Alt+F4 over the slide ends the presentation, as Esc does.
        WindowEvent::CloseRequested { api, .. } if window.label() == LABEL => {
            api.prevent_close();
            let _ = app.emit("show-leave", ());
        }
        WindowEvent::Destroyed if window.label() == window::LABEL => {
            end(app);
        }
        WindowEvent::Focused(_) => behind(app),
        _ => {}
    }
}

/// The slide stays over everything only while one is in Slidelight, so that another program can be shown on its screen.
fn behind(app: &AppHandle) {
    if known(app).places().audience.is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        // The focus goes from one window to the other through nobody.
        std::thread::sleep(Duration::from_millis(150));
        let ours = [window::LABEL, LABEL].iter().filter_map(|l| app.get_webview_window(l)).any(|w| w.is_focused().unwrap_or(false));
        if let Some(show) = app.get_webview_window(LABEL) {
            let _ = show.set_always_on_top(ours);
        }
    });
}
