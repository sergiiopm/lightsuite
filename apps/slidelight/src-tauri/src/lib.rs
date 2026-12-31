//! The native side of Slidelight. `commands.rs` is the way in from the interface.
//!
//! The modules of the window and of the files are the ones of Doclight, compiled from there
//! without a change until both share a crate.

#[path = "../../../doclight/src-tauri/src/allowed.rs"]
mod allowed;
#[path = "../../../doclight/src-tauri/src/browser.rs"]
mod browser;
mod commands;
mod dialogs;
/// Reading and writing files without ever leaving one half written. See `build.rs`.
#[allow(dead_code)]
mod disk {
    include!(concat!(env!("OUT_DIR"), "/disk.rs"));
}
mod documents;
mod error;
#[path = "../../../doclight/src-tauri/src/leftover.rs"]
mod leftover;
mod media;
mod output;
mod reels;
mod remains;
#[allow(dead_code)]
#[path = "../../../doclight/src-tauri/src/page.rs"]
mod page;
#[allow(dead_code)]
#[path = "../../../doclight/src-tauri/src/recent.rs"]
mod recent;
#[path = "../../../doclight/src-tauri/src/snap.rs"]
mod snap;
mod screens;
#[path = "../../../doclight/src-tauri/src/spelling.rs"]
mod spelling;
mod system;
mod trouble;
#[path = "../../../doclight/src-tauri/src/window.rs"]
mod window;

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, WebviewWindowBuilder};

use allowed::Allowed;
use commands::Startup;
use documents::Store;
use recent::RecentFiles;

/// Runs apart from the user's Slidelight, with its own data and its own single instance.
const DATA_FOLDER: &str = "SLIDELIGHT_DATA_DIR";
/// WebView2 can take long after a cold boot, but sometimes it never answers.
const WEBVIEW_PATIENCE: Duration = Duration::from_secs(30);
const LOOK_FOR_CHANGES: Duration = Duration::from_secs(2);

/// Files named in a command line, with relative paths resolved from `folder`. Also those of other
/// types, so that the interface says why they do not open.
fn files_in(arguments: &[String], folder: &Path) -> Vec<String> {
    let files = arguments.iter().skip(1).filter(|a| !a.starts_with('-')).map(|a| a.trim_matches('"'));
    files.filter(|a| !a.is_empty()).map(|a| folder.join(a).to_string_lossy().into_owned()).collect()
}

/// Asking for date and size every few seconds also works on network and cloud
/// folders, where change notifications are not reliable.
fn watch_files(app: tauri::AppHandle, store: Arc<Store>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(LOOK_FOR_CHANGES);
        for change in store.changes() {
            let _ = app.emit("file-changed", change);
        }
    });
}

/// Ends the app with a message unless the webview is ready in time. Otherwise it would
/// stay alive without a window, and every later launch would hand its files to it.
fn expect_webview() -> mpsc::Sender<()> {
    let (ready, wait) = mpsc::channel();
    std::thread::spawn(move || {
        if wait.recv_timeout(WEBVIEW_PATIENCE).is_err() {
            system::stop_without_webview("");
        }
    });
    ready
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let own = std::env::var_os(DATA_FOLDER).map(PathBuf::from);
    let data = own.map_or_else(|| app.path().app_local_data_dir(), Ok)?;
    std::fs::create_dir_all(&data)?;
    let store = Arc::new(Store::new(data.join("recovery")));
    let drops = Arc::new(page::Drops::default());
    let here = std::env::current_dir().unwrap_or_default();
    let arguments: Vec<String> = std::env::args_os().map(|a| a.to_string_lossy().into_owned()).collect();
    app.manage(store.clone());
    app.manage(drops.clone());
    app.manage(screens::Showing::default());
    let recent = Arc::new(RecentFiles::new(data.join("recent.json")));
    let known = recent.clone();
    std::thread::spawn(move || remains::clear(known.list().into_iter().map(|r| r.path)));
    app.manage(recent);
    app.manage(window::WindowState::new(data.join("window.json")));
    let files = files_in(&arguments, &here);
    let allowed = Allowed::default();
    allowed.add(&files);
    app.manage(Arc::new(allowed));
    app.manage(Startup(Mutex::new(files)));

    let config = app.config().app.windows.first().ok_or("no window in tauri.conf.json")?;
    leftover::clear(&data);
    let ready = expect_webview();
    let window = WebviewWindowBuilder::from_config(app.handle(), config)?
        .data_directory(data)
        // For the paste command of the menus. The page only ever runs our own code.
        .enable_clipboard_access()
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Started {
                window::reset(window.app_handle());
                screens::reset(window.app_handle());
            }
        })
        .build()
        .unwrap_or_else(|error| system::stop_without_webview(&error.to_string()));
    browser::turn_off_keys(&window);
    let _ = ready.send(());
    window::restore(&window);
    window::show_soon(&window);
    page::listen_to_drops(&window, drops)?;
    browser::listen_to_failures(&window)?;
    watch_files(app.handle().clone(), store);
    Ok(())
}

/// One instance for each data folder, however its path is written.
fn own_instance(data: &Path) -> String {
    // Only a folder that exists has a single name.
    let _ = std::fs::create_dir_all(data);
    let mut hash = DefaultHasher::new();
    disk::identity(data).hash(&mut hash);
    format!(".test{:x}", hash.finish())
}

pub fn run() {
    let mut context = tauri::generate_context!();
    if let Some(folder) = std::env::var_os(DATA_FOLDER) {
        context.config_mut().identifier.push_str(&own_instance(Path::new(&folder)));
    }
    tauri::Builder::default()
        // First, so that a second launch ends before doing anything else.
        .plugin(tauri_plugin_single_instance::init(|app, arguments, folder| {
            let files = files_in(&arguments, Path::new(&folder));
            if !files.is_empty() {
                app.state::<Arc<Allowed>>().add(&files);
                app.state::<Startup>().add(files);
                let _ = app.emit("open-files", ());
            }
            window::focus(app);
        }))
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, |context, request, responder| {
            let store = context.app_handle().state::<Arc<Store>>().inner().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(media::respond(&store, &request)));
        })
        .setup(setup)
        .on_window_event(|window, event| {
            screens::on_event(window, event);
            if window.label() == window::LABEL {
                window::on_event(window, event);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::new_deck,
            commands::open_deck,
            commands::reload_deck,
            commands::close_deck,
            commands::save_deck,
            commands::deck_edit,
            commands::deck_undo,
            commands::deck_redo,
            commands::deck_fit,
            commands::deck_render,
            commands::deck_previews,
            commands::stash_media,
            commands::deck_theme,
            commands::deck_looks,
            commands::deck_layouts,
            commands::deck_shapes,
            commands::deck_texts,
            commands::deck_read,
            commands::deck_preview,
            commands::deck_copy,
            commands::deck_carry,
            commands::deck_adopt,
            commands::slide_styles,
            commands::shape_outlines,
            commands::deck_lacks,
            commands::deck_reels,
            commands::deck_remarks,
            commands::existing_files,
            commands::pick_open,
            commands::pick_save,
            commands::dropped_paths,
            commands::recent_files,
            commands::forget_recent,
            commands::save_snapshot,
            commands::discard_snapshot,
            commands::recoveries,
            commands::open_recovery,
            commands::discard_recovery,
            commands::show_in_folder,
            commands::open_link,
            commands::check_word,
            commands::add_to_dictionary,
            commands::window_ready,
            commands::startup_files,
            commands::window_title,
            commands::window_minimize,
            commands::window_toggle_maximize,
            commands::window_is_maximized,
            commands::window_request_close,
            commands::window_guard_close,
            commands::window_close_seen,
            commands::window_destroy,
            commands::window_maximize_button,
            output::export_pdf,
            output::print_page,
            screens::show_start,
            screens::show_open,
            screens::show_end,
            commands::deck_styles,
            commands::relook,
            commands::installed_fonts,
        ])
        .run(context)
        .expect("error while running Slidelight");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_data_folder_has_one_instance() {
        let folder = disk::tests::Folder::new();
        let data = folder.0.join("data");
        let first = own_instance(&data);
        let upper = data.to_string_lossy().to_uppercase();
        for same in [folder.0.join(".").join("data"), data.join(""), data.join("..").join("data"), upper.replace('\\', "/").into()] {
            assert_eq!(own_instance(&same), first, "{same:?}");
        }
        assert_ne!(own_instance(&folder.0.join("other")), first);
    }

    #[test]
    fn a_command_line_can_hold_several_documents() {
        let arguments = ["slidelight.exe", "--flag", "\"C:\\Datos\\Oferta.PPTX\"", "notas.md", "C:\\x.xlsx", ""].map(String::from);
        assert_eq!(files_in(&arguments, Path::new("D:\\aquí")), ["C:\\Datos\\Oferta.PPTX", "D:\\aquí\\notas.md", "C:\\x.xlsx"]);
    }
}
