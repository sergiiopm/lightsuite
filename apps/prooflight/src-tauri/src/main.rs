#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The processes that read and write PDF files are this same program. See `docs/pdf/ARCHITECTURE.md`.
    let arguments: Vec<String> = std::env::args_os().map(|a| a.to_string_lossy().into_owned()).collect();
    if arguments.get(1).is_some_and(|a| a == "child") {
        std::process::exit(i32::from(pdf::child::serve(&arguments[2..]).is_err()));
    }
    prooflight_lib::run()
}
