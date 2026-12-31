#[cfg(windows)]
#[path = "../../../doclight/src-tauri/src/browser.rs"]
mod browser;
// Phase 1 contract stubs: remove the `allow`s once each module is wired in.
#[allow(dead_code)]
mod charts;
// `pub` + `doc(hidden)` only so the integration tests and benches in
// `src-tauri/tests/` and `src-tauri/benches/` (WS5) can reach the backends;
// not a public API.
#[doc(hidden)]
pub mod csv_store;
#[doc(hidden)]
pub mod engine;
mod files;
#[cfg(windows)]
mod print;
mod region;
// The one of Doclight, until the suite shares its window (docs/sheetlight/DESIGN.md).
#[cfg(windows)]
#[path = "../../../doclight/src-tauri/src/snap.rs"]
mod snap;
#[cfg(windows)]
#[path = "../../../doclight/src-tauri/src/leftover.rs"]
mod leftover;
#[cfg(windows)]
#[path = "../../../doclight/src-tauri/src/print_window.rs"]
mod print_window;
#[cfg(windows)]
mod system;
/// The list that the launcher of the suite reads. The interface has its own.
#[allow(dead_code)]
#[path = "../../../doclight/src-tauri/src/recent.rs"]
mod recent;
/// What `recent` takes from Doclight, and `print_window`, and their tests with those of `leftover`.
mod documents {
    pub fn name(path: &std::path::Path) -> String {
        path.file_name().unwrap_or_default().to_string_lossy().into_owned()
    }
}
mod disk {
    pub use crate::files::atomic_write as write_own;

    /// Milliseconds since 1970.
    pub fn now() -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
    }

    #[cfg(test)]
    pub mod tests {
        use std::sync::atomic::{AtomicU32, Ordering};

        pub struct Folder(pub std::path::PathBuf);
        impl Folder {
            pub fn new() -> Self {
                static NEXT: AtomicU32 = AtomicU32::new(0);
                let folder = std::env::temp_dir().join(format!("sheetlight-test-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
                std::fs::create_dir_all(&folder).unwrap();
                Self(folder)
            }
            pub fn file(&self, name: &str, bytes: &[u8]) {
                std::fs::write(self.0.join(name), bytes).unwrap();
            }
        }
        impl Drop for Folder {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
    }
}
#[allow(dead_code)]
#[doc(hidden)]
pub mod xlsx_package;

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, WebviewWindowBuilder};

/// Runs apart from the user's Sheetlight, with its own data and its own single instance (tests).
const DATA_FOLDER: &str = "SHEETLIGHT_DATA_DIR";

/// Extensions Sheetlight accepts from the command line ("Open with", double click).
const WORKBOOK_EXTENSIONS: [&str; 4] = [".xlsx", ".xlsm", ".xls", ".csv"];

/// The files that wait to be opened, those of the start and those of later ones. When several are opened at
/// once with Sheetlight closed, all but the first come before the page can listen.
struct LaunchState {
    paths: Mutex<Vec<String>>,
}

/// Since when the page has not said that it saw somebody close the window. It asks about what is not saved.
#[derive(Default)]
struct Closing(Mutex<Option<Instant>>);

impl Closing {
    /// How long the page may take to say it.
    const PATIENCE: Duration = Duration::from_secs(4);

    /// A page that hangs says nothing. Trying again later closes anyway, and what was not saved is in its copies.
    fn is_hung(&self) -> bool {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).get_or_insert_with(Instant::now).elapsed() > Self::PATIENCE
    }

    fn seen(&self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

fn workbook_paths_from_args(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .map(|arg| arg.trim().trim_matches('"'))
        .filter(|arg| {
            if arg.is_empty() || arg.starts_with('-') {
                return false;
            }
            let lower = arg.to_ascii_lowercase();
            WORKBOOK_EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
        })
        .map(ToString::to_string)
        .collect()
}

fn focus_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn take_launch_paths(state: tauri::State<LaunchState>) -> Vec<String> {
    state
        .paths
        .lock()
        .map(|mut paths| std::mem::take(&mut *paths))
        .unwrap_or_default()
}

#[tauri::command]
fn close_seen(closing: tauri::State<Closing>) {
    closing.seen();
}

#[tauri::command(async)]
fn add_recent(path: PathBuf, recent: tauri::State<recent::RecentFiles>) {
    recent.add(&path);
}

#[tauri::command(async)]
fn forget_recent(path: PathBuf, recent: tauri::State<recent::RecentFiles>) {
    recent.forget(&path);
}

#[tauri::command(async)]
fn clear_recent(recent: tauri::State<recent::RecentFiles>) {
    recent.clear();
}

/// One instance for each data folder.
fn own_instance(data: &Path) -> String {
    let mut hash = DefaultHasher::new();
    data.hash(&mut hash);
    format!(".test{:x}", hash.finish())
}

/// Where the interface draws the maximize button, or nothing while it is covered.
#[cfg(windows)]
#[tauri::command]
fn window_maximize_button(area: Option<snap::Area>, app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    let Some(area) = area else {
        snap::remove();
        return Ok(());
    };
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    snap::set(&app, hwnd, scale, area).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
#[tauri::command]
fn window_maximize_button() {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    let own = std::env::var_os(DATA_FOLDER).map(PathBuf::from);
    if let Some(folder) = &own {
        context.config_mut().identifier.push_str(&own_instance(folder));
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // A second launch ("Open with" while running) hands its files to this
        // window instead of starting another instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let paths = workbook_paths_from_args(&argv);
            if !paths.is_empty() {
                if let Ok(mut waiting) = app.state::<LaunchState>().paths.lock() {
                    waiting.extend(paths);
                }
                let _ = app.emit("open-files", ());
            }
            focus_main(app);
        }))
        .setup(move |app| {
            let args: Vec<String> = std::env::args().collect();
            app.manage(LaunchState {
                paths: Mutex::new(workbook_paths_from_args(&args)),
            });
            app.manage(Closing::default());
            let data = own.clone().map_or_else(|| app.path().app_local_data_dir(), Ok)?;
            app.manage(recent::RecentFiles::new(data.join("recent.json")));
            app.manage(engine::commands::start_engine(app.handle().clone(), data.join("recovery")));
            #[cfg(windows)]
            {
                leftover::clear(&data);
                print_window::without_headers(&data);
            }
            let config = app.config().app.windows.first().ok_or("no window in tauri.conf.json")?;
            // For the paste commands of the menus. The page only ever runs our own code.
            let mut window = WebviewWindowBuilder::from_config(app.handle(), config)?.enable_clipboard_access().on_page_load(|window, load| {
                // A page that loads again, as after a crash, has no workbooks.
                if load.event() == PageLoadEvent::Started {
                    window.state::<engine::actor::Engine>().abandon();
                    window.state::<Closing>().seen();
                    #[cfg(windows)]
                    snap::remove();
                }
            });
            if let Some(folder) = own {
                window = window.data_directory(folder);
            }
            let window = window.build();
            #[cfg(windows)]
            {
                let window = window.unwrap_or_else(|error| system::stop_without_webview(&error.to_string()));
                browser::turn_off_keys(&window);
                browser::listen_to_failures(&window)?;
            }
            #[cfg(not(windows))]
            window?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { .. } => {
                if window.state::<Closing>().is_hung() {
                    let _ = window.destroy();
                }
            }
            #[cfg(windows)]
            tauri::WindowEvent::Resized(_) => snap::place(None),
            #[cfg(windows)]
            tauri::WindowEvent::ScaleFactorChanged { scale_factor, .. } => snap::place(Some(*scale_factor)),
            #[cfg(windows)]
            tauri::WindowEvent::Destroyed => snap::remove(),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            window_maximize_button,
            take_launch_paths,
            close_seen,
            add_recent,
            forget_recent,
            clear_recent,
            region::system_region,
            #[cfg(windows)]
            print::export_pdf,
            engine::commands::engine_new_document,
            engine::commands::engine_open_document,
            engine::commands::engine_get_document_info,
            engine::commands::engine_save_document,
            engine::commands::engine_close_document,
            engine::commands::engine_recoveries,
            engine::commands::engine_open_recovery,
            engine::commands::engine_discard_recovery,
            engine::commands::engine_get_sheet_info,
            engine::commands::engine_fetch_blocks,
            engine::commands::engine_get_styles,
            engine::commands::engine_find_data_edge,
            engine::commands::engine_get_column_text_samples,
            engine::commands::engine_get_cell,
            engine::commands::engine_get_range_values,
            engine::commands::engine_get_selection_stats,
            engine::commands::engine_find,
            engine::commands::engine_get_filter_values,
            engine::commands::engine_cell_rule,
            engine::commands::engine_check_rule,
            engine::commands::engine_format_rules,
            engine::commands::engine_preview_formats,
            engine::commands::engine_list_at,
            engine::commands::engine_sums_at,
            engine::commands::engine_set_region,
            engine::commands::engine_get_charts,
            engine::commands::engine_get_pictures,
            engine::commands::engine_get_page_setup,
            engine::commands::engine_get_row_fits,
            engine::commands::engine_get_picture,
            engine::commands::engine_apply,
            engine::commands::engine_undo,
            engine::commands::engine_redo,
            engine::commands::engine_copy,
            engine::commands::engine_clipboard_spreadsheet,
            engine::commands::engine_list_functions
        ])
        .run(context)
        .expect("error while running Sheetlight");
}

#[cfg(test)]
mod tests {
    use super::workbook_paths_from_args;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn keeps_only_workbook_paths() {
        let paths = workbook_paths_from_args(&args(&[
            "sheetlight.exe",
            "--flag",
            "\"C:\\Datos\\Presupuesto.XLSX\"",
            "C:\\Datos\\notas.txt",
            "C:\\Datos\\antiguo.xls",
            "C:\\Datos\\ventas.csv",
        ]));
        assert_eq!(
            paths,
            vec![
                "C:\\Datos\\Presupuesto.XLSX",
                "C:\\Datos\\antiguo.xls",
                "C:\\Datos\\ventas.csv",
            ]
        );
    }
}
