//! Pictures, compositions, layouts and looks, through the calls the app makes.

use std::sync::Arc;

use pptx::{Changed, Composition, Edit, List, Media, Run, ScriptLine, Session, ShapeKey, SlideView, Theme, Written, LOOKS};

fn run(text: &str) -> Vec<Run> {
    if text.is_empty() { Vec::new() } else { vec![Run { text: text.into(), bold: false, italic: false, link: None, look: None }] }
}
fn line(id: u32, text: &str) -> ScriptLine {
    ScriptLine { id, runs: run(text), list: List::None, level: 0, picture: None }
}
fn shown(id: u32, of: u32) -> ScriptLine {
    ScriptLine { id, runs: vec![], list: List::None, level: 0, picture: Some(of) }
}
fn slide(id: u32, title: &str, lines: Vec<ScriptLine>) -> Written {
    Written { id, title: run(title), lines, notes: String::new() }
}
fn write(s: &mut Session, order: &[u32], slides: Vec<Written>) -> Changed {
    s.apply(Edit::Script { order: Some(order.to_vec()), slides }, false, None, None).unwrap()
}
fn all(s: &mut Session) -> Vec<SlideView> {
    s.everything().unwrap().slides
}
fn reopened(s: &Session) -> Session {
    Session::open(s.bytes().unwrap()).unwrap()
}
/// The lines of a slide, with its pictures as `[name]`.
fn seen(v: &SlideView) -> Vec<String> {
    let r = &v.reading;
    r.lines
        .iter()
        .map(|l| match l.picture {
            Some(_) => format!("[{}]", r.pictures.iter().find(|p| p.line == Some(l.id)).unwrap().name),
            None => l.text(),
        })
        .collect()
}

fn png(w: u32, h: u32, salt: u8) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    b.extend(w.to_be_bytes());
    b.extend(h.to_be_bytes());
    b.extend([8, 2, 0, 0, 0, salt]);
    b
}
fn jpeg(w: u16, h: u16, salt: u8) -> Vec<u8> {
    let mut b = vec![0xFF, 0xD8, 0xFF, 0xC0, 0, 11, 8];
    b.extend(h.to_be_bytes());
    b.extend(w.to_be_bytes());
    b.extend([3, salt]);
    b
}
fn insert(s: &mut Session, slide: u32, id: u32, after: Option<u32>, bytes: Vec<u8>, name: &str) -> Changed {
    let media = s.stash(Media::new(bytes, None).unwrap());
    s.apply(Edit::Picture { slide, line: id, after, media, name: name.into(), alt: String::new() }, false, None, None).unwrap()
}
fn media_parts(s: &Session) -> Vec<String> {
    let bytes = s.bytes().unwrap();
    let zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut out: Vec<String> = zip.file_names().filter(|n| n.starts_with("ppt/media/")).map(String::from).collect();
    out.sort();
    out
}

fn deck() -> Session {
    let mut s = Session::new("es-ES").unwrap();
    write(&mut s, &[256, 300, 301], vec![
        slide(256, "Portada", vec![]),
        slide(300, "La plaza", vec![line(1, "Al sol"), line(2, "Sin sombra")]),
        slide(301, "Después", vec![line(3, "Con toldos")]),
    ]);
    s
}

#[test]
fn a_picture_is_a_line_and_chooses_its_composition() {
    let mut s = deck();
    let before = s.bytes().unwrap();
    let c = insert(&mut s, 300, 900, Some(1), jpeg(3000, 2000, 1), "plaza");
    assert_eq!(c.slides.len(), 1, "only its slide changes");
    let v = &c.slides[0];
    assert_eq!((v.reading.composition, v.reading.by_hand, v.auto), (Some(Composition::Picture), false, true));
    assert_eq!(seen(v), ["Al sol", "[plaza]", "Sin sombra"]);
    let p = &v.reading.pictures[0];
    // A photograph fills the right half.
    assert!((p.ratio - 640.0 / 720.0).abs() < 0.01 && p.crop[0] > 0.2 && p.crop[1] == 0.0, "{p:?}");
    let mut again = reopened(&s);
    assert_eq!(seen(&all(&mut again)[1]), ["Al sol", "[plaza]", "Sin sombra"]);
    assert!(all(&mut again)[1].auto);
    assert_eq!(again.bytes().unwrap(), s.bytes().unwrap());
    s.undo().unwrap().unwrap();
    assert_eq!(s.bytes().unwrap(), before);
    assert!(media_parts(&s).is_empty());
    s.redo().unwrap().unwrap();
    assert_eq!(media_parts(&s), ["ppt/media/image1.jpeg"]);
}

#[test]
fn a_picture_follows_its_line_and_leaves_no_bytes_behind() {
    let mut s = deck();
    insert(&mut s, 300, 900, None, jpeg(3000, 2000, 1), "plaza");
    // Slides change places.
    write(&mut s, &[256, 301, 300], vec![]);
    assert_eq!(seen(&all(&mut s)[2]), ["Al sol", "Sin sombra", "[plaza]"]);
    // Its line goes to another slide, in one edit.
    let c = write(&mut s, &[256, 301, 300], vec![
        slide(300, "La plaza", vec![line(1, "Al sol"), line(2, "Sin sombra")]),
        slide(301, "Después", vec![shown(900, 900), line(3, "Con toldos")]),
    ]);
    let of = |c: &Changed, id: u32| c.slides.iter().find(|v| v.id == id).unwrap().clone();
    assert_eq!(seen(&of(&c, 301)), ["[plaza]", "Con toldos"]);
    assert_eq!((of(&c, 301).reading.composition, of(&c, 300).reading.composition), (Some(Composition::Picture), Some(Composition::Columns)));
    assert_eq!(media_parts(&s).len(), 1);
    // A copy shares the bytes.
    let c = write(&mut s, &[256, 301, 300], vec![slide(300, "La plaza", vec![line(1, "Al sol"), shown(901, 900)])]);
    assert_eq!(seen(&of(&c, 300)), ["Al sol", "[plaza]"]);
    assert_eq!(media_parts(&s).len(), 1);
    // Without its lines the bytes go too.
    write(&mut s, &[256, 301, 300], vec![slide(300, "La plaza", vec![line(1, "Al sol")]), slide(301, "Después", vec![line(3, "Con toldos")])]);
    assert!(media_parts(&s).is_empty(), "{:?}", media_parts(&s));
    // Pasting it back later brings it.
    let c = write(&mut s, &[256, 301, 300], vec![slide(300, "La plaza", vec![line(1, "Al sol"), shown(900, 900)])]);
    assert_eq!(seen(&of(&c, 300)), ["Al sol", "[plaza]"]);
    // A slide that goes takes it.
    write(&mut s, &[256, 301], vec![]);
    assert!(media_parts(&s).is_empty());
    reopened(&s);
}

#[test]
fn several_pictures_share_the_half() {
    let mut s = deck();
    for (i, n) in ["a", "b", "c", "d", "e"].iter().enumerate() {
        let c = insert(&mut s, 300, 900 + i as u32, None, png(800, 600, i as u8), n);
        assert_eq!(c.slides[0].reading.composition, Some(Composition::Picture));
        assert!(!c.slides[0].reading.by_hand);
    }
    let v = all(&mut s).remove(1);
    assert_eq!(seen(&v), ["Al sol", "Sin sombra", "[a]", "[b]", "[c]", "[d]", "[e]"]);
    // A drawing is shown whole, with air.
    assert!(v.reading.pictures[0].crop.iter().all(|c| *c < 0.0));
    // The second one goes, and the others take their places in order.
    let lines = vec![line(1, "Al sol"), shown(900, 900), shown(902, 902)];
    let c = write(&mut s, &[256, 300, 301], vec![slide(300, "La plaza", lines)]);
    assert_eq!(seen(&c.slides[0]), ["Al sol", "[a]", "[c]"]);
    assert_eq!(media_parts(&s).len(), 2);
    // Alone and without lines it takes the slide.
    let c = write(&mut s, &[256, 300, 301], vec![slide(300, "La plaza", vec![shown(902, 902)])]);
    assert_eq!(c.slides[0].reading.composition, Some(Composition::Photo));
    assert!(reopened(&s).everything().unwrap().slides[1].auto);
}

/// The frames of the pictures of a slide, in pixels.
fn frames(s: &Session) -> Vec<[i64; 4]> {
    let bytes = s.bytes().unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("ppt/slides/slide2.xml").unwrap(), &mut xml).unwrap();
    let value = |part: &str, name: &str| part.split(&format!(" {name}=\"")).nth(1).unwrap().split('"').next().unwrap().parse::<i64>().unwrap() / 9525;
    xml.split("<p:pic>").skip(1).filter(|p| p.contains("<a:off")).map(|p| p.split("<a:off").nth(1).unwrap()).map(|p| [value(p, "x"), value(p, "y"), value(p, "cx"), value(p, "cy")]).collect()
}
#[test]
fn pictures_without_a_place_do_not_cover_each_other() {
    let mut s = deck();
    s.apply(Edit::Compose { slide: 300, composition: Some(Composition::Text) }, false, None, None).unwrap();
    for (i, (w, h)) in [(800, 600), (300, 900), (1200, 500), (640, 640)].into_iter().enumerate() {
        insert(&mut s, 300, 900 + i as u32, None, png(w, h, i as u8), "x");
        let all = frames(&s);
        assert_eq!(all.len(), i + 1);
        for (n, a) in all.iter().enumerate() {
            for b in &all[n + 1..] {
                assert!(a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1], "{a:?} {b:?}");
            }
        }
    }
    // The ones that stay grow again.
    let small = frames(&s)[0];
    let c = write(&mut s, &[256, 300, 301], vec![slide(300, "La plaza", vec![line(1, "Al sol"), shown(900, 900)])]);
    assert_eq!(c.slides[0].reading.composition, Some(Composition::Text));
    assert!(frames(&s)[0][2] > small[2]);
}

#[test]
fn a_picture_is_replaced_cut_and_described() {
    let mut s = deck();
    let c = insert(&mut s, 300, 900, None, jpeg(3000, 2000, 1), "plaza");
    let p = c.slides[0].reading.pictures[0].clone();
    let (slide, id, nth) = (300, p.id, p.nth);
    let c = s.apply(Edit::Alt { slide, id, nth, text: "La plaza \"vacía\" & al sol".into() }, false, None, None).unwrap();
    assert_eq!(c.slides[0].reading.pictures[0].alt, "La plaza \"vacía\" & al sol");
    let c = s.apply(Edit::Crop { slide, id, nth, crop: [0.0, 0.0, 0.41, 0.0] }, false, None, None).unwrap();
    assert_eq!(c.slides[0].reading.pictures[0].crop, [0.0, 0.0, 0.41, 0.0]);
    assert!(s.apply(Edit::Crop { slide, id, nth, crop: [0.6, 0.0, 0.5, 0.0] }, false, None, None).is_err());
    // The cut stays while one writes, and follows the picture to another shape.
    let c = write(&mut s, &[256, 300, 301], vec![Written { lines: vec![line(1, "Al sol, a las tres"), shown(900, 900)], ..self::slide(300, "La plaza", vec![]) }]);
    assert_eq!(c.slides[0].reading.pictures[0].crop, [0.0, 0.0, 0.41, 0.0]);
    let c = write(&mut s, &[256, 300, 301], vec![self::slide(300, "La plaza", vec![shown(900, 900)])]);
    let crop = c.slides[0].reading.pictures[0].crop;
    assert!(crop[1] > 0.0 || crop[3] > 0.0, "{crop:?}");
    let media = s.stash(Media::new(png(100, 100, 7), None).unwrap());
    let c = s.apply(Edit::Replace { slide, id, nth, media, name: "plano".into(), alt: String::new() }, false, None, None).unwrap();
    assert_eq!(c.slides[0].reading.pictures[0].part.as_deref(), Some("ppt/media/image1.png"));
    assert_eq!(media_parts(&s), ["ppt/media/image1.png"]);
}

#[test]
fn a_drawing_comes_with_its_picture() {
    let mut s = deck();
    let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"/>".to_vec();
    let media = s.stash(Media::new(png(500, 500, 1), Some(svg)).unwrap());
    s.apply(Edit::Picture { slide: 300, line: 900, after: None, media, name: "plano".into(), alt: String::new() }, false, None, None).unwrap();
    assert_eq!(media_parts(&s), ["ppt/media/image1.png", "ppt/media/image1.svg"]);
    write(&mut s, &[256, 301], vec![]);
    assert!(media_parts(&s).is_empty());
}

#[test]
fn quotes_and_tables_are_told_by_the_text() {
    let mut s = deck();
    let c = write(&mut s, &[256, 300, 301], vec![
        slide(300, "“Aquí no se queda nadie”", vec![line(1, "Una vecina")]),
        slide(301, "Los puestos", vec![line(10, "Antes de nada"), line(11, "Zona\tHoy\tMañana"), line(12, "Pescado\t12\t9"), line(13, "Total\t12\t9"), line(14, "Recuento propio")]),
    ]);
    let (q, t) = (&c.slides[0], &c.slides[1]);
    assert_eq!((q.reading.composition, t.reading.composition), (Some(Composition::Quote), Some(Composition::Table)));
    let want = ["Antes de nada", "Zona\tHoy\tMañana", "Pescado\t12\t9", "Total\t12\t9", "Recuento propio"];
    assert_eq!(seen(t), want);
    assert!(t.auto && !t.reading.by_hand && t.reading.things.is_empty());
    let html = s.render(301, "").unwrap();
    assert!(html.contains("data-room=\"400\"") && html.contains("text-align:right"), "{html}");
    let mut again = reopened(&s);
    let v = all(&mut again).remove(2);
    assert_eq!(seen(&v), want);
    assert!(v.auto);
    let ids: Vec<u32> = v.reading.lines.iter().map(|l| l.id).collect();
    // The same text written again changes nothing.
    let same: Vec<ScriptLine> = v.reading.lines.clone();
    let c = write(&mut again, &[256, 300, 301], vec![slide(301, "Los puestos", same)]);
    assert!(c.slides.is_empty() && !again.dirty());
    // A cell less, a row more, and back to a list of lines without losing anything.
    let c = write(&mut again, &[256, 300, 301], vec![slide(301, "Los puestos", vec![line(ids[1], "Zona\tHoy"), line(ids[2], "Pescado\t12"), line(77, "Carne\t8")])]);
    assert_eq!(seen(&c.slides[0]), ["Zona\tHoy", "Pescado\t12", "Carne\t8"]);
    let c = again.apply(Edit::Compose { slide: 301, composition: Some(Composition::Text) }, false, None, None).unwrap();
    assert_eq!(seen(&c.slides[0]), ["Zona\tHoy", "Pescado\t12", "Carne\t8"]);
    assert!(!again.render(301, "").unwrap().contains("<table"));
    let c = again.apply(Edit::Compose { slide: 301, composition: None }, false, None, None).unwrap();
    assert_eq!((c.slides[0].reading.composition, seen(&c.slides[0]).len()), (Some(Composition::Table), 3));
}

#[test]
fn every_composition_keeps_pictures_and_rows() {
    let mut s = deck();
    write(&mut s, &[256, 300, 301], vec![slide(300, "La plaza", vec![line(1, "a\tb"), line(2, "c\td"), line(4, "e")])]);
    insert(&mut s, 300, 900, Some(1), jpeg(900, 600, 1), "x");
    let want = ["a\tb", "[x]", "c\td", "e"];
    for c in Composition::ALL.into_iter().chain(Composition::ALL.into_iter().rev()) {
        let done = s.apply(Edit::Compose { slide: 300, composition: Some(c) }, false, None, None).unwrap();
        // Choosing the one it has changes nothing.
        let Some(v) = done.slides.first() else { continue };
        assert_eq!((v.reading.composition, v.reading.by_hand), (Some(c), false), "{c:?}");
        assert_eq!(seen(v), want, "{c:?}");
        assert_eq!(media_parts(&s).len(), 1);
    }
}

#[test]
fn a_look_changes_every_slide_and_nothing_else() {
    let mut s = deck();
    let before = s.bytes().unwrap();
    assert_eq!(s.theme().unwrap().fonts[0], LOOKS[0].fonts[0]);
    let previews = s.looks(300, "").unwrap();
    assert_eq!((previews.len(), s.bytes().unwrap() == before), (4, true));
    let theme = previews[2].1.clone();
    let c = s.apply(Edit::Theme { theme: theme.clone() }, false, None, None).unwrap();
    assert_eq!((c.slides.len(), c.unfit.len()), (3, 3));
    assert_eq!(s.theme().unwrap(), theme);
    assert!(s.render(256, "").unwrap().contains("Georgia"));
    // Colors alone leave the measures.
    s.apply(Edit::Theme { theme: Theme { colors: LOOKS[1].colors.map(String::from).to_vec(), fonts: theme.fonts.clone() } }, false, None, None).unwrap();
    s.undo().unwrap();
    s.undo().unwrap();
    assert_eq!(s.bytes().unwrap(), before);
    for bad in [Theme { colors: vec![], ..theme.clone() }, Theme { fonts: ["".into(), "x".into()], ..theme }] {
        assert!(s.apply(Edit::Theme { theme: bad }, false, None, None).is_err());
    }
}

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");

#[test]
fn imported_decks_use_their_own_layouts() {
    for file in std::fs::read_dir(FIXTURES).unwrap().map(|f| f.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "pptx")) {
        let mut s = Session::open(std::fs::read(&file).unwrap()).unwrap();
        let first = s.everything().unwrap();
        let clean = s.bytes().unwrap();
        let slide = first.order[0];
        let (list, now) = s.layouts(slide, false, "").unwrap();
        assert!(!list.is_empty() && now.is_some(), "{file:?}");
        assert_eq!(s.bytes().unwrap(), clean);
        for (i, (l, _)) in list.iter().enumerate().take(4) {
            let c = s.apply(Edit::Insert { slide: 90_000 + i as u32, layout: l.part.clone(), after: slide }, false, None, None).unwrap();
            assert_eq!(c.order[1], 90_000 + i as u32);
        }
        // Text, pictures and frames survive any change of layout.
        let words = |s: &Session, i: usize| {
            let mut all: Vec<(String, String)> =
                s.deck().shapes(i).unwrap().into_iter().filter(|x| x.kind != "sp" || x.text.as_deref().is_some_and(|t| !t.trim().is_empty())).map(|x| (x.kind, x.text.unwrap_or_default())).collect();
            all.sort();
            all
        };
        for (at, id) in first.order.iter().enumerate().take(6) {
            let at = if at == 0 { 0 } else { at + list.len().min(4) };
            let had = words(&s, at);
            for (l, _) in list.iter().take(8) {
                s.apply(Edit::Layout { slide: *id, layout: l.part.clone() }, false, None, None).unwrap();
                assert_eq!(words(&s, at), had, "{file:?} {} {}", id, l.name);
            }
        }
        reopened(&s);
        while s.undo().unwrap().is_some() {}
        assert_eq!(s.bytes().unwrap(), clean, "{file:?}");
    }
}

#[test]
fn a_picture_goes_into_an_imported_slide() {
    let mut s = Session::open(std::fs::read(format!("{FIXTURES}/01-text.pptx")).unwrap()).unwrap();
    let id = s.everything().unwrap().order[0];
    let shapes = s.deck().shapes(0).unwrap().len();
    let c = insert(&mut s, id, 1, None, png(400, 300, 1), "plano");
    assert_eq!(c.slides[0].reading.pictures.last().unwrap().name, "plano");
    assert!(s.deck().shapes(0).unwrap().len() >= shapes);
    assert!(reopened(&s).everything().unwrap().slides[0].reading.pictures.iter().any(|p| p.name == "plano"));
}

#[test]
fn a_placed_picture_is_copied_and_grouped() {
    let mut s = deck();
    write(&mut s, &[256], vec![slide(256, "Plaza", vec![line(1, "Uno")])]);
    insert(&mut s, 256, 2, Some(1), jpeg(1600, 900, 1), "foto");
    let place = |s: &Session| s.shapes(256).unwrap().into_iter().filter(|v| v.kind == "pic").collect::<Vec<_>>();
    let [first] = &place(&s)[..] else { panic!("one picture") };
    assert!(first.copies && first.groups && first.placeholder.is_some());
    let key = pptx::ShapeKey { id: first.id, nth: first.nth };
    let (x, y, w, h) = (first.x, first.y, first.w, first.h);
    let done = s.apply(Edit::Copy { slide: 256, shapes: vec![key], dx: 9525, dy: 9525 }, false, None, None).unwrap();
    let all = place(&s);
    assert_eq!(all.len(), 2);
    let copy = all.iter().find(|v| v.id == done.made[0].id).unwrap();
    assert_eq!((copy.x - x, copy.y - y, copy.w - w, copy.h - h), (9525.0, 9525.0, 0.0, 0.0));
    assert!(copy.placeholder.is_none() && all.iter().any(|v| v.id == key.id && v.placeholder.is_some()));
    // The script has both, and they share their bytes.
    assert_eq!(seen(&done.slides[0]).iter().filter(|l| l.starts_with('[')).count(), 2);
    assert_eq!(media_parts(&s).len(), 1);
    assert!(!done.slides[0].auto);

    let made = s.apply(Edit::Group { slide: 256, shapes: all.iter().map(|v| pptx::ShapeKey { id: v.id, nth: v.nth }).collect() }, false, None, None).unwrap();
    let grouped = place(&s);
    assert!(grouped.iter().all(|v| v.depth == 1 && v.placeholder.is_none()));
    let old = grouped.iter().find(|v| v.id == key.id).unwrap();
    assert!((old.x - x).abs() < 2.0 && (old.w - w).abs() < 2.0 && (old.h - h).abs() < 2.0);
    assert!(seen(&made.slides[0]).iter().all(|l| !l.starts_with('[')));
    if let Some(folder) = std::env::var_os("PPTX_CASES") {
        std::fs::write(std::path::Path::new(&folder).join("placed-picture.pptx"), s.bytes().unwrap()).unwrap();
    }
    s.undo().unwrap();
    s.undo().unwrap();
    assert_eq!(place(&s).len(), 1);
    assert!(reopened(&s).shapes(256).is_ok());
}

#[test]
fn a_copied_picture_is_a_line_of_the_other_script() {
    let (mut a, mut b) = (Session::new("es-ES").unwrap(), Session::new("es-ES").unwrap());
    write(&mut a, &[256], vec![slide(256, "Uno", vec![line(300, "Texto")])]);
    insert(&mut a, 256, 900, Some(300), png(800, 500, 1), "Plaza");
    write(&mut b, &[256], vec![slide(256, "Otro", vec![line(300, "Suyo")])]);
    // From the slide.
    let pic = &all(&mut a)[0].reading.pictures[0];
    let shape = ShapeKey { id: pic.id, nth: pic.nth };
    let clip = Arc::new(a.take(256, &[shape]).unwrap());
    b.offer("k", clip, &[]);
    let done = b.apply(Edit::Paste { slide: 256, clip: "k".into() }, false, None, None).unwrap();
    assert_eq!(done.made.len(), 1);
    assert_eq!(seen(&all(&mut b)[0]), ["Suyo", "[Plaza]"]);
    // From the script, also when the line has gone from it.
    write(&mut a, &[256], vec![slide(256, "Uno", vec![line(300, "Texto")])]);
    let clip = Arc::new(a.take_lines(&[900, 901]).unwrap());
    let mut c = Session::new("es-ES").unwrap();
    assert_eq!(c.offer("l", clip, &[(900, 700), (901, 701)]), [700]);
    write(&mut c, &[256], vec![slide(256, "Tres", vec![shown(700, 700), line(300, "Pie")])]);
    assert_eq!(seen(&all(&mut c)[0]), ["[Plaza]", "Pie"]);
    assert_eq!(media_parts(&c).len(), 1);
    assert_eq!(seen(&all(&mut reopened(&c))[0]), ["[Plaza]", "Pie"]);
    // Nothing stays in the file of what is undone, and an old key puts nothing.
    b.undo().unwrap();
    assert_eq!((seen(&all(&mut b)[0]), media_parts(&b).len()), (vec!["Suyo".to_string()], 0));
    assert!(b.apply(Edit::Paste { slide: 256, clip: "old".into() }, false, None, None).is_err());
}
