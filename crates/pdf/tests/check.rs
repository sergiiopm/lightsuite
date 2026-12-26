//! The comparison that every result goes through, with PDFium. It needs `PDFIUM_DLL`, and without it there is nothing to
//! prove and it says so.

#![cfg(windows)]

use pdf::check::{Known, Originals};
use pdf::child::write;
use pdf::work::Work;
use pdf::{Error, Outcome};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

const PROGRAM: &str = env!("CARGO_BIN_EXE_pdf-spike");

fn pdfium() -> Option<PathBuf> {
    let path = std::env::var_os("PDFIUM_DLL").map(PathBuf::from).filter(|p| p.exists());
    if path.is_none() {
        println!("not proved: PDFIUM_DLL is not there");
    }
    path
}

/// Three pages. Each has a word, a note and a link to the page that `to` says.
fn file(words: [&str; 3], to: [usize; 3]) -> Vec<u8> {
    let mut objects = vec![
        "<</Type/Catalog/Pages 2 0 R>>".to_string(),
        "<</Type/Pages/Count 3/Kids[3 0 R 4 0 R 5 0 R]/MediaBox[0 0 300 300]/Resources<</Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>".into(),
    ];
    for n in 0..3 {
        objects.push(format!(
            "<</Type/Page/Parent 2 0 R/Contents {} 0 R/Annots[<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/Dest[{} 0 R/Fit]>><</Type/Annot/Subtype/Text/Rect[9 9 20 20]/Contents(n)>>]>>",
            6 + n,
            3 + to[n]
        ));
    }
    for word in words {
        let content = format!("BT /F1 20 Tf 20 200 Td ({word}) Tj ET");
        objects.push(format!("<</Length {}>>\nstream\n{content}\nendstream", content.len()));
    }
    let (mut out, mut index) = (b"%PDF-1.7\n".to_vec(), format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1));
    for (n, body) in objects.iter().enumerate() {
        index += &format!("{:010} 00000 n \n", out.len());
        out.extend(format!("{} 0 obj\n{body}\nendobj\n", n + 1).bytes());
    }
    let start = out.len();
    out.extend(format!("{index}trailer\n<</Size {}/Root 1 0 R>>\nstartxref\n{start}\n%%EOF", objects.len() + 1).bytes());
    out
}

fn said(pdfium: &Path, words: &[&str], files: &[Vec<u8>], result: Vec<u8>) -> Result<(), String> {
    let words: Vec<String> = words.iter().map(|w| w.to_string()).collect();
    let stop = AtomicBool::new(false);
    let Known::Yes(originals) = Originals::read(Path::new(PROGRAM), pdfium, &words, files, None, &stop).unwrap() else {
        panic!("the originals are good")
    };
    originals.check(0, &Outcome { bytes: result, lost: Vec::new() }).map_err(|e| e.to_string())
}

#[test]
fn what_is_not_as_it_had_to_be_is_not_given() {
    let Some(pdfium) = pdfium() else { return };
    let good = file(["one", "two", "three"], [1, 2, 0]);
    let refused = |words: &[&str], result: Vec<u8>, why: &str| {
        let answer = said(&pdfium, words, std::slice::from_ref(&good), result);
        assert!(answer.as_ref().is_err_and(|e| e.contains(why)), "{why}: {answer:?}");
    };
    // The same with other bytes is as good.
    said(&pdfium, &["reduce", "lossless"], std::slice::from_ref(&good), [&good[..], b"\n"].concat()).unwrap();
    refused(&["reduce", "lossless"], file(["one", "tw", "three"], [1, 2, 0]), "the text of page 2 had 3 letters and has 2");
    refused(&["reduce", "lossless"], file(["one", "owt", "three"], [1, 2, 0]), "the text of page 2");
    refused(&["reduce", "lossless"], file(["one", "two", "three"], [1, 1, 0]), "a link of page 2 leads to another place");
    refused(&["order", "3,2,1"], file(["one", "two", "three"], [1, 2, 0]), "the text of page 1");
    refused(&["delete", "1"], file(["one", "two", "three"], [1, 2, 0]), "3 pages and had to have 2");
    refused(&["reduce", "lossless"], b"%PDF-1.7 nothing".to_vec(), "PDFium does not open it");
    let bare = String::from_utf8(good.clone())
        .unwrap()
        .replace("<</Type/Annot/Subtype/Text/Rect[9 9 20 20]/Contents(n)>>]", &" ".repeat(53).replacen("     ", "]    ", 1));
    refused(&["reduce", "lossless"], bare.into_bytes(), "notes or fields of kind 1");
}

#[test]
fn a_link_to_the_other_file_is_not_given() {
    let Some(pdfium) = pdfium() else { return };
    let files = [file(["one", "two", "three"], [1, 2, 0]), file(["four", "five", "six"], [1, 2, 0])];
    let mut joined = Vec::new();
    let work = Work { words: vec!["join".into()], files: files.to_vec(), password: None, pdfium: &pdfium };
    write(Path::new(PROGRAM), work, |outcome| Ok(joined = outcome.bytes)).unwrap();
    said(&pdfium, &["join"], &files, joined.clone()).unwrap();
    // The first link, to a page of the second file.
    let mut doc = pdf::object::open(&joined, None).unwrap().doc;
    let pages: Vec<_> = doc.get_pages().into_values().collect();
    let mut page = doc.get_dictionary(pages[0]).unwrap().clone();
    let mut notes = pdf::object::array(&doc, &page, b"Annots").to_vec();
    let mut link = pdf::object::dict(&doc, &notes[0]).unwrap().clone();
    link.set("Dest", vec![lopdf::Object::from(pages[4]), "Fit".into()]);
    notes[0] = link.into();
    page.set("Annots", notes);
    doc.objects.insert(pages[0], page.into());
    let answer = said(&pdfium, &["join"], &files, pdf::object::write(&mut doc).unwrap());
    assert!(answer.as_ref().is_err_and(|e| e.contains("a link of page 1")), "{answer:?}");
}

/// The order of the letters that PDFium gives follows the direction of the whole file, which is that of the first one.
#[test]
fn a_file_read_from_the_right_joins_with_another() {
    let Some(pdfium) = pdfium() else { return };
    let words = ["one, 12 (two)", "3 - 4. five", "six"];
    let mut doc = pdf::object::open(&file(words, [1, 2, 0]), None).unwrap().doc;
    doc.catalog_mut().unwrap().set("ViewerPreferences", lopdf::dictionary! { "Direction" => "R2L" });
    let (right, left) = (pdf::object::write(&mut doc).unwrap(), file(words, [1, 2, 0]));
    for files in [vec![right.clone(), left.clone()], vec![left, right]] {
        let mut joined = Vec::new();
        let work = Work { words: vec!["join".into()], files: files.clone(), password: None, pdfium: &pdfium };
        write(Path::new(PROGRAM), work, |outcome| Ok(joined = outcome.bytes)).unwrap();
        said(&pdfium, &["join"], &files, joined).unwrap();
    }
}

/// Every operation, the whole way: made in a process apart, compared, and given.
#[test]
fn what_is_as_it_had_to_be_is_given() {
    let Some(pdfium) = pdfium() else { return };
    let good = file(["one", "two", "three"], [1, 2, 0]);
    let run = |words: &[&str], file: Vec<u8>, password: Option<&str>| -> Result<Vec<Vec<u8>>, Error> {
        let (words, password) = (words.iter().map(|w| w.to_string()).collect(), password.map(str::to_owned));
        let mut out = Vec::new();
        write(Path::new(PROGRAM), Work { words, files: vec![file], password, pdfium: &pdfium }, |o| Ok(out.push(o.bytes)))?;
        Ok(out)
    };
    for words in [
        &["split", "1-2", "3"][..],
        &["delete", "2"],
        &["order", "3,1,2,1"],
        &["turn", "2", "90"],
        &["highlight", "two", "a note"],
        &["sign", "3", "50", "50"],
        &["reduce", "lossless"],
    ] {
        assert_eq!(run(words, good.clone(), None).unwrap().len(), if words[0] == "split" { 2 } else { 1 }, "{words:?}");
    }
    let locked = run(&["protect", "key"], good.clone(), None).unwrap().remove(0);
    assert!(matches!(run(&["delete", "1"], locked.clone(), None), Err(Error::Password)));
    assert_eq!(run(&["delete", "1"], locked.clone(), Some("key")).unwrap().len(), 1);
    assert_eq!(run(&["unprotect"], locked, Some("key")).unwrap().len(), 1);
}
