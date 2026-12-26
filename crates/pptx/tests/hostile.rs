//! Files that are broken, or made to do harm. What can be read opens, and what cannot is said and kept as it was.

use std::collections::BTreeMap;
use std::io::{Cursor, Read, Write};

use pptx::{Changed, Deck, Edit, Error, Passing, Session};

type Parts = BTreeMap<String, Vec<u8>>;

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/{name}.pptx", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

fn parts(bytes: &[u8]) -> Parts {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let read = |i| {
        let mut f = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        f.read_to_end(&mut data).unwrap();
        (f.name().to_string(), data)
    };
    (0..zip::ZipArchive::new(Cursor::new(bytes)).unwrap().len()).map(read).collect()
}

fn pack(all: &Parts) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (n, data) in all {
        zip.start_file(n.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn changed(name: &str, f: impl FnOnce(&mut Parts)) -> Vec<u8> {
    let mut all = parts(&fixture(name));
    f(&mut all);
    pack(&all)
}

fn swap(all: &mut Parts, name: &str, from: &str, to: &str) {
    let old = String::from_utf8(all[name].clone()).unwrap();
    assert!(old.contains(from), "{name} has no {from}");
    all.insert(name.into(), old.replacen(from, to, 1).into_bytes());
}

fn cut(all: &mut Parts, name: &str) {
    let part = all.get_mut(name).unwrap();
    part.truncate(part.len() / 2);
}

const SLIDE: &str = "ppt/slides/slide2.xml";

/// Opens it and does with each slide all that the app does. Answers which ones are damaged.
fn all_of(bytes: &[u8]) -> (Session, Vec<usize>) {
    let mut s = Session::open(bytes.to_vec()).unwrap();
    let Changed { order, slides, .. } = s.everything().unwrap();
    assert_eq!(order.len(), slides.len());
    let mut damaged = Vec::new();
    for (i, slide) in slides.iter().enumerate() {
        assert_eq!(s.render(slide.id, "").is_err(), slide.damaged, "slide {}", i + 1);
        assert_eq!(s.deck().lacks(i).is_err(), slide.damaged);
        assert_eq!(s.shapes(slide.id).is_err(), slide.damaged);
        s.texts(slide.id).unwrap();
        s.read(slide.id).unwrap();
        s.layouts(slide.id, false, "").unwrap();
        if slide.damaged {
            damaged.push(i);
        }
    }
    s.deck().remarks().unwrap();
    (s, damaged)
}

fn apply(s: &mut Session, edit: Edit) -> Result<Changed, Error> {
    s.apply(edit, false, None, None)
}

/// With the second slide broken by `f`: the rest works, and it is saved as it came.
fn breaks_one(f: impl FnOnce(&mut Parts)) {
    let bytes = changed("08-structure", f);
    let (mut s, damaged) = all_of(&bytes);
    assert_eq!(damaged, [1]);
    let ids = s.everything().unwrap().order;
    let bad = ids[1];

    // Nothing is written in it.
    for edit in [
        Edit::Notes { slide: bad, text: "x".into() },
        Edit::Hide { slide: bad, on: true },
        Edit::Duplicate { slide: bad, copy: 900 },
        Edit::Transition { slides: vec![bad], kind: Passing::Fade },
        Edit::Arrange { slide: bad, shapes: Vec::new() },
    ] {
        assert!(apply(&mut s, edit).is_err());
    }
    assert!(!s.dirty());

    // The others are as in any deck, and it goes along with them.
    apply(&mut s, Edit::Notes { slide: ids[0], text: "Changed".into() }).unwrap();
    apply(&mut s, Edit::Transition { slides: ids.clone(), kind: Passing::Fade }).unwrap();
    let theme = s.theme().unwrap();
    apply(&mut s, Edit::Theme { theme: pptx::Theme { fonts: ["Georgia".into(), "Georgia".into()], ..theme } }).unwrap();
    assert!(!s.unfit().contains(&bad), "nobody can measure it");
    let mut order = ids.clone();
    order.rotate_left(1);
    apply(&mut s, Edit::Order { order: order.clone() }).unwrap();
    let saved = s.bytes().unwrap();
    let (old, new) = (parts(&bytes), parts(&saved));
    for name in [SLIDE, "ppt/slides/_rels/slide2.xml.rels"] {
        assert_eq!(old.get(name), new.get(name), "{name}");
    }
    let (mut again, damaged) = all_of(&saved);
    assert_eq!((again.everything().unwrap().order, damaged), (order, vec![0]));

    // And it can go, and come back.
    let left = apply(&mut again, Edit::Delete { slide: bad, more: Vec::new() }).unwrap();
    assert_eq!(left.order.len(), ids.len() - 1);
    let (_, damaged) = all_of(&again.bytes().unwrap());
    assert!(damaged.is_empty());
    let back = again.undo().unwrap().unwrap();
    assert!(back.slides.iter().chain(&again.everything().unwrap().slides).any(|v| v.id == bad && v.damaged));
}

#[test]
fn a_slide_cut_short() {
    breaks_one(|p| cut(p, SLIDE));
}

#[test]
fn a_slide_that_is_not_there() {
    breaks_one(|p| drop(p.remove(SLIDE)));
}

#[test]
fn a_slide_without_shapes() {
    breaks_one(|p| drop(p.insert(SLIDE.into(), b"<p:sld xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"/>".to_vec())));
}

#[test]
fn a_slide_that_is_not_text() {
    breaks_one(|p| drop(p.insert(SLIDE.into(), vec![0xFF, 0xD8, 0, 1, 2, 3])));
}

#[test]
fn a_slide_nobody_says_where_it_is() {
    breaks_one(|p| swap(p, "ppt/_rels/presentation.xml.rels", "slides/slide2.xml\"", "slides/slide2.xml\" TargetMode=\"External\""));
}

#[test]
fn entities_that_grow() {
    breaks_one(|p| {
        let mut dtd = String::from("<!DOCTYPE p [<!ENTITY a \"aaaaaaaaaa\">");
        for (n, of) in "bcdefghij".chars().zip("abcdefghi".chars()) {
            dtd += &format!("<!ENTITY {n} \"{}\">", format!("&{of};").repeat(10));
        }
        swap(p, SLIDE, "<p:sld ", &format!("{dtd}]><p:sld "));
        swap(p, SLIDE, "</a:t>", "&j;</a:t>");
    });
}

#[test]
fn a_part_that_swells() {
    let mut all = parts(&fixture("08-structure"));
    all.insert(SLIDE.into(), vec![b' '; (512 << 20) + 1]);
    let bytes = pack(&all);
    drop(all);
    assert!(bytes.len() < 4 << 20);
    let (_, damaged) = all_of(&bytes);
    assert_eq!(damaged, [1]);
}

/// The slide on this one, without what is missing.
fn lacks(bytes: &[u8]) -> Vec<Vec<String>> {
    let (s, damaged) = all_of(bytes);
    assert!(damaged.is_empty());
    (0..s.deck().slides().unwrap().len()).map(|i| s.deck().lacks(i).unwrap().objects).collect()
}

#[test]
fn a_layout_a_master_or_a_theme_that_is_missing() {
    let one = |bytes: &[u8], kind: &str| {
        let found = lacks(bytes);
        assert!(found.iter().any(|k| k == &[kind]), "{kind}: {found:?}");
        // Their slides are written as any other, and what is broken is not mended by itself.
        let mut s = Session::open(bytes.to_vec()).unwrap();
        let id = s.everything().unwrap().order[1];
        let shape = s.shapes(id).unwrap().into_iter().find(|s| s.writes).unwrap();
        apply(&mut s, Edit::Text { slide: id, id: shape.id, nth: shape.nth, text: "Written".into(), grow: None, cell: None, runs: None }).unwrap();
        let (old, new) = (parts(bytes), parts(&s.bytes().unwrap()));
        let differ: Vec<&String> = old.keys().chain(new.keys()).filter(|k| old.get(*k) != new.get(*k)).collect();
        assert!(differ.iter().all(|n| *n == SLIDE), "{differ:?}");
    };
    let layout = {
        let rels = String::from_utf8(parts(&fixture("08-structure"))["ppt/slides/_rels/slide2.xml.rels"].clone()).unwrap();
        format!("ppt/{}", rels.split("../").find(|t| t.starts_with("slideLayouts")).unwrap().split('"').next().unwrap())
    };
    one(&changed("08-structure", |p| drop(p.remove(&layout))), "layout");
    one(&changed("08-structure", |p| cut(p, &layout)), "layout");
    one(&changed("08-structure", |p| drop(p.remove("ppt/slideMasters/slideMaster1.xml"))), "layout");
    one(&changed("08-structure", |p| cut(p, "ppt/slideMasters/slideMaster1.xml")), "layout");
    one(&changed("08-structure", |p| drop(p.remove("ppt/theme/theme1.xml"))), "theme");
    one(&changed("08-structure", |p| cut(p, "ppt/theme/theme1.xml")), "theme");
}

#[test]
fn a_picture_that_is_missing() {
    let whole = lacks(&fixture("06-media")).concat();
    assert!(!whole.contains(&"picture".to_string()));
    let bytes = changed("06-media", |p| p.retain(|n, _| !n.starts_with("ppt/media/")));
    assert!(lacks(&bytes).concat().contains(&"picture".to_string()));
}

#[test]
fn pictures_of_the_internet_and_of_the_network_are_not_asked_for() {
    for target in ["http://example.com/a.png", r"file:///\\example.com\share\a.png"] {
        let bytes = changed("06-media", |p| {
            for name in p.keys().filter(|n| n.starts_with("ppt/slides/")).cloned().collect::<Vec<_>>() {
                let text = String::from_utf8(p[&name].clone()).unwrap();
                let text = text.replace("r:embed=", "r:link=");
                let text = text.replace("Target=\"../media/", &format!("TargetMode=\"External\" Target=\"{target}?"));
                p.insert(name, text.into_bytes());
            }
        });
        let (s, _) = all_of(&bytes);
        assert!(lacks(&bytes).concat().contains(&"linked".to_string()));
        for i in 0..s.deck().slides().unwrap().len() {
            assert!(!s.deck().section(i, "").unwrap().contains("example.com"));
        }
    }
}

#[test]
fn notes_cut_short() {
    let bytes = changed("08-structure", |p| cut(p, "ppt/notesSlides/notesSlide1.xml"));
    let (mut s, damaged) = all_of(&bytes);
    assert!(damaged.is_empty());
    for slide in s.everything().unwrap().order {
        let _ = apply(&mut s, Edit::Notes { slide, text: "Changed".into() });
    }
    assert_eq!(parts(&bytes)["ppt/notesSlides/notesSlide1.xml"], parts(&s.bytes().unwrap())["ppt/notesSlides/notesSlide1.xml"]);
}

#[test]
fn a_script_with_a_damaged_slide_is_touched_by_hand() {
    let mut s = Session::new("en-US").unwrap();
    let id = s.everything().unwrap().order[0];
    let first = pptx::Written { id, title: Vec::new(), lines: Vec::new(), notes: String::new() };
    let more = pptx::Written { id: 400, title: Vec::new(), lines: Vec::new(), notes: "Said".into() };
    apply(&mut s, Edit::Script { order: Some(vec![id, 400]), slides: vec![first, more] }).unwrap();
    let whole = s.bytes().unwrap();
    assert!(Session::open(whole.clone()).unwrap().scripted());
    let mut all = parts(&whole);
    let last = all.keys().filter(|n| n.starts_with("ppt/slides/slide")).next_back().cloned().unwrap();
    cut(&mut all, &last);
    let (s, damaged) = all_of(&pack(&all));
    assert_eq!((s.scripted(), damaged.len()), (false, 1));
}

#[test]
fn thousands_of_groups_one_in_another() {
    let bytes = changed("01-text", |p| {
        let open = "<p:grpSp><p:nvGrpSpPr><p:cNvPr id=\"9\" name=\"g\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>".repeat(6000);
        swap(p, "ppt/slides/slide1.xml", "</p:spTree>", &format!("{open}{}</p:spTree>", "</p:grpSp>".repeat(6000)));
    });
    // On the stack that a thread of the app has.
    std::thread::Builder::new().stack_size(2 << 20).spawn(move || drop(Session::open(bytes).map(|mut s| s.everything().map(|c| c.slides.len())))).unwrap().join().unwrap();
}

#[test]
fn paths_that_go_outside() {
    let bytes = changed("06-media", |p| {
        p.insert("../../outside.xml".into(), b"<x/>".to_vec());
        for name in p.keys().filter(|n| n.starts_with("ppt/slides/_rels/")).cloned().collect::<Vec<_>>() {
            let text = String::from_utf8(p[&name].clone()).unwrap().replace("../media/", "../../../../../Windows/");
            p.insert(name, text.into_bytes());
        }
    });
    let (s, _) = all_of(&bytes);
    assert!(lacks(&bytes).concat().contains(&"picture".to_string()));
    assert!(s.deck().media("../../../Windows/win.ini").is_none());
}

#[test]
fn names_with_html() {
    let bytes = changed("01-text", |p| swap(p, "ppt/slides/slide1.xml", "name=\"", "name=\"&lt;img src=x onerror=alert(1)&gt;&quot;"));
    let (s, _) = all_of(&bytes);
    assert!(!s.deck().section(0, "").unwrap().contains("<img"));
}

#[test]
fn two_slides_with_the_same_number() {
    let bytes = changed("08-structure", |p| {
        let text = String::from_utf8(p["ppt/presentation.xml"].clone()).unwrap();
        let ids: Vec<&str> = text.split("<p:sldId id=\"").skip(1).map(|t| t.split('"').next().unwrap()).collect();
        let new = text.replacen(&format!("<p:sldId id=\"{}\"", ids[1]), &format!("<p:sldId id=\"{}\"", ids[0]), 1);
        p.insert("ppt/presentation.xml".into(), new.into_bytes());
    });
    let mut s = Session::open(bytes).unwrap();
    let order = s.everything().unwrap().order;
    let slides = parts(&s.bytes().unwrap()).keys().filter(|n| n.starts_with("ppt/slides/slide")).count();
    let mut turned = order.clone();
    turned.reverse();
    // Which one is meant cannot be known, so none is lost.
    assert!(apply(&mut s, Edit::Order { order: turned }).is_err());
    assert_eq!(parts(&s.bytes().unwrap()).keys().filter(|n| n.starts_with("ppt/slides/slide")).count(), slides);
}

#[test]
fn what_cannot_be_opened_says_why() {
    let open = |bytes: Vec<u8>| Deck::open(bytes).err().unwrap();
    let whole = fixture("08-structure");
    assert!(matches!(open(whole[..whole.len() / 2].to_vec()), Error::NotDocx));
    assert!(matches!(open(Vec::new()), Error::NotDocx));
    assert!(matches!(open(changed("08-structure", |p| drop(p.remove("_rels/.rels")))), Error::NotDocx));
    assert!(matches!(open(changed("08-structure", |p| drop(p.remove("ppt/presentation.xml")))), Error::MissingPart(_)));
    assert!(matches!(open(changed("08-structure", |p| cut(p, "ppt/presentation.xml"))), Error::Xml { .. }));
    // A document of Word with another name.
    let word = changed("08-structure", |p| drop(p.insert("ppt/presentation.xml".into(), b"<w:document xmlns:w=\"w\"/>".to_vec())));
    assert!(matches!(open(word), Error::Invalid(_)));
}
