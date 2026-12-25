//! `json2docx original.docx edited.json out.docx`

use std::process::ExitCode;
use std::time::Instant;

use docx::model::{DocumentParts, Node};

#[derive(serde::Deserialize)]
struct Edited {
    body: Node,
    parts: DocumentParts,
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [original, edited, output] = args.as_slice() else {
        return Err("usage: json2docx original.docx edited.json out.docx\n       original.docx may be \"blank\" for a new document".into());
    };
    let (session, _) = if original == "blank" { docx::new_blank()? } else { docx::open(std::fs::read(original)?)? };
    let edited: Edited = serde_json::from_slice(&std::fs::read(edited)?)?;
    let started = Instant::now();
    let bytes = session.save(edited.body, edited.parts)?;
    eprintln!("saved in {:.1} ms", started.elapsed().as_secs_f64() * 1e3);
    std::fs::write(output, bytes)?;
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
