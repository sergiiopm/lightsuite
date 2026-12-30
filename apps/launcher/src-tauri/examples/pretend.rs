//! A false installer, uninstaller and app, for the tests of the launcher. What it is depends on its name:
//!
//! - `<product>_<version>_x64-setup.exe /S`: copies itself as the app and as `uninstall.exe` in the folder of the test, and
//!   writes in the key of the test. With `/R` it starts the app, with what goes after `/ARGS`.
//! - `uninstall.exe /S`: goes on in a copy of itself and ends at once, as the real one.
//! - `<app>.exe [document]`: an app, which stays open for as long as it is told.
//!
//! It does nothing without the folder and the key of a test. `pretend.txt` in the folder of the test says how it goes, a
//! line for each: `slow <ms>`, `half` (the installer ends without a key), `keeps` (the one of Doclight leaves its beta there),
//! `stays <ms>` and `crash` for the app. What was run is written in `ran.txt`.
#![windows_subsystem = "windows"]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use windows::core::HSTRING;
use windows::Win32::System::Registry::{RegDeleteTreeW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};

/// What an exe has inside to say its version. See `version.rs`.
fn stamp(version: &str) -> Vec<u8> {
    let wide = |text: &str| text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect::<Vec<u8>>();
    let mut block = [&[0, 0, 52, 0, 0, 0], &wide("VS_VERSION_INFO")[..], &[0, 0], &0xfeef_04bd_u32.to_le_bytes(), &[0; 48]].concat();
    block.extend([&[0; 6], &wide("ProductVersion")[..]].concat());
    block.resize(block.len().next_multiple_of(4), 0);
    block.extend(wide(version));
    let size = block.len() as u16;
    block[..2].copy_from_slice(&size.to_le_bytes());
    block
}

fn main() {
    let folder = PathBuf::from(std::env::var_os("LIGHTSUITE_DATA_DIR").expect("a folder"));
    let key = format!("Software\\LightsuiteTest\\{}", std::env::var("LIGHTSUITE_TEST_KEY").expect("a key"));
    let exe = std::env::current_exe().unwrap();
    let name = exe.file_name().unwrap().to_string_lossy().into_owned();
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let orders = std::fs::read_to_string(folder.join("pretend.txt")).unwrap_or_default();
    let order = |word: &str| orders.lines().find_map(|line| line.strip_prefix(word)).map(|rest| rest.trim().parse().unwrap_or(0u64));
    let pause = |word: &str| std::thread::sleep(Duration::from_millis(order(word).unwrap_or(0)));
    let note = |what: &str| {
        let mut file = std::fs::OpenOptions::new().append(true).create(true).open(folder.join("ran.txt")).unwrap();
        file.write_all(format!("{what}\n").as_bytes()).unwrap();
    };
    if let Some((product, rest)) = name.split_once('_').filter(|_| name.ends_with("-setup.exe")) {
        let version = rest.split('_').next().unwrap();
        note(&format!("begin {product} {version} {}", arguments.join(" ")));
        pause("slow");
        let home = folder.join(product);
        std::fs::create_dir_all(&home).unwrap();
        let mut bytes = std::fs::read(&exe).unwrap();
        bytes.resize(bytes.len().next_multiple_of(4), 0);
        bytes.extend(stamp(version));
        let app = format!("{}.exe", product.to_lowercase().replace(' ', "-"));
        let renews = arguments.iter().any(|given| given == "/R");
        // The real one ends who asked for it, which here ends by itself.
        for _ in 0..if renews { 50 } else { 0 } {
            if !home.join(&app).exists() || std::fs::OpenOptions::new().write(true).open(home.join(&app)).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        for file in [app.as_str(), "uninstall.exe"] {
            // The real one also skips what it cannot write, and goes on.
            let _ = std::fs::write(home.join(file), &bytes);
        }
        if order("half").is_none() {
            let quoted = |path: &Path| format!("\"{}\"", path.display());
            let values = [
                ("DisplayVersion", version.into()),
                ("InstallLocation", quoted(&home)),
                ("UninstallString", quoted(&home.join("uninstall.exe"))),
            ];
            for (name, text) in values {
                let text: Vec<u16> = text.encode_utf16().chain([0]).collect();
                let key = HSTRING::from(format!("{key}\\{product}"));
                let _ = unsafe {
                    RegSetKeyValueW(
                        HKEY_CURRENT_USER,
                        &key,
                        &HSTRING::from(name),
                        REG_SZ.0,
                        Some(text.as_ptr().cast()),
                        text.len() as u32 * 2,
                    )
                };
            }
            // The real one takes the place of the beta, whose line in the list is the last to go.
            if product == "Doclight" && order("keeps").is_none() {
                let _ = std::fs::remove_dir_all(folder.join("Doclight Beta"));
                let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(format!("{key}\\Doclight Beta"))) };
            }
        }
        note(&format!("end {product}"));
        if renews {
            let given = arguments.iter().skip_while(|given| *given != "/ARGS").skip(1);
            std::process::Command::new(home.join(app)).args(given).spawn().map(drop).unwrap();
        }
    } else if name == "uninstall.exe" {
        let home = exe.parent().unwrap();
        let copy = folder.join("Un_A.exe");
        std::fs::copy(&exe, &copy).unwrap();
        std::process::Command::new(&copy).arg(home).spawn().unwrap();
        // The real one answers with an error too.
        std::process::exit(2);
    } else if name == "Un_A.exe" {
        let home = PathBuf::from(&arguments[0]);
        let product = home.file_name().unwrap().to_string_lossy().into_owned();
        std::thread::sleep(Duration::from_millis(700));
        let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(format!("{key}\\{product}"))) };
        std::fs::remove_dir_all(&home).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        note(&format!("uninstalled {product}"));
    } else {
        note(&format!("open {name} {}", arguments.join("|")));
        if order("crash").is_some() {
            std::process::exit(5);
        }
        pause("stays");
    }
}
