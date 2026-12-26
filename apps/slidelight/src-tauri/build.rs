use std::path::Path;

fn main() {
    disk();
    println!("cargo:rerun-if-changed=windows/app.manifest");
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows/app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("failed to run tauri-build");
}

/// `disk.rs` is the one of Doclight, whose name is in the temporary files beside a document and in
/// the copies it rescues. Here they say Slidelight. Until both apps share a crate.
fn disk() {
    let source = "../../doclight/src-tauri/src/disk.rs";
    println!("cargo:rerun-if-changed={source}");
    let mut code = std::fs::read_to_string(source).expect("disk.rs of Doclight");
    for (theirs, ours) in [("~doclight-", "~slidelight-"), ("(Doclight ", "(Slidelight ")] {
        assert!(code.contains(theirs), "disk.rs of Doclight no longer says {theirs}");
        code = code.replace(theirs, ours);
    }
    // Comments about the whole file are not allowed where it is included.
    let code: Vec<&str> = code.lines().filter(|line| !line.starts_with("//!")).collect();
    let folder = std::env::var("OUT_DIR").expect("OUT_DIR");
    std::fs::write(Path::new(&folder).join("disk.rs"), code.join("\n")).expect("write disk.rs");
}
