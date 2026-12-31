//! The native side of the launcher. `commands.rs` is the way in from the interface.
//!
//! The modules of the window are those of `crates/one-window`, and others are the ones of Doclight, compiled from there without a change.

mod background;
#[path = "../../../../crates/one-window/browser.rs"]
mod browser;
mod carried;
mod commands;
#[allow(dead_code)]
#[path = "../../../doclight/src-tauri/src/disk.rs"]
mod disk;
mod documents;
#[allow(dead_code)]
mod error;
mod installed;
#[path = "../../../doclight/src-tauri/src/leftover.rs"]
mod leftover;
mod net;
mod place;
mod processes;
#[allow(dead_code)]
#[path = "../../../doclight/src-tauri/src/recent.rs"]
mod recent;
mod renewal;
mod signed;
#[path = "../../../../crates/one-window/snap.rs"]
mod snap;
mod suite;
mod system;
mod version;
#[allow(dead_code)]
#[path = "../../../../crates/one-window/window.rs"]
mod window;

use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{mpsc, Arc};
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, RunEvent, WebviewWindowBuilder, WindowEvent};

use carried::Carried;
use place::Place;
use renewal::{Renewal, Then};
use suite::{News, Suite};

/// WebView2 can take long after a cold boot, but sometimes it never answers.
const WEBVIEW_PATIENCE: Duration = Duration::from_secs(30);
/// Four keys and four small files. An app can also be installed or uninstalled without Lightsuite.
const LOOK: Duration = Duration::from_secs(2);
/// For a newer Lightsuite: once the window has settled, some times a day, and sooner if the network did not answer.
const FIRST_NEWER: Duration = Duration::from_secs(4);
const NEXT_NEWER: Duration = Duration::from_secs(6 * 60 * 60);
const NEWER_AGAIN: Duration = Duration::from_secs(10 * 60);
const DATA: &str = "com.lightsuite.beta";

/// Ends the app with a message unless the webview is ready in time. Otherwise it would
/// stay alive without a window, and every later launch would hand over to it.
fn expect_webview() -> mpsc::Sender<()> {
    let (ready, wait) = mpsc::channel();
    std::thread::spawn(move || {
        if wait.recv_timeout(WEBVIEW_PATIENCE).is_err() {
            system::stop_without_webview("");
        }
    });
    ready
}

fn setup(app: &mut tauri::App, place: Place) -> Result<(), Box<dyn std::error::Error>> {
    let data = place.local.join(DATA);
    std::fs::create_dir_all(&data)?;
    let handle = app.handle().clone();
    let (carried, renewal) = (Carried::of(&place), Renewal::new(&place));
    let suite = Suite::start(place, carried, renewal, move |news| match news {
        News::Changed(snapshot) => _ = handle.emit("suite", snapshot),
        News::Trouble(trouble) => _ = handle.emit("trouble", trouble),
        News::Finished => handle.exit(0),
    });
    app.manage(suite.clone());
    app.manage(Arc::new(documents::Store));
    app.manage(window::WindowState::new(data.join("window.json")));

    let config = app.config().app.windows.first().ok_or("no window in tauri.conf.json")?;
    leftover::clear(&data);
    let ready = expect_webview();
    let window = WebviewWindowBuilder::from_config(app.handle(), config)?
        .data_directory(data)
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Started {
                window::reset(window.app_handle());
            }
        })
        .build()
        .unwrap_or_else(|error| system::stop_without_webview(&error.to_string()));
    browser::turn_off_keys(&window);
    let _ = ready.send(());
    window::restore(&window);
    window::show_soon(&window);
    browser::listen_to_failures(&window)?;
    let newer = suite.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_NEWER);
        newer.repair();
        loop {
            std::thread::sleep(if newer.look_for_newer().is_some() { NEXT_NEWER } else { NEWER_AGAIN });
        }
    });
    std::thread::spawn(move || loop {
        std::thread::sleep(LOOK);
        if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
            suite.look();
        }
    });
    Ok(())
}

pub fn run() {
    let place = Place::read();
    if Then::given() == Some(Then::Background) {
        return place.map(background::run).unwrap_or_default();
    }
    let mut context = tauri::generate_context!();
    let Some(place) = place else { system::stop_without_webview("LOCALAPPDATA") };
    if place.test {
        // Apart from the Lightsuite of who uses the PC, and one for each folder.
        let _ = std::fs::create_dir_all(&place.local);
        let mut hash = DefaultHasher::new();
        disk::identity(&place.local).hash(&mut hash);
        context.config_mut().identifier.push_str(&format!(".test{:x}", hash.finish()));
    }
    tauri::Builder::default()
        // First, so that a second launch ends before doing anything else.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(suite) = app.try_state::<Arc<Suite>>() {
                // It was closed and still had work to do.
                suite.stay();
            }
            if let Some(window) = window::main(app) {
                let _ = window.show();
            }
            window::focus(app);
        }))
        .setup(move |app| setup(app, place))
        .on_window_event(|window, event| {
            if window.label() != window::LABEL {
                return;
            }
            window::on_event(window, event);
            if let WindowEvent::CloseRequested { api, .. } = event {
                // What is being installed ends, and what is in line too, without the window.
                if window.state::<Arc<Suite>>().leave() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::suite,
            commands::act,
            commands::open_app,
            commands::open_document,
            commands::renew,
            commands::window_ready,
            commands::window_minimize,
            commands::window_toggle_maximize,
            commands::window_is_maximized,
            commands::window_request_close,
            commands::window_maximize_button,
        ])
        .build(context)
        .expect("error while starting Lightsuite")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Nobody needs this one any more. If Windows is ending, there will be another time.
                if let Some(suite) = app.try_state::<Arc<Suite>>().filter(|_| !system::is_ending()) {
                    suite.renew_at_the_end();
                }
            }
        });
}
