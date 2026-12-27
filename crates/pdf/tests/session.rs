//! A document as the window uses it, with its processes. It needs `PDFIUM_DLL`, and without it says so.

#![cfg(windows)]

use pdf::facts::Shot;
use pdf::layer::Layer;
use pdf::order::{Lock, Size};
use pdf::session::{Desk, Edit, Session, Source};
use pdf::work::Work;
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

/// Pages with one word each, and a field and a box to mark in the first one.
fn file(words: &[&str]) -> Vec<u8> {
    let kids: String = (0..words.len()).map(|n| format!("{} 0 R ", 5 + n * 2)).collect();
    let mark = 5 + words.len() * 2;
    let mut objects = vec![
        format!("<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R {mark} 0 R]/DA(/Helv 10 Tf 0 g)/DR<</Font<</Helv 3 0 R>>>>>>>>"),
        format!("<</Type/Pages/Count {}/Kids[{kids}]/MediaBox[0 0 300 400]/Resources<</Font<</F1 3 0 R>>>>>>", words.len()),
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>".into(),
        "<</Type/Annot/Subtype/Widget/FT/Tx/T(nombre)/TU(Nombre completo)/MaxLen 9/Rect[50 50 200 70]/F 4/P 5 0 R>>".into(),
    ];
    for (n, word) in words.iter().enumerate() {
        let notes = if n == 0 { format!("/Annots[4 0 R {mark} 0 R]") } else { String::new() };
        objects.push(format!("<</Type/Page/Parent 2 0 R/Contents {} 0 R{notes}>>", 6 + n * 2));
        let content = format!("BT /F1 20 Tf 50 300 Td ({word}) Tj ET");
        objects.push(format!("<</Length {}>>stream\n{content}\nendstream", content.len()));
    }
    let look = mark + 1;
    objects.push(format!("<</Type/Annot/Subtype/Widget/FT/Btn/T(acepto)/Rect[50 100 66 116]/F 4/P 5 0 R/V/Off/AS/Off/AP<</N<</Si {look} 0 R/Off {look} 0 R>>>>>>"));
    objects.push("<</Type/XObject/Subtype/Form/BBox[0 0 16 16]/Length 0>>stream\n\nendstream".into());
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
    assert_eq!((found.hits[0].before.as_str(), found.hits[0].text.as_str(), found.hits[0].after.as_str()), ("El ", "trámite", ""));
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
    let mark = session.sheet(1).unwrap().0.facts(0).unwrap().fields.swap_remove(1);
    assert_eq!((mark.name.as_str(), mark.on.as_str(), mark.checked), ("acepto", "Si", false));
    session.edit(Edit::Fill { source: 0, copy: 0, name: mark.name, value: mark.on }, false).unwrap();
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
    let fields = result.facts(3).unwrap().fields;
    assert_eq!((fields[0].value.as_str(), fields[1].checked), ("Ana", true));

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

#[test]
fn notes_come_and_go() {
    let Some(desk) = desk() else { return };
    let mut session = Session::open(&desk, "a.pdf", file(&["uno", "dos"]), None).unwrap();
    let mark = |kind: &str| format!(r#"{{"do":"note","note":{{"sheet":1,"kind":"{kind}","rects":[[50,298,90,316]],"color":[1,0.8,0.7],"text":"¿Sí?","author":"Ana","at":"D:20261226120000"}}}}"#);
    for kind in ["highlight", "underline", "strike", "comment"] {
        edit(&mut session, &mark(kind));
    }
    edit(&mut session, r#"{"do":"note","note":{"sheet":2,"kind":"ink","color":[0,0,0.3],"ink":[[[100,100,2],[150,140,3],[200,100,1]],[[120,90,3]]]}}"#);
    let bytes = session.job().run().unwrap().bytes;
    let done = Source::open(&desk, "", bytes.clone(), None).unwrap();
    let seen = done.facts(0).unwrap().notes;
    assert_eq!(seen.iter().map(|n| n.kind).collect::<Vec<_>>(), [9, 10, 12, 1]);
    assert!(seen.iter().all(|n| n.text == "¿Sí?" && n.author == "Ana"), "{seen:?}");
    assert_eq!(seen[1].rects, [[50.0, 298.0, 90.0, 316.0]]);
    assert_eq!(done.facts(1).unwrap().notes[0].kind, 15);
    let page = done.shoot(&Shot { page: 1, width: 300, ..Shot::default() }).unwrap();
    // On the stroke, which goes up from left to right.
    let dark = |x: usize, y: usize| page.pixels[((400 - y) * 300 + x) * 4] < 150;
    assert!(dark(125, 120) && !dark(125, 180));

    let mut again = Session::with(&desk, done);
    for note in &seen[1..3] {
        let gone = format!(r#"{{"do":"drop","gone":{{"source":0,"page":0,"index":{},"kind":{}}}}}"#, note.index, note.kind);
        edit(&mut again, &gone);
    }
    let left = Source::open(&desk, "", again.job().run().unwrap().bytes, None).unwrap();
    let facts = left.facts(0).unwrap();
    assert_eq!(facts.notes.iter().map(|n| n.kind).collect::<Vec<_>>(), [9, 1]);
    assert_eq!(facts.fields.len(), 2, "the boxes of the form stay");
    // The box of a form is not a note.
    let field = r#"{"do":"drop","gone":{"source":0,"page":0,"index":0,"kind":20}}"#;
    edit(&mut again, field);
    assert!(again.job().run().is_err());
}

#[test]
fn pictures_make_a_file_and_pages_make_pictures() {
    let Some(desk) = desk() else { return };
    let half: Vec<u8> = (0..60 * 40).flat_map(|i| if i % 60 < 30 { [255, 0, 0, 0] } else { [0, 0, 255, 0] }).collect();
    let bitmap = pdf::pdfium::Bitmap { width: 60, height: 40, pixels: half };
    let (png, mut jpeg) = (pdf::pictures::to_png(&bitmap, 96.0).unwrap(), pdf::pictures::to_jpeg(&bitmap, 96.0).unwrap());
    // Held on its side: the sixth way of Exif is a quarter to the right.
    let exif = b"Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
    let mut block = vec![0xff, 0xe1];
    block.extend((exif.len() as u16 + 2).to_be_bytes());
    block.extend(exif);
    jpeg.splice(2..2, block);
    let made = pdf::pictures::to_pdf([("a.png", &png[..]), ("b.jpg", &jpeg[..])]).unwrap();
    assert!(!made.windows(4).any(|w| w == b"Exif"));
    let file = Source::open(&desk, "", made, None).unwrap();
    assert_eq!(file.info.sizes, [[45.0, 30.0], [30.0, 45.0]]);
    let near = |page: usize, x: usize, y: usize, blue: bool| {
        let shot = file.shoot(&Shot { page, width: 90, ..Shot::default() }).unwrap();
        let p = &shot.pixels[(y * shot.width + x) * 4..][..3];
        // The bytes go as in `Bitmap`.
        let (one, other) = (p[0] > 200 && p[2] < 60, p[2] > 200 && p[0] < 60);
        assert!(if blue { other } else { one }, "{page} {x} {y}: {p:?}");
    };
    near(0, 10, 30, false);
    near(0, 80, 30, true);
    near(1, 45, 10, false);
    near(1, 45, 120, true);
    assert!(pdf::pictures::to_pdf([("c.jpg", &jpeg[..90])]).is_err());
}

#[test]
fn the_password_is_that_of_the_file_that_was_opened_whatever_pages_are_left() {
    let Some(desk) = desk() else { return };
    let plain = file(&["uno", "dos"]);
    let shut = |word: &str, key: &str| {
        let mut one = Session::open(&desk, "a.pdf", file(&[word]), None).unwrap();
        one.edit(Edit::Lock { lock: Lock::Put(key.into()) }, false).unwrap();
        one.job().run().unwrap().bytes
    };
    // Opened and what is joined, with the password that the result has to have.
    let cases = [
        (shut("ana", "clave"), Some("clave"), plain.clone(), None),
        (plain.clone(), None, shut("eva", "otra"), Some("otra")),
        (shut("ana", "clave"), Some("clave"), shut("eva", "otra"), Some("otra")),
    ];
    for (opened, own, joined, other) in cases {
        for left in ["both", "joined", "opened"] {
            let mut session = Session::open(&desk, "a.pdf", opened.clone(), own.map(Into::into)).unwrap();
            let pages = session.order().len();
            let source = session.add(Arc::new(Source::open(&desk, "b.pdf", joined.clone(), other.map(Into::into)).unwrap()));
            session.edit(Edit::Insert { source, pages: None, to: pages }, false).unwrap();
            let sheets = session.order();
            match left {
                "joined" => session.edit(Edit::Remove { sheets: sheets[..pages].to_vec() }, false).unwrap(),
                "opened" => session.edit(Edit::Remove { sheets: sheets[pages..].to_vec() }, false).unwrap(),
                _ => {}
            }
            assert_eq!(session.view().locked, own.is_some(), "what the bar says");
            let job = session.job();
            assert_eq!(job.password().as_deref(), own);
            let made = job.run().unwrap().bytes;
            assert_eq!(matches!(Session::open(&desk, "c.pdf", made.clone(), None), Err(Error::Password)), own.is_some(), "{left}, {own:?}");
            assert!(!words(&desk, made, own).is_empty());
        }
    }
    // Taken off on purpose, also with pages of another only.
    let mut session = Session::open(&desk, "a.pdf", shut("ana", "clave"), Some("clave".into())).unwrap();
    let source = session.add(Arc::new(Source::open(&desk, "b.pdf", shut("eva", "otra"), Some("otra".into())).unwrap()));
    session.edit(Edit::Insert { source, pages: None, to: 1 }, false).unwrap();
    let first = session.order()[0];
    session.edit(Edit::Remove { sheets: vec![first] }, false).unwrap();
    session.edit(Edit::Lock { lock: Lock::Off }, false).unwrap();
    assert!(!session.view().locked);
    assert_eq!(words(&desk, session.job().run().unwrap().bytes, None), ["eva"]);
}

/// Writes in the form of a page, by its place, as the window does.
fn write(session: &mut Session, page: usize, value: &str) {
    let (_, sheet) = session.sheet(session.order()[page]).unwrap();
    session.edit(Edit::Fill { source: sheet.source, copy: sheet.copy, name: "nombre".into(), value: value.into() }, false).unwrap();
}

/// What the form of each page says in the file. A page without it says nothing.
fn written(desk: &Desk, session: &Session) -> Vec<String> {
    let made = session.job().run().unwrap().bytes;
    let source = Source::open(desk, "", made, session.job().password()).unwrap();
    (0..source.pages()).map(|p| source.facts(p).unwrap().fields.iter().find(|f| f.name.contains("nombre")).map_or(String::new(), |f| f.value.clone())).collect()
}

#[test]
fn what_is_written_in_a_copy_is_only_in_it() {
    let Some(desk) = desk() else { return };
    let open = || Session::open(&desk, "a.pdf", file(&["uno", "dos"]), None).unwrap();
    let copy = |s: &mut Session, page: usize, to: usize| {
        let sheets = vec![s.order()[page]];
        s.edit(Edit::Copy { sheets, to }, false).unwrap();
    };
    // Before saving, and again after it: the session goes on with the pages that it opened.
    let mut s = open();
    copy(&mut s, 0, 1);
    assert_eq!(written(&desk, &s), ["", "", ""]);
    s.mark_saved(s.revision());
    write(&mut s, 0, "Ana");
    write(&mut s, 1, "Eva");
    assert_eq!(written(&desk, &s), ["Ana", "Eva", ""]);
    assert!(s.undo());
    assert_eq!(written(&desk, &s), ["Ana", "", ""], "the copy does not take what is written later in the first one");
    assert!(s.redo());
    // A copy of a copy starts as it, and each one goes its way.
    copy(&mut s, 1, 0);
    assert_eq!(written(&desk, &s), ["Eva", "Ana", "Eva", ""]);
    write(&mut s, 0, "Luis");
    write(&mut s, 2, "Mar");
    copy(&mut s, 1, 4);
    assert_eq!(written(&desk, &s), ["Luis", "Ana", "Mar", "", "Ana"]);
    // As the recovery copy leaves it, and some pages to a file apart.
    let (back, _) = Session::restore(&desk, s.sources().to_vec(), &s.kept()).unwrap();
    assert_eq!(written(&desk, &back), ["Luis", "Ana", "Mar", "", "Ana"]);
    let order = s.order();
    assert_eq!(written(&desk, &s.take(&[order[2], order[0]]).unwrap()), ["Luis", "Mar"]);
    // Without the first one, moved and turned.
    s.edit(Edit::Remove { sheets: vec![order[1]] }, false).unwrap();
    s.edit(Edit::Turn { sheets: vec![order[2]], by: 90 }, false).unwrap();
    s.edit(Edit::Move { sheets: vec![order[4]], to: 0 }, false).unwrap();
    assert_eq!(written(&desk, &s), ["Ana", "Luis", "Mar", ""]);
    // Written in a page that is not here, it would be lost.
    let gone = Edit::Fill { source: 0, copy: 9999, name: "nombre".into(), value: "x".into() };
    assert!(s.edit(gone, false).is_err());
}

#[test]
fn the_copy_of_a_page_is_saved_without_the_first_one() {
    let Some(desk) = desk() else { return };
    // As many pages as at the start, and in the same order: only the copy tells them apart.
    for (texts, left) in [(&["uno"][..], &["Eva"][..]), (&["uno", "dos"], &["Eva", ""])] {
        for filled in [true, false] {
            let mut s = Session::open(&desk, "a.pdf", file(texts), None).unwrap();
            let first = s.order()[0];
            s.edit(Edit::Copy { sheets: vec![first], to: 1 }, false).unwrap();
            if filled {
                write(&mut s, 1, "Eva");
            }
            s.edit(Edit::Remove { sheets: vec![first] }, false).unwrap();
            let left: Vec<&str> = left.iter().map(|v| if filled { *v } else { "" }).collect();
            assert_eq!(written(&desk, &s), left);
            // The copy of two pages and none of the first ones.
            let sheets = s.order();
            s.edit(Edit::Copy { sheets: sheets.clone(), to: sheets.len() }, false).unwrap();
            s.edit(Edit::Remove { sheets }, false).unwrap();
            assert_eq!(written(&desk, &s), left);
        }
    }
}

#[test]
fn a_copy_fills_in_apart_with_a_password_and_in_a_joined_file() {
    let Some(desk) = desk() else { return };
    let mut shut = Session::open(&desk, "a.pdf", file(&["uno"]), None).unwrap();
    shut.edit(Edit::Lock { lock: Lock::Put("clave".into()) }, false).unwrap();
    let shut = shut.job().run().unwrap().bytes;
    let mut s = Session::open(&desk, "a.pdf", shut, Some("clave".into())).unwrap();
    let source = s.add(Arc::new(Source::open(&desk, "b.pdf", file(&["tres"]), None).unwrap()));
    s.edit(Edit::Insert { source, pages: None, to: 1 }, false).unwrap();
    let sheets = s.order();
    s.edit(Edit::Copy { sheets, to: 2 }, false).unwrap();
    for (page, value) in ["a", "b", "c", "d"].into_iter().enumerate() {
        write(&mut s, page, value);
    }
    assert_eq!(written(&desk, &s), ["a", "b", "c", "d"]);
    // The same file put again is a copy too.
    s.edit(Edit::Insert { source, pages: None, to: 0 }, false).unwrap();
    write(&mut s, 0, "e");
    assert_eq!(written(&desk, &s), ["e", "a", "b", "c", "d"]);
    s.undo();
    s.undo();
    // Only the copies are left.
    let order = s.order();
    s.edit(Edit::Remove { sheets: order[..2].to_vec() }, false).unwrap();
    write(&mut s, 0, "f");
    assert_eq!(written(&desk, &s), ["f", "d"]);
}

/// The same file with a word that is not seen on each of those pages, as the recogniser leaves it.
fn recognised(desk: &Desk, from: &Source, words: &[(usize, &str)]) -> Arc<Source> {
    let word = |text: &str| pdf::layer::Word { text: text.into(), from: [50.0, 200.0], to: [150.0, 200.0] };
    let layers: Vec<Layer> = words.iter().map(|(page, text)| Layer { page: *page, lines: vec![pdf::layer::Line { tall: 20.0, words: vec![word(text)] }] }).collect();
    let words = vec!["layer".into(), serde_json::to_string(&layers).unwrap()];
    let work = Work { words, files: vec![from.bytes.clone()], password: from.password.clone(), pdfium: &desk.pdfium };
    let mut made = None;
    // By the way of the app, which compares it with the one before.
    pdf::child::write(&desk.program, work, |outcome| {
        made = Some(outcome);
        Ok(())
    })
    .unwrap();
    let made = made.unwrap();
    Arc::new(Source::open(desk, &from.name, made.bytes, from.password.clone()).unwrap().made(made.lost))
}

/// The words of each page, in one line each.
fn said(desk: &Desk, session: &Session) -> Vec<String> {
    let job = session.job();
    words(desk, job.run().unwrap().bytes, job.password().as_deref()).iter().map(|t| t.split_whitespace().collect::<Vec<_>>().join(" ")).collect()
}

#[test]
fn recognised_text_is_one_step_of_the_same_document() {
    let Some(desk) = desk() else { return };
    let bytes = file(&["uno", "dos", "tres"]);
    let mut s = Session::open(&desk, "a.pdf", bytes.clone(), None).unwrap();
    // What was done before goes on being there.
    write(&mut s, 0, "Ana");
    edit(&mut s, r#"{"do":"copy","sheets":[1],"to":3}"#);
    edit(&mut s, r#"{"do":"turn","sheets":[2],"by":90}"#);
    let ids = s.order();
    let before = s.revision();
    let new = recognised(&desk, s.base(), &[(0, "añadido"), (1, "leído")]);
    assert!(new.bytes.starts_with(&bytes), "it is appended");
    assert!(s.stand(vec![(0, new)]).unwrap());
    let view = s.view();
    assert_eq!((view.base, view.undo, view.dirty, s.order()), (1, Some("recognise"), true, ids));
    // It can be searched at once, and it is in all the copies of the page.
    let (source, sheet) = s.sheet(1).unwrap();
    let hit = source.search("anadido", 0).unwrap().hits.remove(0);
    assert_eq!((hit.page, sheet.page), (0, 0));
    let rect = hit.rects[0];
    assert!(rect[0] > 45.0 && rect[2] < 155.0 && rect[1] > 185.0 && rect[3] < 225.0, "{rect:?}");
    assert_eq!(said(&desk, &s), ["añadido uno", "leído dos", "tres", "añadido uno"]);
    assert_eq!(written(&desk, &s), ["Ana", "", "", "Ana"]);
    assert!(s.undo());
    assert_eq!((s.revision(), said(&desk, &s)), (before, vec!["uno".into(), "dos".into(), "tres".into(), "uno".into()]));
    assert!(s.redo());
    assert_eq!(said(&desk, &s)[1], "leído dos");
    // Taken out, with its text, and what the recovery copy keeps.
    let order = s.order();
    assert_eq!(said(&desk, &s.take(&[order[3], order[1]]).unwrap()), ["leído dos", "añadido uno"]);
    let (back, _) = Session::restore(&desk, s.sources().to_vec(), &s.kept()).unwrap();
    assert_eq!((said(&desk, &back), back.base().bytes.len()), (said(&desk, &s), s.base().bytes.len()));
    s.edit(Edit::Remove { sheets: vec![order[0], order[2]] }, false).unwrap();
    assert_eq!(said(&desk, &s), ["leído dos", "añadido uno"]);
    assert!(s.stand(vec![(9, recognised(&desk, &Source::open(&desk, "", bytes, None).unwrap(), &[]))]).is_err());
}

#[test]
fn a_file_with_only_its_text_recognised_is_saved_as_it_was_compared() {
    let Some(desk) = desk() else { return };
    let bytes = file(&["uno", "dos"]);
    let mut s = Session::open(&desk, "a.pdf", bytes.clone(), None).unwrap();
    let new = recognised(&desk, s.base(), &[(1, "leído")]);
    let same = Arc::new(Source::open(&desk, "a.pdf", new.bytes.clone(), None).unwrap().made(vec!["something".into()]));
    s.stand(vec![(0, same)]).unwrap();
    assert!(s.job().untouched() && !s.view().moved, "its pages are those of the file");
    let done = s.job().run().unwrap();
    assert_eq!((done.bytes == new.bytes, done.lost), (true, vec!["something".to_string()]));
    // With something else, what was lost before is still said. The recovery copy knows it too.
    edit(&mut s, r#"{"do":"turn","sheets":[1],"by":90}"#);
    assert!(s.job().run().unwrap().lost.contains(&"something".to_string()));
    let sources = s.sources().iter().map(|f| Arc::new(Source::open(&desk, &f.name, f.bytes.clone(), None).unwrap())).collect();
    let (back, _) = Session::restore(&desk, sources, &s.kept()).unwrap();
    assert!(back.job().run().unwrap().lost.contains(&"something".to_string()));
    while s.undo() {}
    assert_eq!(s.job().run().unwrap().bytes, bytes);
    // A recovery copy of the version before does not say which file was opened.
    let old: serde_json::Value = serde_json::from_str(&s.kept()).unwrap();
    let old: serde_json::Map<_, _> = old.as_object().unwrap().clone().into_iter().filter(|(k, _)| k != "base" && k != "lost").collect();
    let (back, _) = Session::restore(&desk, vec![s.sources()[0].clone()], &serde_json::to_string(&old).unwrap()).unwrap();
    assert_eq!(back.job().run().unwrap().bytes, bytes);
}

#[test]
fn recognised_text_keeps_the_password_and_the_file_that_was_opened() {
    let Some(desk) = desk() else { return };
    let mut one = Session::open(&desk, "a.pdf", file(&["ana", "eva"]), None).unwrap();
    one.edit(Edit::Lock { lock: Lock::Put("clave".into()) }, false).unwrap();
    let shut = one.job().run().unwrap().bytes;
    let mut s = Session::open(&desk, "a.pdf", shut, Some("clave".into())).unwrap();
    let source = s.add(Arc::new(Source::open(&desk, "b.pdf", file(&["otro"]), None).unwrap()));
    s.edit(Edit::Insert { source, pages: None, to: 1 }, false).unwrap();
    // Both of them at once.
    let new = vec![(0, recognised(&desk, &s.sources()[0], &[(1, "leído")])), (source, recognised(&desk, &s.sources()[source], &[(0, "aparte")]))];
    assert!(s.stand(new).unwrap());
    assert_eq!((s.view().locked, s.view().base), (true, 2));
    assert_eq!(said(&desk, &s), ["ana", "aparte otro", "leído eva"]);
    let made = s.job().run().unwrap().bytes;
    assert!(matches!(Session::open(&desk, "c.pdf", made, None), Err(Error::Password)));
    // Only the joined pages are left, and the password is still that of the file that was opened.
    let order = s.order();
    s.edit(Edit::Remove { sheets: vec![order[0], order[2]] }, false).unwrap();
    assert_eq!(s.job().password().as_deref(), Some("clave"));
    let made = s.job().run().unwrap().bytes;
    assert!(matches!(Session::open(&desk, "c.pdf", made, None), Err(Error::Password)));
    assert_eq!(said(&desk, &s), ["aparte otro"]);
    assert!(s.undo() && s.undo());
    assert_eq!(said(&desk, &s), ["ana", "otro", "eva"]);
}
