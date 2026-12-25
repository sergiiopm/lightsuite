//! The date, the footer and the number: put, changed and taken away, and those that a new slide brings.

use std::collections::BTreeMap;
use std::io::{Cursor, Read, Write};

use pptx::{Dated, Edit, Footers, List, Run, ScriptLine, Session, Written};

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/{name}.pptx", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

fn parts(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut out = BTreeMap::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        f.read_to_end(&mut data).unwrap();
        out.insert(f.name().to_string(), data);
    }
    out
}

/// A deck with some words of its parts changed.
fn changed(name: &str, swaps: &[(&str, &str, &str)]) -> Vec<u8> {
    let mut all = parts(&fixture(name));
    for (part, from, to) in swaps {
        let old = String::from_utf8(all[*part].clone()).unwrap();
        assert!(old.contains(from), "{part} has no {from}");
        all.insert(part.to_string(), old.replacen(from, to, 1).into_bytes());
    }
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (n, data) in &all {
        zip.start_file(n.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// Leaves the deck where the tools look for cases, see tools/pptx-qa/README.md.
fn keep(s: &Session, name: &str) {
    if let Some(folder) = std::env::var_os("PPTX_CASES") {
        std::fs::write(std::path::PathBuf::from(folder).join(format!("footers-{name}.pptx")), s.bytes().unwrap()).unwrap();
    }
}

fn of(s: &mut Session) -> Vec<Footers> {
    s.everything().unwrap().slides.into_iter().map(|v| v.reading.footers).collect()
}

fn order(s: &mut Session) -> Vec<u32> {
    s.everything().unwrap().order
}

fn set(s: &mut Session, slides: &[u32], covers: bool, footers: &Footers) {
    s.apply(Edit::Footers { slides: slides.to_vec(), covers, footers: footers.clone() }, false, None, None).unwrap();
}

fn insert(s: &mut Session, after: usize, layout: &str) -> u32 {
    let after = order(s)[after];
    s.apply(Edit::Insert { slide: 900, layout: format!("ppt/slideLayouts/{layout}.xml"), after }, false, None, None).unwrap();
    900
}

fn all(text: &str) -> Footers {
    Footers { date: Some(Dated { text: "24 December".into(), auto: false }), footer: Some(text.into()), number: true }
}

#[test]
fn they_are_put_changed_and_taken_away() {
    let mut s = Session::open(fixture("08-structure")).unwrap();
    let ids = order(&mut s);
    let had = of(&mut s);
    assert_eq!(had[1], Footers { date: None, footer: Some("Fictional company".into()), number: true });
    set(&mut s, &ids[1..2], true, &all("Others & more"));
    assert_eq!(of(&mut s)[1], all("Others & more"));
    assert_eq!(of(&mut s)[2], had[2]);
    let drawn = s.render(ids[1], "").unwrap();
    assert!(drawn.contains("Others &amp; more") && drawn.contains("24 December"));
    // Only that slide is written.
    let (old, new) = (parts(&fixture("08-structure")), parts(&s.bytes().unwrap()));
    let differ: Vec<&String> = old.keys().filter(|k| old.get(*k) != new.get(*k)).collect();
    assert_eq!(differ, ["ppt/slides/slide2.xml"]);
    keep(&s, "one");

    set(&mut s, &ids, true, &Footers { date: Some(Dated { text: "1/1/2020".into(), auto: true }), footer: None, number: false });
    for f in of(&mut s) {
        assert_eq!(f, Footers { date: Some(Dated { text: "1/1/2020".into(), auto: true }), footer: None, number: false });
    }
    keep(&s, "date");
    // It is the one of the day, as this language writes it.
    s.set_today([2031, 2, 3]);
    assert!(s.render(ids[1], "").unwrap().contains("03/02/2031"));

    set(&mut s, &ids, true, &Footers::default());
    assert!(of(&mut s).iter().all(Footers::is_empty));
    for _ in 0..3 {
        s.undo().unwrap();
    }
    assert_eq!(s.bytes().unwrap(), fixture_saved());
}

fn fixture_saved() -> Vec<u8> {
    Session::open(fixture("08-structure")).unwrap().bytes().unwrap()
}

#[test]
fn a_new_slide_has_those_of_the_others() {
    let mut s = Session::open(fixture("08-structure")).unwrap();
    insert(&mut s, 1, "slideLayout2");
    assert_eq!(of(&mut s)[2], Footers { date: None, footer: Some("Fictional company".into()), number: true });
    keep(&s, "new");
    // A cover has none.
    let mut s = Session::open(fixture("08-structure")).unwrap();
    insert(&mut s, 1, "slideLayout1");
    assert!(of(&mut s)[2].is_empty());
    // And when they have none, neither does it.
    let mut s = Session::open(fixture("01-text")).unwrap();
    insert(&mut s, 0, "slideLayout2");
    assert!(of(&mut s)[1].is_empty());
}

#[test]
fn a_new_slide_has_those_its_master_asks_for() {
    let master = "ppt/slideMasters/slideMaster1.xml";
    let mut s = Session::open(changed("01-text", &[(master, "<p:txStyles>", "<p:hf hdr=\"0\" ftr=\"0\" dt=\"0\"/><p:txStyles>")])).unwrap();
    insert(&mut s, 0, "slideLayout2");
    assert_eq!(of(&mut s)[1], Footers { number: true, ..Footers::default() });
}

#[test]
fn covers_can_be_left_without_them() {
    let mut s = Session::open(fixture("08-structure")).unwrap();
    insert(&mut s, 0, "slideLayout1");
    let ids = order(&mut s);
    set(&mut s, &ids, true, &all("x"));
    assert_eq!(of(&mut s)[1], all("x"));
    set(&mut s, &ids, false, &all("x"));
    let now = of(&mut s);
    assert!(now[1].is_empty());
    assert_eq!(now.iter().filter(|f| **f == all("x")).count(), ids.len() - 1);
}

#[test]
fn a_script_has_them_too() {
    let mut s = Session::new("es-ES").unwrap();
    let first = order(&mut s)[0];
    let run = |text: &str| vec![Run { text: text.into(), bold: false, italic: false, link: None, look: None }];
    let written = |id: u32, text: &str| Written {
        id,
        title: run(text),
        lines: vec![ScriptLine { id: id * 10, runs: run("Una idea"), list: List::None, level: 0, picture: None }],
        notes: String::new(),
    };
    let write = |s: &mut Session, order: &[u32], slides: Vec<Written>| drop(s.apply(Edit::Script { order: Some(order.to_vec()), slides }, false, None, None).unwrap());
    write(&mut s, &[first, 300], vec![written(first, "Portada"), written(300, "Dos")]);
    set(&mut s, &[first, 300], false, &all("Pie"));
    let now = of(&mut s);
    assert_eq!((now[0].is_empty(), &now[1]), (true, &all("Pie")));
    // They have a place, although the layouts of a script have none for them.
    let places = s.shapes(300).unwrap();
    let low: Vec<_> = places.iter().filter(|v| matches!(v.placeholder.as_deref(), Some("dt" | "ftr" | "sldNum"))).collect();
    assert_eq!(low.len(), 3);
    assert!(low.windows(2).all(|w| w[0].x + w[0].w <= w[1].x) && low.iter().all(|v| v.y > 6_096_000.0 && v.y + v.h < 6_858_000.0));
    // Writing goes on, and the next one has them.
    write(&mut s, &[first, 300, 301], vec![written(300, "Dos otra vez"), written(301, "Tres")]);
    let now = of(&mut s);
    assert_eq!([&now[1], &now[2]], [&all("Pie"), &all("Pie")]);
    // Also one that begins with its title only.
    let title = Written { lines: Vec::new(), ..written(302, "Cuatro") };
    write(&mut s, &[first, 300, 301, 302], vec![title]);
    assert!(of(&mut s)[3].is_empty());
    write(&mut s, &[first, 300, 301, 302], vec![written(302, "Cuatro")]);
    assert_eq!(of(&mut s)[3], all("Pie"));
    s.apply(Edit::Compose { slide: 300, composition: Some(pptx::Composition::Columns) }, false, None, None).unwrap();
    assert_eq!(of(&mut s)[1], all("Pie"));
    let views = s.everything().unwrap().slides;
    assert!(views[1].reading.things.is_empty() && !views[1].reading.by_hand && views[2].auto);
    keep(&s, "script");
    assert!(Session::open(s.bytes().unwrap()).unwrap().scripted());
}
