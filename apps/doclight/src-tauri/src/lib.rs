//! The native side of Doclight. `commands.rs` is the way in from the interface.

mod allowed;
mod browser;
mod commands;
mod disk;
mod documents;
mod drawings;
mod error;
mod leftover;
mod media;
mod office_fonts;
mod page;
mod print_window;
mod recent;
mod snap;
mod spelling;
mod system;
mod text;
mod window;

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, WebviewWindowBuilder};

use allowed::Allowed;
use commands::{JumpList, Startup};
use documents::Store;
use office_fonts::OfficeFonts;
use recent::RecentFiles;

/// Runs apart from the user's Doclight, with its own data and its own single instance.
const DATA_FOLDER: &str = "DOCLIGHT_DATA_DIR";
/// Only with the one above: another folder for the fonts of Office, to test a PC without them.
const FONT_FOLDER: &str = "DOCLIGHT_OFFICE_FONTS";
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
    let fonts = own.as_ref().and_then(|_| std::env::var_os(FONT_FOLDER)).map_or_else(OfficeFonts::default_folders, |folder| vec![folder.into()]);
    app.manage(Arc::new(OfficeFonts::new(fonts)));
    app.manage(JumpList(own.is_none()));
    let files = files_in(&arguments, &here);
    let allowed = Allowed::default();
    allowed.add(&files);
    app.manage(Arc::new(allowed));
    app.manage(Startup(Mutex::new(files)));

    let config = app.config().app.windows.first().ok_or("no window in tauri.conf.json")?;
    leftover::clear(&data);
    print_window::without_headers(&data);
    let ready = expect_webview();
    let window = WebviewWindowBuilder::from_config(app.handle(), config)?
        .data_directory(data)
        // For the paste command of the menus. The page only ever runs our own code.
        .enable_clipboard_access()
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
    if cfg!(debug_assertions) {
        // One that is being written never touches the documents of the installed one, nor hands its files to it.
        context.config_mut().identifier.push_str(".dev");
    }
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
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, |context, request, responder| {
            let app = context.app_handle();
            let (store, fonts) = (app.state::<Arc<Store>>().inner().clone(), app.state::<Arc<OfficeFonts>>().inner().clone());
            tauri::async_runtime::spawn_blocking(move || responder.respond(media::respond(&store, &fonts, &request)));
        })
        .setup(setup)
        .on_window_event(window::on_event)
        .invoke_handler(tauri::generate_handler![
            commands::open_document,
            commands::reload_document,
            commands::new_docx,
            commands::new_text,
            commands::save_docx,
            commands::save_text,
            commands::export_text,
            commands::close_document,
            commands::add_media,
            commands::copy_parts,
            commands::hold_copied,
            commands::hold_printed,
            drawings::draw_objects,
            drawings::drawing_rules,
            commands::read_file,
            commands::existing_files,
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
            commands::find_fonts,
            commands::open_external,
            commands::show_in_folder,
            commands::show_notices,
            commands::region,
            commands::check_word,
            commands::add_to_dictionary,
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
        ])
        .run(context)
        .expect("error while running Doclight");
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
        let arguments = ["doclight.exe", "--flag", "\"C:\\Datos\\Oferta.DOCX\"", "notas.md", "C:\\x.xlsx", ""].map(String::from);
        assert_eq!(files_in(&arguments, Path::new("D:\\aquí")), ["C:\\Datos\\Oferta.DOCX", "D:\\aquí\\notas.md", "C:\\x.xlsx"]);
    }
}
