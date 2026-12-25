//! Opens each file with lopdf and saves it again, to see how much of the corpus it understands.
//! `cargo run --release --example lopdf_roundtrip -- <out folder> <files, or file::password>...`
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let out = std::path::PathBuf::from(args.next().expect("out folder"));
    std::fs::create_dir_all(&out).unwrap();
    for arg in args {
        let (file, password) = arg.split_once("::").map_or((arg.as_str(), None), |(f, p)| (f, Some(p)));
        let path = std::path::Path::new(file);
        let start = Instant::now();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let result = std::panic::catch_unwind(|| {
            let mut doc = match password {
                Some(password) => lopdf::Document::load_with_password(path, password),
                None => lopdf::Document::load(path),
            }
            .map_err(|e| format!("open: {e}"))?;
            let pages = doc.get_pages().len();
            doc.save(out.join(&name)).map_err(|e| format!("save: {e}"))?;
            Ok::<_, String>(pages)
        });
        let ms = start.elapsed().as_millis();
        match result {
            Ok(Ok(pages)) => println!("ok\t{name}\t{pages} pages\t{ms} ms"),
            Ok(Err(error)) => println!("ERROR\t{name}\t{error}\t{ms} ms"),
            Err(_) => println!("PANIC\t{name}\t\t{ms} ms"),
        }
    }
}
