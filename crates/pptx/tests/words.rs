//! Links, sections, and texts by their place, through the calls the app makes.

use pptx::{Changed, Edit, List, Rewrite, Role, Run, ScriptLine, Section, Session, SlideView, Written};

fn run(text: &str) -> Run {
    Run { text: text.into(), bold: false, italic: false, link: None, look: None }
}
fn linked(text: &str, to: &str) -> Run {
    Run { link: Some(to.into()), ..run(text) }
}
fn line(id: u32, runs: Vec<Run>) -> ScriptLine {
    ScriptLine { id, runs, list: List::None, level: 0, picture: None }
}
fn slide(id: u32, title: &str, lines: Vec<ScriptLine>) -> Written {
    Written { id, title: vec![run(title)], lines, notes: String::new() }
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
fn fixture(name: &str) -> Session {
    Session::open(std::fs::read(format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}
fn part(s: &Session, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut text).unwrap();
    text
}
/// `PPTX_CASES` is a folder where decks are left for PowerPoint to judge.
fn leave(s: &Session, name: &str) {
    if let Ok(folder) = std::env::var("PPTX_CASES") {
        std::fs::write(format!("{folder}/{name}.pptx"), s.bytes().unwrap()).unwrap();
    }
}

#[test]
fn links_are_written_moved_and_taken_away() {
    let mut s = Session::new("es-ES").unwrap();
    let web = "https://example.org/a?b=1&c=\"2\"";
    let runs = vec![run("Ver "), linked("la web", web), run(" o "), linked("el final", "#257"), run(".")];
    write(&mut s, &[256, 257], vec![slide(256, "Uno", vec![line(300, runs.clone()), line(301, vec![run("Otra")])]), slide(257, "Dos", vec![])]);
    assert_eq!(all(&mut reopened(&s))[0].reading.lines[0].runs, runs);
    leave(&s, "links");
    // Typed inside a link, it is of the link. A link in a title, twice the same address.
    let runs = vec![run("Ver "), linked("la gran web", web), run(" o "), linked("el final", "#257"), run(".")];
    let mut one = slide(256, "Uno", vec![line(300, runs.clone()), line(301, vec![linked("Otra", web)])]);
    one.title = vec![run("Uno "), linked("aquí", web)];
    write(&mut s, &[256, 257], vec![one]);
    let read = all(&mut s).remove(0).reading;
    assert_eq!((read.title.len(), &read.lines[0].runs, read.lines[1].runs[0].link.as_deref()), (2, &runs, Some(web)));
    assert_eq!(part(&s, "ppt/slides/_rels/slide1.xml.rels").matches("hyperlink").count(), 1);
    // To another slide with its line, which gets relations of its own.
    write(&mut s, &[256, 257], vec![slide(256, "Uno", vec![]), slide(257, "Dos", vec![line(300, runs.clone())])]);
    assert_eq!(all(&mut reopened(&s))[1].reading.lines[0].runs, runs);
    leave(&s, "links-moved");
    // The slide it goes to is deleted, and with it only the link.
    write(&mut s, &[256, 257, 258], vec![slide(258, "Tres", vec![line(302, vec![linked("atrás", "#256"), run("!")])])]);
    write(&mut s, &[257, 258], vec![]);
    let slides = all(&mut s);
    assert_eq!(slides[1].reading.lines[0].runs, [run("atrás!")]);
    // Taken away, and nothing that runs by itself comes in.
    write(&mut s, &[257, 258], vec![slide(257, "Dos", vec![line(300, vec![run("Ver "), linked("mal", "javascript:alert(1)")])])]);
    assert_eq!(all(&mut s)[0].reading.lines[0].runs, [run("Ver mal")]);
    leave(&s, "links-gone");
}

fn section(name: &str, slides: &[u32]) -> Section {
    Section { id: String::new(), name: name.into(), slides: slides.to_vec() }
}
fn sections(s: &mut Session) -> Vec<(String, Vec<u32>)> {
    s.everything().unwrap().sections.into_iter().map(|s| (s.name, s.slides)).collect()
}

#[test]
fn sections_come_go_and_follow_their_slides() {
    let mut s = Session::new("es-ES").unwrap();
    let names = ["Uno", "Dos", "Tres", "Cuatro"];
    write(&mut s, &[256, 257, 258, 259], names.iter().zip(256..).map(|(n, i)| slide(i, n, vec![])).collect());
    let before = part(&s, "ppt/presentation.xml");
    let put = |s: &mut Session, all: Vec<Section>| s.apply(Edit::Sections { sections: all }, false, None, None);
    put(&mut s, vec![section("Inicio", &[256]), section("Datos & más", &[257, 258, 259])]).unwrap();
    let want = |a: &[u32], b: &[u32]| vec![("Inicio".to_string(), a.to_vec()), ("Datos & más".to_string(), b.to_vec())];
    assert_eq!(sections(&mut reopened(&s)), want(&[256], &[257, 258, 259]));
    leave(&s, "sections");
    // A new slide is of the one before it, and a deleted one goes.
    write(&mut s, &[256, 300, 257, 259], vec![slide(300, "Nueva", vec![])]);
    assert_eq!(sections(&mut s), want(&[256, 300], &[257, 259]));
    // A whole one moved, with its id.
    let mut all = s.everything().unwrap().sections;
    let ids: Vec<String> = all.iter().map(|s| s.id.clone()).collect();
    assert!(ids[0] != ids[1] && ids[0].len() == 38);
    all.reverse();
    let done = put(&mut s, all).unwrap();
    assert_eq!(done.order, [257, 259, 256, 300]);
    assert_eq!(done.sections.iter().map(|s| s.id.clone()).collect::<Vec<_>>(), [ids[1].clone(), ids[0].clone()]);
    leave(&s, "sections-moved");
    assert!(put(&mut s, vec![section("Falta", &[256])]).is_err());
    s.undo().unwrap();
    assert_eq!(sections(&mut s), want(&[256, 300], &[257, 259]));
    put(&mut s, vec![]).unwrap();
    assert!(sections(&mut s).is_empty() && !part(&s, "ppt/presentation.xml").contains("section"));
    s.undo().unwrap();
    s.undo().unwrap();
    s.undo().unwrap();
    assert_eq!(part(&s, "ppt/presentation.xml"), before);
}

#[test]
fn texts_have_a_place_and_are_written_there() {
    let mut s = Session::new("es-ES").unwrap();
    let mut one = slide(256, "La casa azul", vec![line(300, vec![run("casa "), linked("casa", "https://example.org")]), line(301, vec![run("Mes\tcasa")]), line(302, vec![run("Mayo\t12")])]);
    one.notes = "nada\nmi casa".into();
    write(&mut s, &[256], vec![one]);
    let found = s.texts(256).unwrap();
    let lines: Vec<_> = found.iter().map(|t| (t.role, t.line, t.at, t.text.as_str())).collect();
    use Role::{Line, Notes, Title};
    assert_eq!(lines, [
        (Title, None, 0, "La casa azul"), (Line, Some(300), 0, "casa casa"), (Line, Some(301), 0, "Mes"), (Line, Some(301), 4, "casa"),
        (Line, Some(302), 0, "Mayo"), (Line, Some(302), 5, "12"), (Notes, None, 0, "nada"), (Notes, None, 5, "mi casa"),
    ]);
    let mut changes = Vec::new();
    for t in &found {
        for (from, w) in t.text.match_indices("casa") {
            changes.push(Rewrite { slide: 256, id: t.id, nth: t.nth, notes: t.role == Notes, para: t.para, from, to: from + w.len(), with: "🏠 hogar".into() });
        }
    }
    let done = s.apply(Edit::Rewrite { changes }, false, None, None).unwrap();
    let read = &done.slides[0].reading;
    assert_eq!(read.title[0].text, "La 🏠 hogar azul");
    assert_eq!(read.lines.iter().map(|l| (l.id, l.text())).collect::<Vec<_>>(), [(300, "🏠 hogar 🏠 hogar".into()), (301, "Mes\t🏠 hogar".into()), (302, "Mayo\t12".into())]);
    assert_eq!(read.lines[0].runs[1], linked("🏠 hogar", "https://example.org"));
    assert_eq!(read.notes, "nada\nmi 🏠 hogar");
    leave(&s, "rewritten");
    // A place that is not there any more changes nothing.
    let bad = Rewrite { slide: 256, id: found[0].id, nth: 0, notes: false, para: 0, from: 90, to: 92, with: "x".into() };
    let before = s.bytes().unwrap();
    assert!(s.apply(Edit::Rewrite { changes: vec![bad] }, false, None, None).is_err());
    assert_eq!(s.bytes().unwrap(), before);
}

#[test]
fn texts_of_decks_of_others_keep_all_but_the_letters() {
    for name in ["01-text.pptx", "03-drawing.pptx", "04-tables.pptx", "08-structure.pptx"] {
        let mut s = fixture(name);
        let slides: Vec<u32> = all(&mut s).iter().map(|v| v.id).collect();
        let mut changes = Vec::new();
        let mut want = Vec::new();
        for &slide in &slides {
            for t in s.texts(slide).unwrap() {
                // The first letter of each text twice.
                let first = t.text.chars().next().unwrap();
                want.push(format!("{first}{}", t.text));
                changes.push(Rewrite { slide, id: t.id, nth: t.nth, notes: t.role == Role::Notes, para: t.para, from: 0, to: first.len_utf16(), with: format!("{first}{first}") });
            }
        }
        assert!(!changes.is_empty(), "{name}");
        s.apply(Edit::Rewrite { changes }, false, None, None).unwrap();
        let now: Vec<String> = slides.iter().flat_map(|&i| s.texts(i).unwrap()).map(|t| t.text).collect();
        assert_eq!(now, want, "{name}");
        leave(&s, &format!("rewritten-{name}").replace(".pptx", ""));
    }
}
