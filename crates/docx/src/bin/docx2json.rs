//! `docx2json in.docx out.json [--media folder] [--pretty]`

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut files = Vec::new();
    let mut media = None;
    let mut pretty = false;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--media" => media = Some(PathBuf::from(args.next().ok_or("--media needs a folder")?)),
            "--pretty" => pretty = true,
            _ => files.push(a),
        }
    }
    let [input, output] = files.as_slice() else {
        return Err(
            "usage: docx2json in.docx out.json [--media folder] [--pretty]\n       in.docx may be \"blank\" for a new document".into()
        );
    };
    let started;
    let (session, opened) = if input == "blank" {
        started = Instant::now();
        docx::new_blank()?
    } else {
        let bytes = std::fs::read(input)?;
        started = Instant::now();
        docx::open(bytes)?
    };
    let parsed = started.elapsed();
    let json = if pretty { serde_json::to_vec_pretty(&opened)? } else { serde_json::to_vec(&opened)? };
    eprintln!("opened in {:.1} ms, serialized in {:.1} ms", parsed.as_secs_f64() * 1e3, (started.elapsed() - parsed).as_secs_f64() * 1e3);
    std::fs::write(output, json)?;
    if let Some(folder) = media {
        std::fs::create_dir_all(&folder)?;
        for id in opened.parts.media.keys() {
            // Ids are part names; only the file name reaches the disk.
            let name = Path::new(id).file_name().ok_or("bad media name")?;
            if let Some((data, _)) = session.media(id)? {
                std::fs::write(folder.join(name), data)?;
            }
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
