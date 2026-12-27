//! Recognises a scanned file from the command line, with the same code as the app, to measure it.
//!
//!   recognise <in> <out> [password]        PROOFLIGHT_EXE is the app that is built, with pdfium.dll beside it

use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let program = std::path::PathBuf::from(std::env::var_os("PROOFLIGHT_EXE").expect("PROOFLIGHT_EXE"));
    let desk = pdf::session::Desk { pdfium: program.with_file_name("pdfium.dll"), program };
    let began = Instant::now();
    let bytes = std::fs::read(&args[0]).expect("the file");
    match prooflight_lib::recognise::whole(&desk, bytes, args.get(2).cloned(), &|_, _| true) {
        Ok((outcome, found)) => {
            println!("pages {} empty {:?} failed {:?} {:?} missing {:?} lost {:?} ms {}", found.layers.len(), found.empty, found.failed, found.why, found.missing, outcome.lost, began.elapsed().as_millis());
            std::fs::write(&args[1], outcome.bytes).expect("the result");
        }
        Err(error) => {
            println!("ERROR {error}");
            std::process::exit(1);
        }
    }
}
