//! The processes apart, against a child that a hostile file has taken over. This program plays both parts, so it has no
//! test harness: started with `child` it is the attacker. Nothing here needs PDFium.

#![cfg(windows)]

use pdf::child::{serve, write_unchecked, Child, Lock};
use pdf::work::Work;
use pdf::{limits, Error};
use std::io::{Read, Write};
use std::path::Path;
use windows_sys::Win32::Foundation::{DuplicateHandle, HANDLE};
use windows_sys::Win32::System::Memory::*;
use windows_sys::Win32::System::Threading::GetCurrentProcess;

const SECRET: &[u8] = b"%PDF of another person";

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("child") if args[2] == "write" => std::process::exit(i32::from(serve(&args[2..]).is_err())),
        Some("child") => attack(&args),
        _ => {
            for (name, test) in [
                ("a child sees its own document and no other", sees_only_its_own as fn()),
                ("writing apart gives the same as here", writes_apart),
                ("writing apart has a limit of memory", writing_is_limited),
            ] {
                test();
                println!("test {name} ... ok");
            }
        }
    }
}

/// Every handle it could have, tried for reading and for writing, and then its own document.
fn attack(args: &[String]) {
    Lock::Low.apply().unwrap();
    let number = |i: usize| args[i].parse::<usize>().unwrap();
    let (file, canvas) = (number(6), number(7));
    let map = |handle: HANDLE, rights: u32| unsafe { MapViewOfFile(handle, rights, 0, 0, 16).Value.cast::<u8>() };
    let mut told = String::new();
    for handle in (4..0x10000).step_by(4).filter(|h| ![file, canvas].contains(h)) {
        for rights in [FILE_MAP_READ, FILE_MAP_WRITE] {
            if !map(handle as HANDLE, rights).is_null() {
                told += &format!("maps the foreign handle {handle}; ");
            }
        }
    }
    let own = map(file as HANDLE, FILE_MAP_READ);
    if own.is_null() {
        told += "cannot read its own; ";
    }
    if !map(file as HANDLE, FILE_MAP_WRITE).is_null() {
        told += "writes on its own; ";
    }
    for rights in [FILE_MAP_WRITE, FILE_MAP_ALL_ACCESS] {
        let (me, mut more) = (unsafe { GetCurrentProcess() }, std::ptr::null_mut());
        if unsafe { DuplicateHandle(me, file as HANDLE, me, &mut more, rights, 0, 0) } != 0 && !map(more, rights).is_null() {
            told += "gives itself the right to write; ";
        }
    }
    let mut old = 0;
    if !own.is_null() && unsafe { VirtualProtect(own.cast(), 16, PAGE_READWRITE, &mut old) } != 0 {
        told += "makes its view writable; ";
    }
    let (mut input, mut output) = (std::io::stdin(), std::io::stdout());
    let mut size = [0; 8];
    let mut answer = [vec![0], 1u64.to_le_bytes().to_vec()].concat();
    while input.read_exact(&mut size).is_ok() {
        input.read_exact(&mut vec![0; u64::from_le_bytes(size) as usize]).unwrap();
        output.write_all(&(answer.len() as u64).to_le_bytes()).and_then(|()| output.write_all(&answer)).unwrap();
        output.flush().unwrap();
        answer = [&[0], told.as_bytes()].concat();
    }
}

fn me() -> std::path::PathBuf {
    std::env::current_exe().unwrap()
}

fn sees_only_its_own() {
    let open = |file: &[u8]| Child::open(&me(), Path::new("none"), file, None, Lock::Low, 512 << 20).unwrap();
    // The first is open while the others start, some at the same time.
    let mut first = open(SECRET);
    let told = std::thread::scope(|s| {
        let many: Vec<_> = (0..4).map(|_| s.spawn(|| open(b"%PDF hostile").text(0).unwrap())).collect();
        many.into_iter().map(|t| t.join().unwrap()).collect::<String>()
    });
    assert_eq!((told, first.text(0).unwrap()), (String::new(), String::new()));
}

fn page(more: &str) -> Vec<u8> {
    format!(
        "%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n\
         3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj\n{more}trailer<</Root 1 0 R>>\n%%EOF"
    )
    .into_bytes()
}

fn done(words: &[&str], files: Vec<Vec<u8>>, apart: bool) -> pdf::Result<Vec<(Vec<u8>, Vec<String>)>> {
    let mut out = Vec::new();
    let words = words.iter().map(|w| w.to_string()).collect();
    let mut work = Work { words, files, password: None, pdfium: Path::new("none") };
    let ready = |o: pdf::Outcome| {
        out.push((o.bytes, o.lost));
        Ok(())
    };
    if apart {
        // The other process it would start to compare is, in this program, the one that attacks.
        let files = std::mem::take(&mut work.files);
        write_unchecked(&me(), work, &files, ready)?;
    } else {
        work.run(ready)?;
    }
    Ok(out)
}

fn writes_apart() {
    for (words, count) in [(&["join"][..], 2), (&["split", "1", "1"], 1), (&["order", "1"], 1)] {
        let files = || vec![page(""); count];
        assert_eq!(done(words, files(), true).unwrap(), done(words, files(), false).unwrap());
    }
    assert!(matches!(done(&["order", "7"], vec![page("")], true), Err(Error::Refused(why)) if why.contains("not a list")));
}

/// Twenty packs of objects in two megabytes, that ask for two gigabytes. And one that hides from the first look, with
/// numbers that take twenty times their size.
fn writing_is_limited() {
    let pack = |mega: usize, fill: &[u8]| {
        let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
        z.write_all(b"20 0 [").unwrap();
        let piece = fill.repeat((1 << 20) / fill.len());
        (0..mega).for_each(|_| z.write_all(&piece).unwrap());
        z.finish().unwrap()
    };
    let file = |packs: usize, packed: &[u8]| {
        let mut out = b"%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n\
            3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj\n"
            .to_vec();
        for id in 100..100 + packs {
            let settings = format!("{id} 0 obj<</Type/Obj#53tm/N 1/First 5/Filter/FlateDecode/Length {}>>stream\n", packed.len());
            out.extend([settings.as_bytes(), packed, b"\nendstream endobj\n"].concat());
        }
        out.extend(b"trailer<</Root 1 0 R>>\n%%EOF");
        out
    };
    let bomb = file(20, &pack(60, b" "));
    assert!(matches!(done(&["order", "1"], vec![bomb], true), Err(Error::Refused(why)) if why.contains("just to open it")));
    let numbers = file(4, &pack(60, b"1 "));
    let made = done(&["order", "1"], vec![numbers.clone()], true);
    println!("  {} KB of numbers: {:?}", numbers.len() >> 10, made.as_ref().map(|m| m.len()));
    assert!(matches!(made, Err(Error::Refused(why)) if why.contains(&format!("{} MB", limits::writing(numbers.len()) >> 20))));
}
