fn main() {
    // Shared with Doclight: `snap.rs` needs it, or Windows refuses its layered child window.
    println!("cargo:rerun-if-changed=../../doclight/src-tauri/windows/app.manifest");
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("../../doclight/src-tauri/windows/app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("failed to run tauri-build");
}
