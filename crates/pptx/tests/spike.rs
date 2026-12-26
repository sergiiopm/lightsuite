//! The edits over the decks PowerPoint made, judged by the parts they touch.
//! `tools/pptx-qa` asks PowerPoint itself.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read, Write};
use std::path::PathBuf;

use pptx::{Deck, Shape, ShapeKey, Verdict};

type Parts = BTreeMap<String, Vec<u8>>;

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn bytes(name: &str) -> Vec<u8> {
    std::fs::read(fixtures().join(format!("{name}.pptx"))).unwrap()
}

fn parts(bytes: &[u8]) -> Parts {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..zip.len())
        .map(|i| {
            let mut f = zip.by_index(i).unwrap();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            (f.name().to_string(), data)
        })
        .collect()
}

/// A fixture with some parts rewritten by `f`, for what PowerPoint does not make.
fn changed(name: &str, f: impl FnOnce(&mut Parts)) -> Vec<u8> {
    let mut all = parts(&bytes(name));
    f(&mut all);
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (n, data) in &all {
        zip.start_file(n.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    let out = zip.finish().unwrap().into_inner();
    // For opening the same cases in PowerPoint, see tools/pptx-qa/README.md.
    if let Some(folder) = std::env::var_os("PPTX_CASES") {
        let case = std::thread::current().name().unwrap_or("case").to_string();
        std::fs::write(PathBuf::from(folder).join(format!("{case}.pptx")), &out).unwrap();
    }
    out
}

fn swap(parts: &mut Parts, name: &str, from: &str, to: &str) {
    let old = text(parts, name).to_string();
    assert!(old.contains(from), "{name} has no {from}");
    parts.insert(name.into(), old.replacen(from, to, 1).into_bytes());
}

/// Links a part of 08-structure to its slide 5: on its first shape and as an unused relationship.
fn link_to_slide_5(parts: &mut Parts, part: &str) {
    let (folder, file) = part.rsplit_once('/').unwrap();
    let kind = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide";
    let rel = |id: &str| format!(r#"<Relationship Id="{id}" Type="{kind}" Target="../slides/slide5.xml"/>"#);
    swap(parts, &format!("{folder}/_rels/{file}.rels"), "</Relationships>", &format!("{}{}</Relationships>", rel("rId901"), rel("rId902")));
    // The first shape after the tree's own properties.
    let xml = text(parts, part).to_string();
    let at = xml.find("<p:sp>").unwrap();
    let at = at + xml[at..].find("<p:cNvPr ").unwrap();
    let end = at + xml[at..].find('>').unwrap();
    let link = r#"<a:hlinkClick r:id="rId901" action="ppaction://hlinksldjump"/>"#;
    let out = if xml[..end].ends_with('/') {
        format!("{}>{link}</p:cNvPr>{}", &xml[..end - 1], &xml[end + 1..])
    } else {
        format!("{}{link}{}", &xml[..=end], &xml[end + 1..])
    };
    parts.insert(part.into(), out.into_bytes());
}

/// Saves an edit and says which parts changed, appeared and went.
fn edit(name: &str, f: impl FnOnce(&mut Deck) -> pptx::Result<()>) -> (Deck, Parts, [BTreeSet<String>; 3]) {
    let before = bytes(name);
    let mut deck = Deck::open(before.clone()).unwrap();
    f(&mut deck).unwrap();
    let after = deck.save().unwrap();
    let (a, b) = (parts(&before), parts(&after));
    let changed = a.iter().filter(|(n, d)| b.get(*n).is_some_and(|x| x != *d)).map(|(n, _)| n.clone()).collect();
    let new = b.keys().filter(|n| !a.contains_key(*n)).cloned().collect();
    let gone = a.keys().filter(|n| !b.contains_key(*n)).cloned().collect();
    (Deck::open(after).unwrap(), b, [changed, new, gone])
}

fn set(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|n| n.to_string()).collect()
}

fn find(deck: &Deck, slide: usize, test: impl Fn(&Shape) -> bool) -> Shape {
    deck.shapes(slide).unwrap().into_iter().find(|s| test(s)).unwrap()
}

fn text<'a>(parts: &'a Parts, name: &str) -> &'a str {
    std::str::from_utf8(&parts[name]).unwrap()
}

#[test]
fn an_untouched_deck_is_the_same() {
    for f in std::fs::read_dir(fixtures()).unwrap() {
        let before = std::fs::read(f.unwrap().path()).unwrap();
        let after = Deck::open(before.clone()).unwrap().save().unwrap();
        assert!(parts(&before) == parts(&after));
    }
}

/// A type for a part that is not there is what PowerPoint calls a damaged file in some versions.
fn every_type_has_its_part(all: &Parts, why: &str) {
    let types = text(all, "[Content_Types].xml");
    for name in types.split("PartName=\"").skip(1).filter_map(|t| t.split('"').next()) {
        let there = all.keys().any(|k| k.eq_ignore_ascii_case(name.trim_start_matches('/')));
        assert!(there, "{why}: {name} has a type and is not in the package");
    }
}

#[test]
fn what_is_deleted_leaves_the_types_too() {
    for name in ["04-tables", "05-smartart", "06-media", "08-structure", "11-modern-comments", "12-foreign"] {
        every_type_has_its_part(&parts(&bytes(name)), "as it came");
        let slides = Deck::open(bytes(name)).unwrap().slides().unwrap().len();
        for slide in 0..slides.min(5) {
            if slides > 1 {
                let (_, after, [_, _, gone]) = edit(name, |d| d.delete_slide(slide));
                assert!(!gone.is_empty());
                every_type_has_its_part(&after, &format!("{name} without slide {}", slide + 1));
            }
        }
    }
}

#[test]
fn typing_changes_one_part() {
    let (deck, _, [changed, new, gone]) = edit("01-text", |d| {
        let id = find(d, 1, |s| s.name.contains("2") || s.placeholder.as_ref().is_some_and(|p| p.1 == 1)).id;
        d.set_text(1, id, "One & two\nThree")
    });
    assert_eq!((changed, new.len(), gone.len()), (set(&["ppt/slides/slide2.xml"]), 0, 0));
    assert!(deck.shapes(1).unwrap().iter().any(|s| s.text.as_deref() == Some("One & two\nThree")));
}

#[test]
fn an_inherited_position_becomes_its_own() {
    let title = |s: &Shape| s.placeholder.as_ref().is_some_and(|p| p.0 == "title");
    let before = Deck::open(bytes("08-structure")).unwrap();
    let was = find(&before, 0, title);
    assert_ne!(was.place_from, 0);
    let (deck, _, [changed, ..]) = edit("08-structure", |d| d.move_shape(0, was.id, 1000, -500));
    let now = find(&deck, 0, title);
    let (a, b) = (was.place.unwrap(), now.place.unwrap());
    assert_eq!((b.x - a.x, b.y - a.y, b.w, b.h, now.place_from), (1000.0, -500.0, a.w, a.h, 0));
    assert_eq!(changed, set(&["ppt/slides/slide1.xml"]));
}

#[test]
fn moving_inside_a_turned_group_follows_the_slide() {
    let before = Deck::open(bytes("03-drawing")).unwrap();
    let inside: Vec<Shape> = before.shapes(1).unwrap().into_iter().filter(|s| s.depth == 2).collect();
    assert!(inside.len() >= 4, "nested groups expected");
    for was in inside {
        let (deck, ..) = edit("03-drawing", |d| d.move_shape(1, was.id, 300_000, 200_000));
        let (a, b) = (was.place.unwrap(), find(&deck, 1, |s| s.id == was.id).place.unwrap());
        assert!((b.x - a.x - 300_000.0).abs() < 3.0 && (b.y - a.y - 200_000.0).abs() < 3.0, "{a:?} {b:?}");
    }
}

#[test]
fn both_copies_of_an_alternate_shape_move() {
    let deck = Deck::open(bytes("09-objects")).unwrap();
    let eq = find(&deck, 1, |s| s.text.as_deref().is_some_and(|t| t.contains('\u{fffc}')));
    let count = |p: &Parts, what: &str| text(p, "ppt/slides/slide2.xml").matches(what).count();
    let before = parts(&bytes("09-objects"));
    let (x, y) = (eq.place.unwrap().x, eq.place.unwrap().y);
    let at = |x: f64| format!("<a:off x=\"{x}\" y=\"{y}\"");
    assert_eq!(count(&before, &at(x)), 2, "one in Choice and one in Fallback");
    let (_, after, _) = edit("09-objects", |d| d.move_shape(1, eq.id, 12_345, 0));
    assert_eq!((count(&after, &at(x)), count(&after, &at(x + 12_345.0))), (0, 2));
    // The equation is not lost by typing over it.
    assert!(Deck::open(bytes("09-objects")).unwrap().set_text(1, eq.id, "gone").is_err());
}

/// Files of older versions have a third copy in VML; the public samples cover it.
#[test]
fn an_embedded_object_moves_with_its_picture() {
    let deck = Deck::open(bytes("09-objects")).unwrap();
    let ole = find(&deck, 1, |s| s.kind == "ole");
    let (_, after, [changed, ..]) = edit("09-objects", |d| d.move_shape(1, ole.id, 127_000, 0));
    assert_eq!(changed, set(&["ppt/slides/slide2.xml"]));
    let x = ole.place.unwrap().x + 127_000.0;
    assert_eq!(text(&after, "ppt/slides/slide2.xml").matches(&format!("<a:off x=\"{x}\"")).count(), 2);
}

#[test]
fn a_duplicate_owns_its_parts() {
    let (deck, after, [changed, new, gone]) = edit("09-objects", |d| d.duplicate_slide(0));
    assert_eq!(deck.slides().unwrap().len(), 3);
    assert_eq!(changed, set(&["[Content_Types].xml", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels"]));
    assert!(gone.is_empty());
    let kind = |k: &str| new.iter().filter(|n| n.contains(k) && !n.contains("_rels")).count();
    assert_eq!((kind("charts/chart"), kind("embeddings/")), (4, 4));
    assert!(!new.iter().any(|n| n.contains("Layout") || n.contains("media/")), "{new:?}");

    let (deck, after2, [_, new, _]) = edit("08-structure", |d| d.duplicate_slide(1));
    let copy = &deck.slides().unwrap()[2];
    let notes = new.iter().find(|n| n.starts_with("ppt/notesSlides/notes")).unwrap();
    let back = text(&after2, &notes.replace("notesSlides/", "notesSlides/_rels/").replace(".xml", ".xml.rels"));
    assert!(back.contains(&copy.replace("ppt/", "../")), "the notes point to the copy: {back}");
    assert!(new.iter().any(|n| n.starts_with("ppt/comments/")));
    assert!(text(&after2, "ppt/presentation.xml").contains(r#"<p14:sldId id="257"/><p14:sldId id="262"/>"#));
    drop(after);
}

#[test]
fn a_deleted_slide_takes_only_what_was_its_own() {
    let (deck, after, [changed, new, gone]) = edit("08-structure", |d| d.delete_slide(4));
    assert_eq!(deck.slides().unwrap().len(), 5);
    assert!(new.is_empty());
    let left: Vec<_> = gone.iter().filter(|n| !n.contains("_rels")).collect();
    assert_eq!(left.len(), 3, "slide, notes and comments: {gone:?}");
    // Slide 1 had a link to it.
    assert!(changed.contains("ppt/slides/slide1.xml"));
    assert!(!text(&after, "ppt/slides/slide1.xml").contains("hlinkClick"));
    let main = text(&after, "ppt/presentation.xml");
    assert!(!main.contains("\"260\""));
    assert!(main.contains(r#"<p:sldLst><p:sld r:id="rId2"/><p:sld r:id="rId7"/></p:sldLst>"#), "the custom show too");
}

#[test]
fn a_deleted_slide_leaves_no_link_anywhere() {
    let holders = [
        "ppt/slides/slide2.xml",
        "ppt/notesSlides/notesSlide1.xml",
        "ppt/slideLayouts/slideLayout2.xml",
        "ppt/slideMasters/slideMaster1.xml",
        "ppt/notesMasters/notesMaster1.xml",
    ];
    let before = changed("08-structure", |p| {
        for part in holders {
            link_to_slide_5(p, part);
        }
        // The outline of the saved view names slides as well.
        swap(
            p,
            "ppt/viewProps.xml",
            "<p:gridSpacing",
            r#"<p:outlineViewPr><p:cViewPr><p:scale><a:sx n="1" d="1"/><a:sy n="1" d="1"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:sldLst><p:sld r:id="rId1" collapse="1"/></p:sldLst></p:outlineViewPr><p:gridSpacing"#,
        );
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide5.xml"/></Relationships>"#;
        p.insert("ppt/_rels/viewProps.xml.rels".into(), rels.into());
    });
    let mut deck = Deck::open(before).unwrap();
    deck.delete_slide(4).unwrap();
    let after = parts(&deck.save().unwrap());
    assert!(!after.contains_key("ppt/slides/slide5.xml"));
    for (name, data) in after.iter().filter(|(n, _)| n.ends_with(".rels")) {
        assert!(!String::from_utf8_lossy(data).contains("slide5.xml"), "{name} still points to it");
    }
    for part in holders {
        assert!(!text(&after, part).contains("rId901"), "{part}");
    }
    assert!(!text(&after, "ppt/viewProps.xml").contains("<p:sld "));
}

#[test]
fn a_refused_deletion_changes_nothing() {
    // Something that is not a link, so the spike does not know how to let go.
    let before = changed("08-structure", |p| {
        link_to_slide_5(p, "ppt/slides/slide6.xml");
        swap(
            p,
            "ppt/slides/slide6.xml",
            r#"<a:hlinkClick r:id="rId901" action="ppaction://hlinksldjump"/>"#,
            r#"<a:unknown r:pict="rId901"/>"#,
        );
    });
    let mut deck = Deck::open(before.clone()).unwrap();
    deck.set_text(1, find(&deck, 1, |s| s.text.is_some()).id, "Kept").unwrap();
    let typed = deck.save().unwrap();
    assert!(deck.delete_slide(4).is_err());
    assert_eq!(deck.slides().unwrap().len(), 6);
    assert!(parts(&deck.save().unwrap()) == parts(&typed), "the earlier edit stays and nothing else changes");
    // Another slide can still go.
    deck.delete_slide(2).unwrap();
    assert_eq!(deck.slides().unwrap().len(), 5);
}

#[test]
fn a_refused_duplicate_changes_nothing() {
    // The slide is copied first; then its notes turn out to be damaged.
    let before = changed("08-structure", |p| swap(p, "ppt/notesSlides/_rels/notesSlide1.xml.rels", "</Relationships>", "<broken"));
    let mut deck = Deck::open(before.clone()).unwrap();
    assert!(deck.duplicate_slide(0).is_err());
    assert!(parts(&deck.save().unwrap()) == parts(&before));
}

#[test]
fn a_duplicate_takes_a_free_id() {
    let before = changed("08-structure", |p| {
        let main = text(p, "ppt/presentation.xml").replace("id=\"261\"", "id=\"2147483647\"");
        p.insert("ppt/presentation.xml".into(), main.into_bytes());
    });
    let mut deck = Deck::open(before).unwrap();
    deck.duplicate_slide(5).unwrap();
    deck.duplicate_slide(0).unwrap();
    let after = parts(&deck.save().unwrap());
    let main = text(&after, "ppt/presentation.xml");
    let list = &main[main.find("<p:sldIdLst>").unwrap()..main.find("</p:sldIdLst>").unwrap()];
    let ids: Vec<u32> = list.split("<p:sldId id=\"").skip(1).map(|s| s[..s.find('"').unwrap()].parse().unwrap()).collect();
    assert_eq!(ids, [256, 262, 257, 258, 259, 260, 2_147_483_647, 261]);
    // Once in the sections too.
    assert!(ids.iter().all(|i| main.matches(&format!("<p14:sldId id=\"{i}\"")).count() == 1));
}

#[test]
fn a_duplicate_has_a_creation_id_of_its_own() {
    let (deck, after, _) = edit("08-structure", |d| d.duplicate_slide(0));
    let id = |slide: &str| {
        let xml = text(&after, slide);
        let at = xml.find("<p14:creationId ").unwrap();
        xml[at..].split("val=\"").nth(1).unwrap().split('"').next().unwrap().parse::<u32>().unwrap()
    };
    let ids: BTreeSet<u32> = deck.slides().unwrap().iter().map(|s| id(s)).collect();
    assert_eq!(ids.len(), 7);
    assert_eq!(id("ppt/slides/slide1.xml"), 1_231_509_590, "the original keeps its own");
}

#[test]
fn a_repeated_shape_id_does_not_spread_an_edit() {
    let deck = Deck::open(bytes("02-shapes")).unwrap();
    let with_text: Vec<Shape> = deck.shapes(0).unwrap().into_iter().filter(|s| s.text.is_some() && s.place_from == 0).collect();
    let (a, b) = (&with_text[0], &with_text[1]);
    let before = changed("02-shapes", |p| {
        swap(p, "ppt/slides/slide1.xml", &format!("<p:cNvPr id=\"{}\"", b.id), &format!("<p:cNvPr id=\"{}\"", a.id))
    });
    for (nth, new) in [(0, "First"), (1, "Second")] {
        let mut deck = Deck::open(before.clone()).unwrap();
        let old = deck.shapes(0).unwrap();
        let key = ShapeKey { id: a.id, nth };
        deck.set_text(0, key, new).unwrap();
        deck.move_shape(0, key, 5000, 0).unwrap();
        let now = Deck::open(deck.save().unwrap()).unwrap().shapes(0).unwrap();
        for (was, is) in old.iter().zip(&now) {
            let mine = was.key() == key;
            assert_eq!(is.text.as_deref() == Some(new), mine, "{:?}", is.key());
            assert_eq!(was.place != is.place, mine, "{:?}", is.key());
        }
    }
}

/// Twins and strangers with one id: the equation of 09-objects, in both
/// branches of its `mc:AlternateContent`, and a plain shape given the same id.
#[test]
fn a_twin_is_told_from_a_stranger() {
    let deck = Deck::open(bytes("09-objects")).unwrap();
    let eq = find(&deck, 1, |s| s.text.as_deref().is_some_and(|t| t.contains('\u{fffc}')));
    let slide = "ppt/slides/slide2.xml";
    let (x, y) = (eq.place.unwrap().x, eq.place.unwrap().y);
    let stranger = format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{}" name="Stranger"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="900000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp></p:spTree>"#,
        eq.id
    );
    let before = changed("09-objects", |p| swap(p, slide, "</p:spTree>", &stranger));
    for (nth, moved) in [(0, 2), (1, 1)] {
        let mut deck = Deck::open(before.clone()).unwrap();
        deck.move_shape(1, ShapeKey { id: eq.id, nth }, 12_345, 0).unwrap();
        let after = parts(&deck.save().unwrap());
        assert_eq!(text(&after, slide).matches(&format!("<a:off x=\"{}\" y=\"{y}\"", x + 12_345.0)).count(), moved);
        assert_eq!(text(&after, slide).matches(&format!("<a:off x=\"{x}\" y=\"{y}\"")).count(), 3 - moved);
    }
}

#[test]
fn a_moved_slide_joins_the_section_it_lands_in() {
    let (deck, after, [changed, ..]) = edit("08-structure", |d| d.move_slide(0, 3));
    assert_eq!(changed, set(&["ppt/presentation.xml"]));
    let order: Vec<_> = deck.slides().unwrap().iter().map(|s| s.replace("ppt/slides/slide", "").replace(".xml", "")).collect();
    assert_eq!(order, ["2", "3", "4", "1", "5", "6"]);
    assert!(text(&after, "ppt/presentation.xml").contains(r#"<p14:sldId id="259"/><p14:sldId id="256"/><p14:sldId id="260"/>"#));
}

#[test]
fn every_slide_draws() {
    for f in std::fs::read_dir(fixtures()).unwrap() {
        let deck = Deck::open(std::fs::read(f.unwrap().path()).unwrap()).unwrap();
        for i in 0..deck.slides().unwrap().len() {
            assert!(deck.render(i).unwrap().html.contains("<section"));
        }
    }
}

#[test]
fn other_files_are_refused() {
    assert!(Deck::open(b"PK".to_vec()).is_err());
    assert!(Deck::open(Vec::new()).is_err());
}

/// Loose boxes on an empty slide, as `(left, top, width, height, size, text)` in a 960 by 540 grid.
fn loose(boxes: &[(i64, i64, i64, i64, i64, &str)]) -> Deck {
    let shapes: String = boxes
        .iter()
        .enumerate()
        .map(|(i, (x, y, w, h, size, t))| {
            let [x, y, w, h] = [x, y, w, h].map(|v| v * 12_700);
            let paragraphs: String = t.split('\n').map(|l| format!(r#"<a:p><a:r><a:rPr sz="{}"/><a:t>{l}</a:t></a:r></a:p>"#, size * 100)).collect();
            format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{}" name="Box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/>{paragraphs}</p:txBody></p:sp>"#, 50 + i)
        })
        .collect();
    let deck = changed("08-structure", |p| {
        let slide = text(p, "ppt/slides/slide3.xml").to_string();
        let (from, to) = (slide.find("<p:sp>").unwrap(), slide.rfind("</p:sp>").unwrap() + 7);
        p.insert("ppt/slides/slide3.xml".into(), format!("{}{shapes}{}", &slide[..from], &slide[to..]).into_bytes());
    });
    Deck::open(deck).unwrap()
}

fn outline(deck: &Deck, slide: usize) -> (Option<String>, Vec<String>) {
    let s = deck.script(slide).unwrap();
    (s.title.map(|t| t.text), s.lines.iter().map(|l| format!("{}{}", "  ".repeat(l.level), l.text)).collect())
}

#[test]
fn placeholders_make_a_good_script() {
    let deck = Deck::open(bytes("01-text")).unwrap();
    let (title, lines) = outline(&deck, 1);
    assert_eq!(title.as_deref(), Some("Lists and levels"));
    assert_eq!(lines[..3], ["First point", "  A detail", "    A deeper detail"]);
    let s = deck.script(1).unwrap();
    assert_eq!((s.verdict, s.why.len()), (Verdict::Good, 0));
    let notes = Deck::open(bytes("08-structure")).unwrap().script(0).unwrap().notes;
    assert_eq!(notes, "Notes of slide 1");
}

#[test]
fn loose_boxes_are_read_by_columns_or_by_rows() {
    // Two cards side by side, each with a heading over its text, written in another order.
    let cards = [
        (520, 200, 360, 200, 14, "Text of B"),
        (60, 30, 800, 60, 36, "Two options"),
        (520, 150, 360, 40, 20, "B"),
        (60, 200, 360, 200, 14, "Text of A"),
        (60, 150, 360, 40, 20, "A"),
    ];
    let deck = loose(&cards);
    assert_eq!(outline(&deck, 2), (Some("Two options".into()), ["A", "  Text of A", "B", "  Text of B"].map(String::from).to_vec()));
    assert_eq!(deck.script(2).unwrap().verdict, Verdict::Acceptable);
    // Dates on the left of what happened, far apart from one row to the next.
    let rows = [
        (60, 30, 800, 60, 36, "Dates"),
        (220, 300, 600, 40, 18, "Close"),
        (60, 300, 150, 40, 18, "June"),
        (220, 150, 600, 40, 18, "Start"),
        (60, 150, 150, 40, 18, "May"),
    ];
    assert_eq!(outline(&loose(&rows), 2).1, ["May", "Start", "June", "Close"]);
}

#[test]
fn a_line_of_the_script_goes_back_to_its_paragraph() {
    let (deck, _, [changed, new, gone]) = edit("01-text", |d| {
        let line = d.script_line(1, 2)?;
        d.type_line(1, &line, "Another detail")?;
        d.add_line(1, &line, "One more")
    });
    assert_eq!((changed, new.len(), gone.len()), (set(&["ppt/slides/slide2.xml"]), 0, 0));
    assert_eq!(outline(&deck, 1).1[..4], ["First point", "  Another detail", "  One more", "    A deeper detail"]);
    // The text of a diagram is shown, not typed.
    let mut deck = Deck::open(bytes("05-smartart")).unwrap();
    let line = deck.script_line(0, 1).unwrap();
    assert!(deck.type_line(0, &line, "No").is_err());
}

/// Some generators declare DrawingML on every element and not on the root.
#[test]
fn a_deck_without_root_namespaces_can_be_typed_in() {
    let before = changed("08-structure", |p| {
        let slide = text(p, "ppt/slides/slide2.xml").to_string();
        let at = slide.find(" xmlns:a=\"").unwrap();
        let end = at + 10 + slide[at + 10..].find('"').unwrap() + 1;
        let decl = slide[at..end].to_string();
        let slide = slide.replacen(&decl, "", 1);
        let mut pieces = slide.split("<a:");
        let mut out = pieces.next().unwrap().to_string();
        for piece in pieces {
            let name = piece.find([' ', '>', '/']).unwrap();
            out.push_str(&format!("<a:{}{}{}", &piece[..name], if piece.contains("xmlns:a=") { "" } else { &decl }, &piece[name..]));
        }
        p.insert("ppt/slides/slide2.xml".into(), out.into_bytes());
    });
    let mut deck = Deck::open(before).unwrap();
    let line = deck.script_line(1, 1).unwrap();
    deck.type_line(1, &line, "Two\nrows").unwrap();
    deck.add_line(1, &line, "One more").unwrap();
    deck.move_shape(1, find(&deck, 1, |s| s.place_from > 0).id, 100, 100).unwrap();
    assert_eq!(outline(&Deck::open(deck.save().unwrap()).unwrap(), 1).1, ["Two rows", "One more"]);
}
