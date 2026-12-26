//! A document as the window uses it, with its processes. It needs `PDFIUM_DLL`, and without it says so.

#![cfg(windows)]

use pdf::facts::Shot;
use pdf::order::{Lock, Size};
use pdf::session::{Desk, Edit, Session, Source};
use pdf::Error;
use std::path::PathBuf;
use std::sync::Arc;

fn desk() -> Option<Desk> {
    let pdfium = std::env::var_os("PDFIUM_DLL").map(PathBuf::from).filter(|p| p.exists());
    if pdfium.is_none() {
        println!("not proved: PDFIUM_DLL is not there");
    }
    Some(Desk { program: env!("CARGO_BIN_EXE_pdf-spike").into(), pdfium: pdfium? })
}

/// Pages with one word each, and a field in the first one.
fn file(words: &[&str]) -> Vec<u8> {
    let kids: String = (0..words.len()).map(|n| format!("{} 0 R ", 5 + n * 2)).collect();
    let mut objects = vec![
        "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R]/DA(/Helv 10 Tf 0 g)/DR<</Font<</Helv 3 0 R>>>>>>>>".to_string(),
        format!("<</Type/Pages/Count {}/Kids[{kids}]/MediaBox[0 0 300 400]/Resources<</Font<</F1 3 0 R>>>>>>", words.len()),
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>".into(),
        "<</Type/Annot/Subtype/Widget/FT/Tx/T(nombre)/TU(Nombre completo)/MaxLen 9/Rect[50 50 200 70]/F 4/P 5 0 R>>".into(),
    ];
    for (n, word) in words.iter().enumerate() {
        let notes = if n == 0 { "/Annots[4 0 R]" } else { "" };
        objects.push(format!("<</Type/Page/Parent 2 0 R/Contents {} 0 R{notes}>>", 6 + n * 2));
        let content = format!("BT /F1 20 Tf 50 300 Td ({word}) Tj ET");
        objects.push(format!("<</Length {}>>stream\n{content}\nendstream", content.len()));
    }
    let mut out = b"%PDF-1.7\n".to_vec();
    let mut places = Vec::new();
    for (n, object) in objects.iter().enumerate() {
        places.push(out.len());
        out.extend(format!("{} 0 obj\n{object}\nendobj\n", n + 1).bytes());
    }
    let start = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).bytes());
    places.iter().for_each(|p| out.extend(format!("{p:010} 00000 n \n").bytes()));
    out.extend(format!("trailer\n<</Size {}/Root 1 0 R>>\nstartxref\n{start}\n%%EOF\n", objects.len() + 1).bytes());
    out
}

fn words(desk: &Desk, bytes: Vec<u8>, password: Option<&str>) -> Vec<String> {
    let source = Source::open(desk, "", bytes, password.map(Into::into)).unwrap();
    (0..source.pages()).map(|p| source.facts(p).unwrap().text).collect()
}

fn edit(session: &mut Session, json: &str) {
    session.edit(serde_json::from_str::<Edit>(json).unwrap(), false).unwrap();
}

#[test]
fn a_page_is_read_drawn_and_searched() {
    let Some(desk) = desk() else { return };
    let session = Session::open(&desk, "a.pdf", file(&["uno", "El tr\\341mite", "tres"]), None).unwrap();
    let (source, _) = session.sheet(2).unwrap();
    let facts = source.facts(1).unwrap();
    assert_eq!(facts.text, "El trámite");
    assert_eq!(facts.boxes.len(), 40);
    assert!(facts.boxes[0] > 49.0 && facts.boxes[0] < 53.0, "{:?}", &facts.boxes[..4]);
    let form = &source.facts(0).unwrap().fields[0];
    assert_eq!((form.name.as_str(), form.hint.as_str(), form.limit), ("nombre", "Nombre completo", Some(9)));
    assert_eq!(form.rect, [50.0, 50.0, 200.0, 70.0]);
    let found = source.search("TRAMITE", 0).unwrap();
    assert_eq!((found.hits.len(), found.hits[0].page, found.hits[0].from, found.next), (1, 1, 3, None));
    let whole = source.shoot(&Shot { page: 1, width: 600, ..Shot::default() }).unwrap();
    assert_eq!((whole.width, whole.height), (600, 800));
    let part = source.shoot(&Shot { page: 1, width: 600, part: Some([90, 150, 200, 60]), ..Shot::default() }).unwrap();
    let row = |y: usize| &whole.pixels[((150 + y) * 600 + 90) * 4..][..800];
    assert!((0..60).all(|y| *row(y) == part.pixels[y * 800..][..800]));
    assert!(part.pixels.iter().any(|p| *p < 100));
    let turned = source.shoot(&Shot { page: 1, turn: 90, width: 800, ..Shot::default() }).unwrap();
    assert_eq!((turned.width, turned.height), (800, 600));
}

#[test]
fn a_plan_is_undone_saved_and_taken_out() {
    let Some(desk) = desk() else { return };
    let bytes = file(&["uno", "dos", "tres"]);
    let mut session = Session::open(&desk, "a.pdf", bytes.clone(), None).unwrap();
    assert_eq!(session.job().run().unwrap().bytes, bytes);
    edit(&mut session, r#"{"do":"move","sheets":[1],"to":3}"#);
    edit(&mut session, r#"{"do":"turn","sheets":[2],"by":90}"#);
    edit(&mut session, r#"{"do":"fill","source":0,"name":"nombre","value":"Ana"}"#);
    let other = Source::open(&desk, "b.pdf", file(&["cuatro", "cinco"]), None).unwrap();
    let added = session.add(Arc::new(other));
    session.edit(Edit::Insert { source: added, pages: Some(vec![1]), to: 1 }, false).unwrap();
    let view = session.view();
    assert_eq!(view.sheets.unwrap().iter().map(|s| (s.source, s.page, s.turn)).collect::<Vec<_>>(), [(0, 1, 90), (1, 1, 0), (0, 2, 0), (0, 0, 0)]);
    assert!(session.view().sheets.is_none(), "the pages go once");
    let done = session.job().run().unwrap();
    assert_eq!(words(&desk, done.bytes.clone(), None), ["dos", "cinco", "tres", "uno"]);
    let result = Source::open(&desk, "", done.bytes, None).unwrap();
    assert_eq!(result.info.sizes[0], [400.0, 300.0]);
    assert_eq!(result.facts(3).unwrap().fields[0].value, "Ana");

    let taken = session.take(&[1, 3]).unwrap();
    assert_eq!(words(&desk, taken.job().run().unwrap().bytes, None), ["tres", "uno"]);

    session.mark_saved(session.revision());
    assert!(session.undo() && session.dirty() && session.redo() && !session.dirty());
    while session.undo() {}
    assert!(session.job().untouched());
    assert_eq!(session.job().run().unwrap().bytes, bytes);
}

#[test]
fn a_password_is_put_asked_for_and_taken_off() {
    let Some(desk) = desk() else { return };
    let mut session = Session::open(&desk, "a.pdf", file(&["uno", "dos"]), None).unwrap();
    session.edit(Edit::Lock { lock: Lock::Put("clave".into()) }, false).unwrap();
    session.edit(Edit::Size { size: Some(Size::Medium) }, false).unwrap();
    let kept = session.kept();
    assert!(!kept.contains("clave"));
    let shut = session.job().run().unwrap().bytes;
    assert!(matches!(Session::open(&desk, "a.pdf", shut.clone(), None), Err(Error::Password)));
    assert!(matches!(Session::open(&desk, "a.pdf", shut.clone(), Some("otra".into())), Err(Error::Password)));
    let mut again = Session::open(&desk, "a.pdf", shut.clone(), Some("clave".into())).unwrap();
    edit(&mut again, r#"{"do":"remove","sheets":[1]}"#);
    assert_eq!(words(&desk, again.job().run().unwrap().bytes, Some("clave")), ["dos"]);
    again.edit(Edit::Lock { lock: Lock::Off }, false).unwrap();
    assert_eq!(words(&desk, again.job().run().unwrap().bytes, None), ["dos"]);

    let (back, locked) = Session::restore(&desk, session.sources().to_vec(), &kept).unwrap();
    assert!(locked && back.dirty());
}

#[test]
fn notes_go_to_their_page() {
    let Some(desk) = desk() else { return };
    let mut session = Session::open(&desk, "a.pdf", file(&["uno", "dos"]), None).unwrap();
    edit(&mut session, r#"{"do":"note","note":{"sheet":2,"kind":"highlight","rects":[[50,295,90,320]],"color":[0.6,0.9,1],"text":"Mirar"}}"#);
    edit(&mut session, r#"{"do":"move","sheets":[2],"to":0}"#);
    let done = Source::open(&desk, "", session.job().run().unwrap().bytes, None).unwrap();
    let notes = done.facts(0).unwrap().notes;
    assert_eq!((notes.len(), notes[0].kind, notes[0].text.as_str()), (1, 9, "Mirar"));
    assert_eq!(notes[0].rects, [[50.0, 295.0, 90.0, 320.0]]);
}
