//! `qa-save original.docx - image` prints what adding the image returns.
//! `qa-save original.docx edited.json out.docx image` saves with it.
//! The app does the same through `docx_add_media`; the engine's own command line cannot.

use docx::model::{DocumentParts, Node};

#[derive(serde::Deserialize)]
struct Edited {
    body: Node,
    parts: DocumentParts,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let usage = "usage: qa-save original.docx (- | edited.json out.docx) image";
    let original = args.first().ok_or(usage)?;
    let (mut session, _) = docx::open(std::fs::read(original)?)?;
    let info = session.add_media(std::fs::read(args.last().ok_or(usage)?)?)?;
    match args.as_slice() {
        [_, dash, _] if dash == "-" => println!("{}", serde_json::to_string(&info)?),
        [_, edited, out, _] => {
            let edited: Edited = serde_json::from_slice(&std::fs::read(edited)?)?;
            std::fs::write(out, session.save(edited.body, edited.parts)?)?;
        }
        _ => return Err(usage.into()),
    }
    Ok(())
}
