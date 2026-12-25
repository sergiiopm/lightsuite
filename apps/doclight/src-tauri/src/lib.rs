//! The native side of Doclight. `commands.rs` is the way in from the interface.

mod commands;
mod disk;
mod documents;
mod error;
mod legacy;
mod media;
mod page;
mod recent;
mod snap;
mod system;
mod text;
mod window;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, WebviewWindowBuilder};

use commands::{JumpList, Startup};
use documents::{Format, Store};
use recent::RecentFiles;

/// Keeps the data of a test run apart from the user's.
const DATA_FOLDER: &str = "DOCLIGHT_DATA_DIR";
const LOOK_FOR_CHANGES: Duration = Duration::from_secs(2);

/// Documents named in a command line, with relative paths resolved from `folder`.
fn files_in(arguments: &[String], folder: &Path) -> Vec<String> {
    let files = arguments.iter().skip(1).filter(|a| !a.starts_with('-')).map(|a| a.trim_matches('"'));
    files.filter(|a| Format::of(Path::new(a)).is_ok()).map(|a| folder.join(a).to_string_lossy().into_owned()).collect()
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

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let own = std::env::var_os(DATA_FOLDER).map(PathBuf::from);
    let data = own.clone().map_or_else(|| app.path().app_local_data_dir(), Ok)?;
    std::fs::create_dir_all(&data)?;
    let store = Arc::new(Store::new(data.join("recovery")));
    let drops = Arc::new(page::Drops::default());
    let here = std::env::current_dir().unwrap_or_default();
    let arguments: Vec<String> = std::env::args_os().map(|a| a.to_string_lossy().into_owned()).collect();
    app.manage(store.clone());
    app.manage(drops.clone());
    app.manage(Arc::new(RecentFiles::new(data.join("recent.json"))));
    app.manage(window::WindowState::new(data.join("window.json")));
    app.manage(JumpList(own.is_none()));
    app.manage(Startup(Mutex::new(files_in(&arguments, &here))));

    let config = app.config().app.windows.first().ok_or("no window in tauri.conf.json")?;
    let window = WebviewWindowBuilder::from_config(app.handle(), config)?
        .data_directory(data)
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Started {
                window::reset(window.app_handle());
            }
        })
        .build()?;
    window::restore(&window);
    window::show_soon(&window);
    page::listen_to_drops(&window, drops)?;
    watch_files(app.handle().clone(), store);
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        // First, so that a second launch ends before doing anything else.
        .plugin(tauri_plugin_single_instance::init(|app, arguments, folder| {
            let files = files_in(&arguments, Path::new(&folder));
            if !files.is_empty() {
                let _ = app.emit("open-files", files);
            }
            window::focus(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, |context, request, responder| {
            let store = context.app_handle().state::<Arc<Store>>().inner().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(media::respond(&store, &request)));
        })
        .setup(setup)
        .on_window_event(window::on_event)
        .invoke_handler(tauri::generate_handler![
            commands::open_document,
            commands::new_docx,
            commands::new_text,
            commands::save_docx,
            commands::save_text,
            commands::export_text,
            commands::close_document,
            commands::add_media,
            commands::read_file,
            commands::pick_open,
            commands::pick_save,
            commands::pick_folder,
            commands::dropped_paths,
            commands::recent_files,
            commands::forget_recent,
            commands::clear_recent,
            commands::save_snapshot,
            commands::discard_snapshot,
            commands::recoveries,
            commands::open_recovery,
            commands::discard_recovery,
            commands::installed_fonts,
            commands::open_external,
            commands::show_in_folder,
            commands::print_page,
            commands::export_pdf,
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
            legacy::read_file_b64,
            legacy::write_file_b64,
            legacy::take_launch_paths,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Doclight");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_line_can_hold_several_documents() {
        let arguments = ["doclight.exe", "--flag", "\"C:\\Datos\\Oferta.DOCX\"", "notas.md", "C:\\x.xlsx", ""].map(String::from);
        assert_eq!(files_in(&arguments, Path::new("D:\\aquí")), ["C:\\Datos\\Oferta.DOCX", "D:\\aquí\\notas.md"]);
    }
}
