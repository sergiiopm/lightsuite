fn main() {
    // Without it the exe asks for the libraries of Visual C++. See `runtime.mjs` of Prooflight.
    println!("cargo:rerun-if-env-changed=STATIC_VCRUNTIME");
    println!("cargo:rerun-if-changed=windows/app.manifest");
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows/app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run tauri-build: is `apps/` there? See apps.mjs");
}
