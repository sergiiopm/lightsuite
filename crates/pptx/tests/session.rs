//! The script and the slides in step, through the same calls the app makes.

use pptx::{Changed, Composition, Edit, Fitted, List, Passing, Run, ScriptLine, Session, Shift, SlideView, Written};

fn run(text: &str) -> Vec<Run> {
    if text.is_empty() {
        return Vec::new();
    }
    vec![Run { text: text.into(), bold: false, italic: false, link: None, look: None }]
}

/// `- ` opens a bullet and `1. ` a number.
fn line(id: u32, text: &str) -> ScriptLine {
    let (list, text) = if let Some(t) = text.strip_prefix("- ") {
        (List::Bullet, t)
    } else if let Some(t) = text.strip_prefix("1. ") {
        (List::Number, t)
    } else {
        (List::None, text)
    };
    ScriptLine { id, runs: run(text), list, level: 0, picture: None }
}

fn written(id: u32, title: &str, lines: &[(u32, &str)], notes: &str) -> Written {
    Written { id, title: run(title), lines: lines.iter().map(|(i, t)| line(*i, t)).collect(), notes: notes.into() }
}

fn write(s: &mut Session, order: &[u32], slides: Vec<Written>) -> Changed {
    s.apply(Edit::Script { order: Some(order.to_vec()), slides }, false, None, None).unwrap()
}

fn text(runs: &[Run]) -> String {
    runs.iter().map(|r| r.text.as_str()).collect()
}

/// The slide as lines of text: composition, title, lines, notes.
fn seen(v: &SlideView) -> (Option<Composition>, String, Vec<String>, String) {
    let r = &v.reading;
    let mark = |l: &ScriptLine| match l.list {
        List::None => "",
        List::Bullet => "- ",
        List::Number => "1. ",
    };
    (r.composition, text(&r.title), r.lines.iter().map(|l| format!("{}{}", mark(l), l.text())).collect(), r.notes.clone())
}

fn all(s: &mut Session) -> Vec<SlideView> {
    s.everything().unwrap().slides
}

fn reopened(s: &Session) -> Session {
    Session::open(s.bytes().unwrap()).unwrap()
}

/// A deck with every composition.
fn deck() -> Session {
    let mut s = Session::new("es-ES").unwrap();
    write(
        &mut s,
        &[256, 300, 301, 302],
        vec![
            written(256, "The market opens in the afternoon", &[(1, "A proposal")], "Good afternoon.\nTwo lines."),
            written(300, "Three changes", &[(2, "42 stalls open"), (3, "- all of them"), (4, "9 want more"), (5, "- after lunch")], ""),
            written(301, "Energy", &[(6, "38 % less than today, says the study of October")], "From the study"),
            written(302, "What we ask", &[(7, "A first long paragraph that says what is needed for the works"), (8, "- access"), (9, "1. water")], ""),
        ],
    );
    s
}

#[test]
fn a_new_deck_is_clean_and_has_a_script() {
    let mut s = Session::new("es-ES").unwrap();
    assert!(s.scripted() && !s.dirty());
    let all = s.everything().unwrap();
    assert_eq!((all.order.as_slice(), all.undo, all.slides[0].auto), (&[256][..], false, true));
    let mut again = reopened(&s);
    assert!(again.scripted());
    assert_eq!(again.everything().unwrap().slides.len(), 1);
}

#[test]
fn slides_compose_themselves() {
    let mut s = deck();
    let want = [Composition::Cover, Composition::Columns, Composition::Figure, Composition::Text];
    let views = all(&mut s);
    assert_eq!(views.iter().map(|v| v.reading.composition.unwrap()).collect::<Vec<_>>(), want);
    assert_eq!(seen(&views[1]).2, ["42 stalls open", "- all of them", "9 want more", "- after lunch"]);
    assert_eq!(views[0].reading.notes, "Good afternoon.\nTwo lines.");
    // The number is dressed on the slide, and one line in the script.
    let html = s.render(301, "").unwrap();
    assert!(html.contains("38 %") && html.contains("less than today"), "{html}");
    // One more line and the figure is a text.
    let c = write(&mut s, &[256, 300, 301, 302], vec![written(301, "Energy", &[(6, "38 % less than today, says the study of October"), (10, "- a"), (11, "- b")], "")]);
    assert_eq!(c.slides.len(), 1);
    assert_eq!(c.slides[0].reading.composition, Some(Composition::Text));
    assert!(c.slides[0].reading.things.is_empty() && !c.slides[0].reading.by_hand);
}

#[test]
fn reopening_reads_the_same() {
    let mut s = deck();
    let mut again = reopened(&s);
    let (a, b) = (all(&mut s), all(&mut again));
    assert_eq!(a.iter().map(seen).collect::<Vec<_>>(), b.iter().map(seen).collect::<Vec<_>>());
    assert_eq!(a.iter().map(|v| v.auto).collect::<Vec<_>>(), b.iter().map(|v| v.auto).collect::<Vec<_>>());
    assert!(!again.dirty());
    assert_eq!(again.bytes().unwrap(), s.bytes().unwrap());
    // And goes on composing.
    let ids: Vec<u32> = b[2].reading.lines.iter().map(|l| l.id).collect();
    let c = write(&mut again, &[256, 300, 301, 302], vec![written(301, "Energy", &[(ids[0], "38 % less"), (900, "12 weeks")], "From the study")]);
    assert_eq!(c.slides[0].reading.composition, Some(Composition::Columns));
}

#[test]
fn undo_covers_script_slides_and_notes() {
    let mut s = deck();
    let first = s.bytes().unwrap();
    let before: Vec<_> = all(&mut s).iter().map(seen).collect();
    write(&mut s, &[302, 256, 777], vec![written(777, "New", &[(7, "A first long paragraph, moved here from its slide, as one does")], "n"), written(302, "Less", &[], "")]);
    let v = all(&mut s);
    let compose = v[1].id;
    s.apply(Edit::Compose { slide: compose, composition: Some(Composition::Text) }, false, None, None).unwrap();
    let shape = 2;
    s.apply(Edit::Arrange { slide: 777, shapes: vec![Shift { id: shape, dx: 9525, dy: 0, ..Shift::default() }] }, false, Some("caret".into()), None).unwrap();
    let last = s.bytes().unwrap();
    let back = s.undo().unwrap().unwrap();
    assert_eq!((back.slides.len(), back.slides[0].id, back.caret.as_deref()), (1, 777, Some("caret")));
    s.undo().unwrap().unwrap();
    let back = s.undo().unwrap().unwrap();
    assert_eq!(back.order, [256, 300, 301, 302]);
    assert_eq!(all(&mut s).iter().map(seen).collect::<Vec<_>>(), before);
    assert_eq!(s.bytes().unwrap(), first);
    for _ in 0..3 {
        s.redo().unwrap().unwrap();
    }
    assert!(s.redo().unwrap().is_none());
    assert_eq!(s.bytes().unwrap(), last);
    s.mark_saved(s.revision());
    assert!(!s.dirty());
    s.undo().unwrap();
    assert!(s.dirty());
    s.redo().unwrap();
    assert!(!s.dirty());
}

#[test]
fn typing_is_one_entry() {
    let mut s = deck();
    let before = s.bytes().unwrap();
    for (i, t) in ["E", "En", "Ene"].into_iter().enumerate() {
        let edit = Edit::Script { order: None, slides: vec![written(301, t, &[(6, "38 % less than today")], "")] };
        s.apply(edit, i > 0, Some(format!("b{i}")), Some(format!("a{i}"))).unwrap();
    }
    assert_eq!(s.undo().unwrap().unwrap().caret.as_deref(), Some("b0"));
    assert_eq!(s.bytes().unwrap(), before);
    assert_eq!(s.redo().unwrap().unwrap().caret.as_deref(), Some("a2"));
}

#[test]
fn a_slide_arranged_by_hand_keeps_its_places() {
    let mut s = deck();
    let shapes = s.deck().shapes(1).unwrap();
    let second = shapes.iter().find(|x| x.text.as_deref().is_some_and(|t| t.starts_with('9'))).unwrap().clone();
    s.apply(Edit::Arrange { slide: 300, shapes: vec![Shift { id: second.id, dx: 95_250, dy: 190_500, ..Shift::default() }] }, false, None, None).unwrap();
    let mut s = reopened(&s);
    let v = all(&mut s).remove(1);
    assert!(v.reading.by_hand && !v.auto);
    assert_eq!(v.reading.composition, Some(Composition::Columns));
    let ids: Vec<u32> = v.reading.lines.iter().map(|l| l.id).collect();
    // A line in the middle goes to the box of the one above, and the rest stays.
    let lines = [(ids[0], "42 stalls open now"), (ids[1], "- all of them"), (50, "- a new one"), (ids[2], "9 want more"), (ids[3], "- after lunch"), (51, "one below")];
    let c = write(&mut s, &[256, 300, 301, 302], vec![written(300, "Three changes", &lines, "")]);
    assert!(c.slides[0].reading.by_hand);
    assert_eq!(seen(&c.slides[0]).2, ["42 stalls open now", "- all of them", "- a new one", "9 want more", "- after lunch", "one below"]);
    let boxes = s.deck().shapes(1).unwrap();
    let moved = boxes.iter().find(|x| x.id == second.id).unwrap();
    let (was, is) = (second.place.unwrap(), moved.place.unwrap());
    assert_eq!((is.x - was.x, is.y - was.y), (95_250.0, 190_500.0));
    assert_eq!(moved.text.as_deref(), Some("9\u{b}want more\nafter lunch\none below"));
    // Emptying a box leaves it where it was.
    let c = write(&mut s, &[256, 300, 301, 302], vec![written(300, "Three changes", &lines[..3], "")]);
    assert_eq!((c.slides[0].reading.lines.len(), s.deck().shapes(1).unwrap().len()), (3, boxes.len()));
    // A composition puts it back in order.
    let c = s.apply(Edit::Compose { slide: 300, composition: None }, false, None, None).unwrap();
    assert!(!c.slides[0].reading.by_hand && c.slides[0].auto);
}

fn without_ids(html: &str) -> String {
    let mut parts = html.split("data-id=\"");
    let first = parts.next().unwrap_or_default().to_string();
    parts.fold(first, |out, p| out + p.split_once('"').map_or(p, |x| x.1))
}

#[test]
fn every_composition_takes_the_same_lines_and_gives_them_back() {
    let mut s = deck();
    let before = seen(&all(&mut s)[1]);
    let previews = s.previews(300, "").unwrap();
    // A large picture and a table are offered to slides that have one.
    assert_eq!(previews.len(), 6);
    assert_eq!(s.revision(), deck().revision());
    for c in Composition::ALL {
        let done = s.apply(Edit::Compose { slide: 300, composition: Some(c) }, false, None, None).unwrap();
        let v = &done.slides[0];
        assert_eq!((v.reading.composition, v.auto), (Some(c), false));
        assert_eq!((seen(v).1, seen(v).2), (before.1.clone(), before.2.clone()), "{c:?}");
        if let Some(p) = previews.iter().find(|p| p.0 == c) {
            // Placeholders made anew have other ids, and nothing else.
            assert_eq!(without_ids(&s.render(300, "").unwrap()), without_ids(&p.1));
        }
    }
    s.apply(Edit::Compose { slide: 300, composition: None }, false, None, None).unwrap();
    assert_eq!(seen(&all(&mut s)[1]), before);
}

#[test]
fn measures_belong_to_the_change_they_measured() {
    let mut s = deck();
    let c = write(&mut s, &[256, 300, 301, 302], vec![written(302, "Long", &[(7, "x")], "")]);
    let (rev, id) = (c.slides[0].rev, s.deck().shapes(3).unwrap()[1].id);
    assert!(c.unfit.contains(&302));
    let fit = [Fitted { id, nth: 0, scale: 0.7, less: 0.2 }];
    assert!(!s.fit(302, rev - 1, &fit).unwrap());
    assert!(s.fit(302, rev, &fit).unwrap());
    assert!(!s.unfit().contains(&302));
    assert!(s.render(302, "").unwrap().contains("--k:0.7;--r:0.2"));
    s.undo().unwrap();
    assert!(!s.render(302, "").unwrap().contains("--k:0.7"));
    s.redo().unwrap();
    assert!(s.render(302, "").unwrap().contains("--k:0.7;--r:0.2") && !s.unfit().contains(&302));
}

#[test]
fn a_refused_change_leaves_nothing() {
    let mut s = deck();
    let before = s.bytes().unwrap();
    for order in [vec![], vec![256, 256], vec![5]] {
        assert!(s.apply(Edit::Script { order: Some(order), slides: vec![written(256, "x", &[], "")] }, false, None, None).is_err());
    }
    assert!(s.apply(Edit::Arrange { slide: 256, shapes: vec![Shift { id: 99, dx: 1, dy: 1, ..Shift::default() }] }, false, None, None).is_err());
    assert_eq!(s.bytes().unwrap(), before);
    assert!(all(&mut s)[0].auto);
}

#[test]
fn an_imported_deck_is_edited_without_a_script() {
    let bytes = fixture(FIXTURE);
    let mut s = Session::open(bytes.clone()).unwrap();
    assert!(!s.scripted());
    assert_eq!(s.bytes().unwrap(), Session::open(bytes).unwrap().bytes().unwrap());
    let order = s.everything().unwrap().order;
    assert!(s.apply(Edit::Script { order: None, slides: vec![] }, false, None, None).is_err());
    s.apply(Edit::Notes { slide: order[0], text: "Say hello".into() }, false, None, None).unwrap();
    s.apply(Edit::Duplicate { slide: order[0], copy: 70_000 }, false, None, None).unwrap();
    let v = all(&mut s);
    assert_eq!((v[1].id, v[0].reading.notes.as_str(), v[1].reading.notes.as_str()), (70_000, "Say hello", "Say hello"));
    s.apply(Edit::Delete { slide: 70_000, more: Vec::new() }, false, None, None).unwrap();
    let mut again = reopened(&s);
    assert_eq!(all(&mut again)[0].reading.notes, "Say hello");
}

#[test]
fn hiding_a_slide_changes_one_attribute() {
    let mut s = Session::open(fixture(FIXTURE)).unwrap();
    let slide = s.everything().unwrap().order[1];
    let c = s.apply(Edit::Hide { slide, on: true }, false, None, None).unwrap();
    assert!(c.slides[0].reading.hidden);
    let mut again = reopened(&s);
    assert_eq!(all(&mut again).iter().filter(|v| v.reading.hidden).map(|v| v.id).collect::<Vec<_>>(), [slide]);
    s.undo().unwrap();
    assert!(!s.dirty() && !all(&mut s)[1].reading.hidden);
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

const FIXTURE: &str = "01-text.pptx";

fn passing(s: &mut Session) -> Vec<Passing> {
    all(s).iter().map(|v| v.reading.transition.kind).collect()
}

#[test]
fn transitions_are_kept_in_the_file() {
    let mut s = deck();
    s.apply(Edit::Transition { slides: vec![256, 300], kind: Passing::Fade }, false, None, None).unwrap();
    s.apply(Edit::Transition { slides: vec![301], kind: Passing::Push }, false, None, None).unwrap();
    let want = [Passing::Fade, Passing::Fade, Passing::Push, Passing::None];
    assert_eq!(passing(&mut s)[..4], want);
    let mut again = reopened(&s);
    assert_eq!(passing(&mut again)[..4], want);
    // What is already so makes no change.
    let before = s.bytes().unwrap();
    s.apply(Edit::Transition { slides: vec![301], kind: Passing::Push }, false, None, None).unwrap();
    assert_eq!(s.bytes().unwrap(), before);
    s.apply(Edit::Transition { slides: vec![256, 300, 301], kind: Passing::None }, false, None, None).unwrap();
    assert!(passing(&mut s).iter().all(|p| *p == Passing::None));
    s.undo().unwrap();
    assert_eq!(passing(&mut s)[..4], want);
}

#[test]
fn a_new_slide_comes_in_as_the_one_before() {
    let mut s = Session::new("es-ES").unwrap();
    write(&mut s, &[256, 300], vec![written(256, "Uno", &[], ""), written(300, "Dos", &[], "")]);
    s.apply(Edit::Transition { slides: vec![256], kind: Passing::Fade }, false, None, None).unwrap();
    write(&mut s, &[256, 301, 300, 302], vec![written(301, "Nueva", &[], ""), written(302, "Otra", &[], "")]);
    assert_eq!(passing(&mut s), [Passing::Fade, Passing::Fade, Passing::None, Passing::None]);
}

/// The ranges of paragraphs that the animations of the first slide name.
fn ranges(s: &Session) -> Vec<(usize, usize)> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("ppt/slides/slide1.xml").unwrap(), &mut text).unwrap();
    let number = |t: &str, name: &str| t.split(name).nth(1).unwrap().split('"').nth(1).unwrap().parse().unwrap();
    text.split("pRg ").skip(1).map(|t| (number(t, "st="), number(t, "end="))).collect()
}

#[test]
fn animations_of_others_follow_their_paragraph() {
    let file = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/07-motion.pptx")).unwrap();
    let mut s = Session::open(file).unwrap();
    let slides = all(&mut s);
    let kinds: Vec<Passing> = slides.iter().map(|v| v.reading.transition.kind).collect();
    assert_eq!(kinds, [Passing::Other, Passing::Other, Passing::Fade, Passing::None, Passing::Other, Passing::Other]);
    assert_eq!(slides.iter().map(|v| v.reading.play.still).collect::<Vec<_>>(), [true, true, false, false, false, false]);
    let slide = slides[0].id;
    let was = ranges(&s);
    let last = was.iter().map(|r| r.1).max().unwrap();
    assert!(last >= 1, "{was:?}");
    let shapes = pptx::Deck::open(s.bytes().unwrap()).unwrap().shapes(0).unwrap();
    let old: Vec<String> = shapes.into_iter().find(|v| v.id == 3).unwrap().text.unwrap().split('\n').map(str::to_string).collect();
    let set = |s: &mut Session, text: &[String]| {
        s.apply(Edit::Text { slide, id: 3, nth: 0, text: text.join("\n"), runs: None, cell: None, grow: None }, false, None, None).unwrap();
    };
    // One more on top: all go one down.
    let mut more = old.clone();
    more.insert(0, "Una línea nueva".into());
    set(&mut s, &more);
    assert_eq!(ranges(&s), was.iter().map(|r| (r.0 + 1, r.1 + 1)).collect::<Vec<_>>());
    // Without the first animated one, its effect goes and the rest follow.
    more.remove(1);
    set(&mut s, &more);
    let left: Vec<_> = was.iter().filter(|r| r.0 > 0).copied().collect();
    assert_eq!(ranges(&s), left);
    s.undo().unwrap();
    s.undo().unwrap();
    assert_eq!(ranges(&s), was);
    // Transitions of others are not changed, not even when asked for.
    s.apply(Edit::Transition { slides: slides.iter().map(|v| v.id).collect(), kind: Passing::Push }, false, None, None).unwrap();
    assert_eq!(passing(&mut s), [Passing::Other, Passing::Other, Passing::Push, Passing::Push, Passing::Other, Passing::Other]);
}

/// Without a limit, a long day of work would keep every version of every part.
#[test]
fn the_history_has_a_limit_and_forgets_the_oldest() {
    let mut s = Session::new("en-US").unwrap();
    for n in 0..520 {
        write(&mut s, &[256], vec![written(256, &format!("Title {n}"), &[], "")]);
    }
    let mut steps = 0;
    while s.undo().unwrap().is_some() {
        steps += 1;
    }
    assert_eq!(steps, 500);
    // The one before the oldest that is kept, and not an empty deck.
    assert_eq!(text(&all(&mut s)[0].reading.title), "Title 19");
}
