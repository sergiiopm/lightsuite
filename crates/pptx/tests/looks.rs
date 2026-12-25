//! The look of the letters goes with them, through the calls the app makes.

use pptx::{Changed, Edit, List, Run, ScriptLine, Session, SlideView, Written};

const RED: &str = "<a:rPr lang=\"es-ES\" sz=\"3200\"><a:solidFill><a:srgbClr val=\"FF0000\"/></a:solidFill></a:rPr>";
const PICTURE: &str = "<a:rPr lang=\"es-ES\"><a:pattFill prst=\"dkUpDiag\"><a:fgClr><a:srgbClr val=\"FF0000\"/></a:fgClr></a:pattFill><a:extLst><a:ext uri=\"{1}\"><p:x/></a:ext></a:extLst></a:rPr>";

fn run(text: &str) -> Run {
    Run { text: text.into(), ..Run::default() }
}
fn line(id: u32, runs: Vec<Run>) -> ScriptLine {
    ScriptLine { id, runs, list: List::None, level: 0, picture: None }
}
fn write(s: &mut Session, order: &[u32], slides: Vec<Written>) -> Changed {
    s.apply(Edit::Script { order: Some(order.to_vec()), slides }, false, None, None).unwrap()
}
fn part(s: &Session, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut text).unwrap();
    text
}
/// The deck again after another program changed a part of it.
fn doctored(s: &Session, name: &str, change: impl Fn(String) -> String) -> Session {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut file, &mut data).unwrap();
        if file.name() == name {
            data = change(String::from_utf8(data).unwrap()).into_bytes();
        }
        out.start_file(file.name(), zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut out, &data).unwrap();
    }
    Session::open(out.finish().unwrap().into_inner()).unwrap()
}
/// `PPTX_CASES` is a folder where decks are left for PowerPoint to judge.
fn leave(s: &Session, name: &str) {
    if let Ok(folder) = std::env::var("PPTX_CASES") {
        std::fs::write(format!("{folder}/{name}.pptx"), s.bytes().unwrap()).unwrap();
    }
}

/// "A plain word and more" with a look on "word".
fn deck(look: &str) -> (Session, SlideView) {
    let mut s = Session::new("es-ES").unwrap();
    let slide = Written { id: 256, title: vec![run("Title")], lines: vec![line(1, vec![run("A plain word and more")]), line(2, vec![run("Last")])], notes: String::new() };
    write(&mut s, &[256], vec![slide]);
    let mut s = doctored(&s, "ppt/slides/slide1.xml", |xml| {
        let at = |text: &str| format!("<a:r><a:rPr lang=\"es-ES\"/><a:t>{text}</a:t></a:r>");
        assert!(xml.contains(&at("A plain word and more")), "{xml}");
        xml.replace(&at("A plain word and more"), &format!("{}<a:r>{look}<a:t>word</a:t></a:r>{}", at("A plain "), at(" and more")))
    });
    let view = s.everything().unwrap().slides.remove(0);
    (s, view)
}

#[test]
fn a_look_goes_where_its_letters_go() {
    let (mut s, view) = deck(RED);
    let before = part(&s, "ppt/slides/slide1.xml");
    let [first, last] = &view.reading.lines[..] else { panic!() };
    let [plain, red, more] = &first.runs[..] else { panic!("{:?}", first.runs) };
    assert!(red.look.is_some() && plain.look.is_none() && more.look.is_none());
    let looks = s.everything().unwrap().looks;
    assert_eq!((looks[red.look.as_ref().unwrap()].size, looks[red.look.as_ref().unwrap()].color.as_deref()), (Some(32.0), Some("FF0000")));
    let half = |text: &str| Run { text: text.into(), ..red.clone() };
    let title = view.reading.title.clone();
    // Split in the middle of it, with the second half in a line of its own.
    let split = Written { id: 256, title: title.clone(), lines: vec![line(first.id, vec![plain.clone(), half("wo")]), line(900, vec![half("rd"), more.clone()]), last.clone()], notes: String::new() };
    let c = write(&mut s, &[256], vec![split]);
    assert_eq!(c.slides[0].reading.lines[1].runs, [half("rd"), more.clone()]);
    assert_eq!(part(&s, "ppt/slides/slide1.xml").matches(RED).count(), 2);
    // To another slide, and to the title.
    let slides = vec![
        Written { id: 256, title: vec![run("Title "), half("up")], lines: vec![last.clone()], notes: String::new() },
        Written { id: 300, title: vec![run("Two")], lines: vec![line(901, vec![half("word"), more.clone()])], notes: String::new() },
    ];
    let c = write(&mut s, &[256, 300], slides);
    assert_eq!(c.slides[0].reading.title, [run("Title "), half("up")]);
    assert_eq!(c.slides[1].reading.lines[0].runs, [half("word"), more.clone()]);
    leave(&s, "looks");
    for _ in 0..2 {
        s.undo().unwrap();
    }
    assert_eq!(part(&s, "ppt/slides/slide1.xml"), before);
    // To another deck. A look nobody knows is none.
    let mut other = Session::new("en-US").unwrap();
    let c = write(&mut other, &[256], vec![Written { id: 256, title: vec![run("There")], lines: vec![line(1, vec![run("a "), half("word")]), line(2, vec![Run { look: Some("0".into()), ..run("b") }])], notes: String::new() }]);
    assert_eq!(c.slides[0].reading.lines[0].runs, [run("a "), half("word")]);
    assert_eq!(c.slides[0].reading.lines[1].runs, [run("b")]);
    assert!(part(&other, "ppt/slides/slide1.xml").contains(&RED.replace("es-ES", "en-US")));
}

#[test]
fn what_a_slide_declares_stays_in_it() {
    let (mut s, view) = deck(PICTURE);
    let [first, last] = &view.reading.lines[..] else { panic!() };
    let [plain, odd, more] = &first.runs[..] else { panic!("{:?}", first.runs) };
    let title = view.reading.title.clone();
    let split = Written { id: 256, title: title.clone(), lines: vec![line(first.id, vec![plain.clone()]), line(900, vec![odd.clone(), more.clone()]), last.clone()], notes: String::new() };
    write(&mut s, &[256], vec![split]);
    assert!(part(&s, "ppt/slides/slide1.xml").contains(PICTURE));
    let mut other = Session::new("en-US").unwrap();
    write(&mut other, &[256], vec![Written { id: 256, title, lines: vec![line(1, vec![odd.clone()])], notes: String::new() }]);
    let there = part(&other, "ppt/slides/slide1.xml");
    assert!(there.contains("pattFill") && !there.contains("<p:x/>"), "{there}");
}

#[test]
fn letters_typed_beside_others_only_touch_theirs() {
    let (mut s, view) = deck(RED);
    let before = part(&s, "ppt/slides/slide1.xml");
    let mut lines = view.reading.lines.clone();
    lines[0].runs[1].text = "words".into();
    write(&mut s, &[256], vec![Written { id: 256, title: view.reading.title.clone(), lines, notes: String::new() }]);
    assert_eq!(part(&s, "ppt/slides/slide1.xml"), before.replace(">word<", ">words<"));
}
