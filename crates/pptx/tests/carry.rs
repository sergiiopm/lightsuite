//! Slides from one deck to another. With `PPTX_CASES=<folder>` it leaves the decks for PowerPoint.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{Cursor, Read, Write};
use std::sync::Arc;

use pptx::{Arrived, Changed, Edit, List, Run, ScriptLine, Session, Written};

const ALL: [&str; 11] =
    ["01-text", "02-shapes", "03-drawing", "04-tables", "05-smartart", "06-media", "07-motion", "08-structure", "09-objects", "11-modern-comments", "12-foreign"];
type Parts = BTreeMap<String, Vec<u8>>;

fn file(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/{name}.pptx", env!("CARGO_MANIFEST_DIR"))).unwrap()
}
fn parts(bytes: &[u8]) -> Parts {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let total = zip.len();
    let read = |i| {
        let mut file = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        file.read_to_end(&mut data).unwrap();
        (file.name().to_string(), data)
    };
    (0..total).map(read).collect()
}
/// The same deck with other text in a part.
fn with(bytes: &[u8], part: &str, change: impl Fn(&str) -> String) -> Vec<u8> {
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in parts(bytes) {
        out.start_file(name.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        let data = if name == part { change(std::str::from_utf8(&data).unwrap()).into_bytes() } else { data };
        out.write_all(&data).unwrap();
    }
    out.finish().unwrap().into_inner()
}
fn text(parts: &Parts, name: &str) -> String {
    String::from_utf8(parts.get(name).unwrap_or_else(|| panic!("no {name}")).clone()).unwrap()
}
fn sized(bytes: &[u8], w: u32, h: u32) -> Vec<u8> {
    with(bytes, "ppt/presentation.xml", |t| {
        let at = t.find("<p:sldSz").unwrap();
        let end = at + t[at..].find("/>").unwrap() + 2;
        format!("{}<p:sldSz cx=\"{}\" cy=\"{}\"/>{}", &t[..at], w * 12_700, h * 12_700, &t[end..])
    })
}
/// A deck with colors that no other has.
fn dyed(bytes: Vec<u8>, color: &str) -> Vec<u8> {
    let mut s = Session::open(bytes).unwrap();
    let mut theme = s.deck().theme().unwrap();
    theme.colors[4] = color.into();
    s.apply(Edit::Theme { theme }, false, None, None).unwrap();
    s.bytes().unwrap()
}
fn script() -> Session {
    let mut s = Session::new("es-ES").unwrap();
    let run = |t: &str| vec![Run { text: t.into(), bold: false, italic: false, link: None, look: None }];
    let slide = |id: u32, title: &str, lines: &[&str]| Written {
        id,
        title: run(title),
        lines: lines.iter().enumerate().map(|(i, t)| ScriptLine { id: id * 10 + i as u32, runs: run(t), list: List::None, level: 0, picture: None }).collect(),
        notes: format!("notes of {title}"),
    };
    let slides = vec![slide(256, "Portada", &["Una propuesta"]), slide(257, "Tres cambios", &["42 puestos", "9 quieren más"]), slide(258, "Texto", &["Una frase larga que ocupa lo suyo y explica por qué se pide"])];
    s.apply(Edit::Script { order: Some(vec![256, 257, 258]), slides }, false, None, None).unwrap();
    s
}
fn ids(s: &mut Session) -> Vec<u32> {
    s.everything().unwrap().order
}
/// Puts slides of one deck at the end of another, and answers their numbers there.
fn paste(from: &mut Session, slides: &[u32], to: &mut Session, keep: bool) -> (Vec<u32>, Changed) {
    let key = format!("{slides:?}");
    to.offer_slides(&key, Arc::new(from.carry(slides).unwrap()));
    let order = ids(to);
    let first = order.iter().max().unwrap() + 1;
    let new: Vec<u32> = (first..).take(slides.len()).collect();
    let done = to.apply(Edit::PasteSlides { after: *order.last().unwrap(), ids: new.clone(), clip: key, keep, again: false }, false, None, None).unwrap();
    assert_eq!(done.order, [order, new.clone()].concat());
    (new, done)
}
fn arrived(c: &Changed) -> Arrived {
    c.arrived.clone().unwrap()
}
fn leave(name: &str, bytes: &[u8]) {
    if let Some(folder) = std::env::var_os("PPTX_CASES") {
        std::fs::write(std::path::Path::new(&folder).join(format!("carry-{name}.pptx")), bytes).unwrap();
    }
}
fn values<'t>(text: &'t str, before: &'t str) -> impl Iterator<Item = &'t str> {
    text.split(before).skip(1).filter_map(|t| t.split('"').next())
}
/// Everything that PowerPoint asks of a package to open it without repairs, as far as this can see.
fn whole(bytes: &[u8], what: &str) -> Parts {
    let all = parts(bytes);
    let types = text(&all, "[Content_Types].xml");
    let known: HashSet<String> = all.keys().map(|k| k.to_lowercase()).collect();
    let mut linked = BTreeSet::new();
    for (name, data) in all.iter().filter(|(n, _)| n.ends_with(".rels")) {
        let rels = std::str::from_utf8(data).unwrap();
        let part = name.replace("_rels/", "").trim_end_matches(".rels").to_string();
        let folder = part.rsplit_once('/').map_or("", |p| p.0);
        let mut have = HashSet::new();
        for r in rels.split("<Relationship ").skip(1) {
            let r = r.split("/>").next().unwrap();
            assert!(have.insert(values(r, "Id=\"").next().unwrap().to_string()), "{what}: a repeated relation in {name}");
            if r.contains("TargetMode=\"External\"") {
                continue;
            }
            let target = values(r, "Target=\"").next().unwrap();
            let mut path: Vec<&str> = if target.starts_with('/') { Vec::new() } else { folder.split('/').filter(|p| !p.is_empty()).collect() };
            for step in target.trim_start_matches('/').split('/') {
                if step == ".." { path.pop(); } else { path.push(step) }
            }
            let to = path.join("/");
            assert!(known.contains(&to.to_lowercase()), "{what}: {name} leads to {to}, which is not there");
            linked.insert(to);
        }
        if let Some(own) = all.get(&part).and_then(|d| std::str::from_utf8(d).ok()) {
            for id in ["r:id=\"", "r:embed=\"", "r:link=\"", "r:dm=\"", "r:pict=\""].iter().flat_map(|a| values(own, a)).filter(|i| !i.is_empty()) {
                assert!(have.contains(id), "{what}: {part} names {id}");
            }
        }
    }
    let mut big = HashSet::new();
    for (name, data) in all.iter().filter(|(n, _)| *n == "ppt/presentation.xml" || (n.contains("slideMasters/slideMaster") && !n.ends_with(".rels"))) {
        let own = std::str::from_utf8(data).unwrap();
        for id in own.split("<p:sldMasterId ").skip(1).chain(own.split("<p:sldLayoutId ").skip(1)).filter_map(|e| values(e, " id=\"").next().or_else(|| values(e, "id=\"").next())) {
            assert!(big.insert(id.to_string()), "{what}: {id} twice, in {name}");
        }
    }
    for name in all.keys().filter(|n| n.starts_with("ppt/") && !n.ends_with(".rels")) {
        let ext = name.rsplit('.').next().unwrap();
        let typed = types.contains(&format!("PartName=\"/{name}\"")) || types.to_lowercase().contains(&format!("extension=\"{}\"", ext.to_lowercase()));
        assert!(typed, "{what}: {name} has no type");
        assert!(linked.contains(name), "{what}: nobody leads to {name}");
    }
    all
}
fn count(all: &Parts, start: &str) -> usize {
    all.keys().filter(|n| n.starts_with(start) && !n.contains("_rels")).count()
}

#[test]
fn every_slide_goes_to_every_kind_of_deck_and_comes_back() {
    for name in ALL {
        for (at, mut to) in [("imported", Session::open(dyed(file("01-text"), "0055AA")).unwrap()), ("script", script())] {
            for keep in [false, true] {
                let what = format!("{name}-{at}-{keep}");
                let mut from = Session::open(file(name)).unwrap();
                let all = ids(&mut from);
                let before = to.bytes().unwrap();
                let (new, done) = paste(&mut from, &all, &mut to, keep);
                assert_eq!(arrived(&done).other_look, !keep, "{what}");
                assert_eq!((arrived(&done).links, arrived(&done).missing), (vec![], vec![]), "{what}");
                assert_eq!(from.bytes().unwrap(), Session::open(file(name)).unwrap().bytes().unwrap(), "{what}");
                let after = to.bytes().unwrap();
                leave(&what, &after);
                let now = whole(&after, &what);
                // Only what lists slides, masters and parts is another, and the authors when both have them.
                let shared = ["[Content_Types].xml", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels", "ppt/tableStyles.xml"];
                for (part, data) in parts(&before).iter().filter(|(n, _)| !shared.contains(&n.as_str())) {
                    assert!(now.get(part) == Some(data) || (!keep && part.contains("slideMaster")), "{what}: {part} is another");
                }
                for (&old, &id) in all.iter().zip(&new) {
                    let (a, b) = (from.shapes(old).unwrap(), to.shapes(id).unwrap());
                    assert_eq!(a.iter().map(|s| (&s.name, &s.kind)).collect::<Vec<_>>(), b.iter().map(|s| (&s.name, &s.kind)).collect::<Vec<_>>(), "{what}");
                    let letters = |s: &Session, id| s.texts(id).unwrap().iter().map(|t| t.text.clone()).collect::<Vec<_>>();
                    assert_eq!(letters(&from, old), letters(&to, id), "{what}");
                    to.render(id, "").unwrap();
                }
                let mut again = Session::open(after).unwrap();
                assert_eq!((again.scripted(), ids(&mut again)), (at == "script", done.order), "{what}");
                to.undo().unwrap().unwrap();
                assert!(to.bytes().unwrap() == before, "{what}: undone, it is not as it was");
                to.redo().unwrap().unwrap();
                whole(&to.bytes().unwrap(), &what);
                to.undo().unwrap().unwrap();
            }
        }
    }
}

#[test]
fn charts_bring_their_workbooks_and_pictures_come_once() {
    for (name, folder) in [("09-objects", "ppt/embeddings/"), ("06-media", "ppt/media/")] {
        let held = |bytes: &[u8]| {
            let mut all: Vec<Vec<u8>> = parts(bytes).into_iter().filter(|(n, _)| n.starts_with(folder)).map(|p| p.1).collect();
            all.sort();
            all
        };
        let mut from = Session::open(file(name)).unwrap();
        let mut to = script();
        let all = ids(&mut from);
        paste(&mut from, &all, &mut to, false);
        assert!(!held(&file(name)).is_empty());
        assert!(held(&to.bytes().unwrap()) == held(&file(name)), "{name}");
    }
}

#[test]
fn the_look_is_the_one_of_here_or_the_one_it_had() {
    let mut from = Session::open(dyed(file("01-text"), "AA0000")).unwrap();
    let mut to = Session::open(dyed(file("12-foreign"), "0055AA")).unwrap();
    let all = ids(&mut from);
    let before = parts(&to.bytes().unwrap());
    let (new, _) = paste(&mut from, &all, &mut to, false);
    let one = parts(&to.bytes().unwrap());
    // On the layouts there were.
    assert_eq!((count(&one, "ppt/slideMasters"), count(&one, "ppt/slideLayouts")), (1, count(&before, "ppt/slideLayouts")));
    // Said again with the other answer, as one change.
    let key = format!("{all:?}");
    let last = *ids(&mut to).iter().rev().nth(new.len()).unwrap();
    let c = to.apply(Edit::PasteSlides { after: last, ids: new.clone(), clip: key, keep: true, again: true }, false, None, None).unwrap();
    assert!(!arrived(&c).other_look);
    let kept = whole(&to.bytes().unwrap(), "kept");
    assert_eq!((count(&kept, "ppt/slideMasters"), count(&kept, "ppt/theme")), (2, count(&before, "ppt/theme") + 1));
    assert!(text(&kept, "ppt/theme/theme2.xml").contains("AA0000") || text(&kept, "ppt/theme/theme3.xml").contains("AA0000"));
    // Drawn as it was, but for the names of its parts.
    let drawn = |s: &Session, id| { let h = s.render(id, "").unwrap(); h.split("data-id").map(|p| p.len()).sum::<usize>() };
    for (a, b) in all.iter().zip(&new) {
        assert_eq!(drawn(&from, *a), drawn(&to, *b));
    }
    // Once something else is written it cannot be chosen any more, and nothing goes away.
    let here = to.bytes().unwrap();
    to.apply(Edit::Hide { slide: new[0], on: true }, false, None, None).unwrap();
    let late = Edit::PasteSlides { after: last, ids: new.clone(), clip: format!("{all:?}"), keep: false, again: true };
    assert!(to.apply(late, false, None, None).is_err());
    to.undo().unwrap();
    assert_eq!(to.bytes().unwrap(), here);
    // The second time its master is here.
    paste(&mut from, &all[..1], &mut to, true);
    let twice = whole(&to.bytes().unwrap(), "twice");
    assert_eq!((count(&twice, "ppt/slideMasters"), count(&twice, "ppt/slideLayouts")), (2, count(&kept, "ppt/slideLayouts")));
    to.undo().unwrap();
    to.undo().unwrap();
    assert_eq!(parts(&to.bytes().unwrap()), before);
    leave("look-kept", &{ to.redo().unwrap(); to.bytes().unwrap() });
}

#[test]
fn a_layout_that_is_not_here_comes_and_others_are_found_by_what_they_are() {
    let source = with(&dyed(file("01-text"), "AA0000"), "ppt/slideLayouts/slideLayout2.xml", |t| t.replacen(" type=\"obj\"", "", 1).replacen("<p:cSld name=\"", "<p:cSld name=\"Mine ", 1));
    let mut from = Session::open(source).unwrap();
    let mut to = Session::open(file("12-foreign")).unwrap();
    let all = ids(&mut from);
    paste(&mut from, &all, &mut to, false);
    let names = |s: &Session| s.deck().layouts().into_iter().map(|l| l.name).filter(|n| n.starts_with("Mine")).count();
    assert_eq!(names(&to), 1);
    let one = to.bytes().unwrap();
    leave("layout", &one);
    assert_eq!(count(&whole(&one, "layout"), "ppt/slideMasters"), 1);
    paste(&mut from, &all, &mut to, false);
    assert_eq!(names(&to), 1);
}

#[test]
fn links_go_with_their_slides_or_are_said() {
    let link = |t: &str| t.replacen("<p:cNvPr id=\"2\" name=\"Rectangle 1\"/>", "<p:cNvPr id=\"2\" name=\"Rectangle 1\"><a:hlinkClick r:id=\"rId77\" action=\"ppaction://hlinksldjump\"/></p:cNvPr>", 1);
    // Whatever the first shape is called.
    let first = |t: &str| -> String {
        let done = link(t);
        if done != t { return done; }
        let tree = t.find("</p:grpSpPr>").unwrap();
        let at = tree + t[tree..].find("<p:cNvPr ").unwrap();
        let end = at + t[at..].find('>').unwrap();
        let hlink = "<a:hlinkClick r:id=\"rId77\" action=\"ppaction://hlinksldjump\"/>";
        if t[..end].ends_with('/') { format!("{}>{hlink}</p:cNvPr>{}", &t[..end - 1], &t[end + 1..]) } else { format!("{}>{hlink}{}", &t[..end], &t[end + 1..]) }
    };
    let bytes = with(&file("01-text"), "ppt/slides/slide1.xml", first);
    let bytes = with(&bytes, "ppt/slides/_rels/slide1.xml.rels", |t| t.replace("</Relationships>", "<Relationship Id=\"rId77\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slide3.xml\"/></Relationships>"));
    let mut from = Session::open(bytes).unwrap();
    let mut to = Session::open(file("12-foreign")).unwrap();
    let all = ids(&mut from);
    let (_, both) = paste(&mut from, &[all[0], all[2]], &mut to, false);
    assert!(arrived(&both).links.is_empty());
    let now = whole(&to.bytes().unwrap(), "links");
    let own = now.iter().filter(|(n, d)| n.contains("slides/_rels") && d.windows(5).any(|w| w == b"rId77")).map(|(n, _)| n.clone()).collect::<Vec<_>>();
    assert_eq!(own.len(), 1);
    assert!(!text(&now, &own[0]).contains("\"slide3.xml\""));
    leave("links", &to.bytes().unwrap());
    let (_, alone) = paste(&mut from, &all[..1], &mut to, false);
    assert_eq!(arrived(&alone).links.len(), 1);
    assert!(!arrived(&alone).links[0].is_empty());
    whole(&to.bytes().unwrap(), "links alone");
    // In its own deck it goes on leading there.
    from.offer_slides("home", Arc::new(from.carry(&all[..1]).unwrap()));
    let home = from.apply(Edit::PasteSlides { after: all[3], ids: vec![900], clip: "home".into(), keep: false, again: false }, false, None, None).unwrap();
    assert!(arrived(&home).links.is_empty());
    whole(&from.bytes().unwrap(), "links at home");
}

#[test]
fn a_slide_goes_on_paper_of_another_size() {
    for (name, w, h, k, left) in [("big", 1440, 810, 1.5, 0.0), ("narrow", 720, 540, 0.75, 0.0), ("tall", 540, 780, 0.5625, 0.0), ("wide", 1200, 540, 1.0, 120.0)] {
        for keep in [false, true] {
            let mut from = Session::open(dyed(file("01-text"), "AA0000")).unwrap();
            let mut to = Session::open(sized(&file("12-foreign"), w, h)).unwrap();
            let all = ids(&mut from);
            let (new, _) = paste(&mut from, &all, &mut to, keep);
            let (a, b) = (from.shapes(all[3]).unwrap(), to.shapes(new[3]).unwrap());
            for (a, b) in a.iter().zip(&b) {
                assert!((b.x - a.x * k - left * 12_700.0).abs() < 2.0 && (b.w - a.w * k).abs() < 2.0, "{name} {keep}: {} {} {}", a.name, a.x, b.x);
            }
            whole(&to.bytes().unwrap(), name);
            leave(&format!("size-{name}-{keep}"), &to.bytes().unwrap());
            if keep {
                paste(&mut from, &all, &mut to, true);
                assert_eq!(count(&parts(&to.bytes().unwrap()), "ppt/slideMasters"), 2);
            }
        }
    }
}

#[test]
fn authors_are_the_same_people_and_comments_keep_their_answers() {
    let mut to = Session::open(file("08-structure")).unwrap();
    let mut from = Session::open(file("08-structure")).unwrap();
    let all = ids(&mut from);
    let (new, _) = paste(&mut from, &all, &mut to, false);
    let bytes = to.bytes().unwrap();
    leave("comments", &bytes);
    let now = whole(&bytes, "comments");
    assert_eq!(text(&now, "ppt/commentAuthors.xml").matches("<p:cmAuthor ").count(), 2);
    let marks: Vec<(String, String)> = now
        .iter()
        .filter(|(n, _)| n.starts_with("ppt/comments/"))
        .flat_map(|(_, d)| String::from_utf8(d.clone()).unwrap().split("<p:cm ").skip(1).map(|c| (values(c, "authorId=\"").next().unwrap().to_string(), values(c, " idx=\"").next().unwrap().to_string())).collect::<Vec<_>>())
        .collect();
    assert_eq!(marks.iter().collect::<HashSet<_>>().len(), marks.len());
    let remarks = to.deck().remarks().unwrap();
    let of = |id: u32| remarks.iter().find(|r| r.0 == id).map(|r| r.1.clone());
    assert_eq!(of(all[1]), of(new[1]));
    assert_eq!(of(new[1]).unwrap()[0].answers.len(), 1);
    // The ones of today go to a deck that had none.
    let mut from = Session::open(file("11-modern-comments")).unwrap();
    let mut to = Session::open(file("01-text")).unwrap();
    let slides = ids(&mut from);
    let (new, _) = paste(&mut from, &slides, &mut to, false);
    leave("comments-new", &to.bytes().unwrap());
    let remarks = to.deck().remarks().unwrap();
    assert_eq!((remarks[0].0, remarks[0].1[0].author.as_str()), (new[0], "Reviewer"));
}

#[test]
fn a_script_goes_on_being_one() {
    let mut from = script();
    let mut to = Session::open(dyed(script().bytes().unwrap(), "0055AA")).unwrap();
    let all = ids(&mut from);
    let (new, done) = paste(&mut from, &all, &mut to, false);
    // A cover is still one in the middle, where nothing would guess it.
    let mine: Vec<_> = done.slides.iter().filter(|s| new.contains(&s.id)).collect();
    assert_eq!(mine.iter().map(|s| (s.auto, s.reading.composition.is_some(), s.reading.by_hand)).collect::<Vec<_>>(), vec![(false, true, false), (true, true, false), (true, true, false)]);
    assert_eq!(mine[1].reading.notes, "notes of Tres cambios");
    assert_eq!(count(&parts(&to.bytes().unwrap()), "ppt/slideMasters"), 1);
    // And one of others can be written in, with nothing of it lost.
    for name in ALL {
        let mut from = Session::open(file(name)).unwrap();
        let slides = ids(&mut from);
        let (new, done) = paste(&mut from, &slides, &mut to, false);
        let order = done.order.clone();
        for view in done.slides.iter().filter(|s| new.contains(&s.id)) {
            // A title with nothing in it says nothing.
            let title = view.reading.title.is_empty();
            let names = |s: &Session| s.shapes(view.id).unwrap().into_iter().filter(|s| !(title && s.name.starts_with("Título"))).map(|s| (s.name, s.kind)).collect::<Vec<_>>();
            let had = names(&to);
            let mut lines = view.reading.lines.clone();
            if let Some(l) = lines.iter_mut().find(|l| l.runs.first().is_some_and(|r| !r.text.is_empty())) {
                l.runs[0].text.push('x');
            }
            to.apply(Edit::Script { order: Some(order.clone()), slides: vec![Written { id: view.id, title: view.reading.title.clone(), lines, notes: view.reading.notes.clone() }] }, false, None, None).unwrap();
            assert_eq!(names(&to), had, "{name} {}", view.id);
        }
        whole(&to.bytes().unwrap(), name);
        leave(&format!("written-{name}"), &to.bytes().unwrap());
    }
}

#[test]
fn in_its_own_deck_nothing_is_adapted_and_several_go_at_once() {
    let mut s = Session::open(file("08-structure")).unwrap();
    let all = ids(&mut s);
    let before = s.bytes().unwrap();
    s.offer_slides("k", Arc::new(s.carry(&[all[0], all[4]]).unwrap()));
    let c = s.apply(Edit::PasteSlides { after: all[1], ids: vec![900, 901], clip: "k".into(), keep: false, again: false }, false, None, None).unwrap();
    assert_eq!(c.order, [&all[..2], &[900, 901], &all[2..]].concat());
    assert!(!arrived(&c).other_look);
    assert!(c.sections.iter().find(|x| x.slides.contains(&all[1])).unwrap().slides.contains(&901));
    whole(&s.bytes().unwrap(), "home");
    s.undo().unwrap();
    assert_eq!(s.bytes().unwrap(), before);
    let c = s.apply(Edit::Delete { slide: all[1], more: vec![all[2], all[3]] }, false, None, None).unwrap();
    assert_eq!(c.order, [all[0], all[4], all[5]]);
    s.undo().unwrap();
    assert_eq!(s.bytes().unwrap(), before);
    assert!(s.apply(Edit::Delete { slide: all[0], more: all[1..].to_vec() }, false, None, None).is_err());
    assert_eq!(s.bytes().unwrap(), before);
}

/// As LibreOffice 5 wrote them: a type for each `.rels` and none for the rest.
fn without_default(bytes: &[u8]) -> Vec<u8> {
    let rels: Vec<String> = parts(bytes).into_keys().filter(|n| n.ends_with(".rels")).collect();
    let out = with(bytes, "[Content_Types].xml", |t| {
        let at = t.find("Extension=\"rels\"").unwrap();
        let (from, to) = (t[..at].rfind('<').unwrap(), at + t[at..].find("/>").unwrap() + 2);
        let own: String = rels.iter().map(|n| format!("<Override PartName=\"/{n}\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>")).collect();
        format!("{}{}", &t[..from], &t[to..]).replace("</Types>", &format!("{own}</Types>"))
    });
    assert!(!text(&parts(&out), "[Content_Types].xml").contains("Extension=\"rels\""));
    out
}

/// With `PPTX_REAL=<folder>`, also with the decks that are there.
#[test]
fn a_new_rels_has_a_type_in_a_deck_without_a_default() {
    let mut decks: Vec<(String, Vec<u8>)> = ["01-text", "08-structure", "12-foreign"].map(|n| (n.to_string(), without_default(&file(n)))).into();
    if let Some(folder) = std::env::var_os("PPTX_REAL") {
        decks.extend(std::fs::read_dir(folder).unwrap().map(|f| f.unwrap().path()).map(|p| (p.file_stem().unwrap().to_string_lossy().into_owned(), std::fs::read(p).unwrap())));
    }
    for (name, original) in decks {
        for route in ["note", "new", "pasted", "shapes", "duplicate"] {
            let mut s = Session::open(original.clone()).unwrap();
            let had = parts(&s.bytes().unwrap());
            let slide = ids(&mut s)[0];
            match route {
                "note" => drop(s.apply(Edit::Notes { slide, text: "Una nota".into() }, false, None, None).unwrap()),
                "new" => {
                    let layout = s.layouts(slide, false, "").unwrap().0[0].0.part.clone();
                    s.apply(Edit::Insert { slide: 9_000, layout, after: slide }, false, None, None).unwrap();
                }
                "pasted" => drop(paste(&mut Session::open(file("05-smartart")).unwrap(), &[256], &mut s, true)),
                "shapes" => {
                    let mut from = Session::open(file("05-smartart")).unwrap();
                    let keys: Vec<_> = from.deck().shapes(0).unwrap().iter().map(|x| x.key()).collect();
                    s.offer("k", Arc::new(from.take(256, &keys).unwrap()), &[]);
                    s.apply(Edit::Paste { slide, clip: "k".into() }, false, None, None).unwrap();
                }
                _ => drop(s.apply(Edit::Duplicate { slide, copy: 9_000 }, false, None, None).unwrap()),
            }
            let saved = s.bytes().unwrap();
            let all = parts(&saved);
            let types = text(&all, "[Content_Types].xml");
            for rels in all.keys().filter(|n| n.ends_with(".rels")) {
                assert!(types.contains("Extension=\"rels\"") || types.contains(&format!("PartName=\"/{rels}\"")), "{name}, {route}: {rels} has no type");
            }
            assert!(types.matches("Extension=\"rels\"").count() < 2, "{name}, {route}");
            leave(&format!("rels-{route}-{name}"), &saved);
            s.undo().unwrap();
            assert!(parts(&s.bytes().unwrap()) == had, "{name}, {route}: undone is not the same");
            if route == "note" {
                // As the first beta left it: one more slide mends it.
                let bad = with(&saved, "[Content_Types].xml", |t| t.replace("<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>", ""));
                let mut s = Session::open(bad).unwrap();
                let layout = s.layouts(slide, false, "").unwrap().0[0].0.part.clone();
                s.apply(Edit::Insert { slide: 9_000, layout, after: slide }, false, None, None).unwrap();
                let mended = s.bytes().unwrap();
                assert!(text(&parts(&mended), "[Content_Types].xml").contains("Extension=\"rels\""), "{name}: not mended");
                leave(&format!("rels-mended-{name}"), &mended);
            }
        }
    }
}
