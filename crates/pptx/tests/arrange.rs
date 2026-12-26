//! The canvas over the decks PowerPoint made: every edit, on every shape that takes it.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};
use std::path::PathBuf;

use pptx::{Deck, Edit, End, Route, Session, Shape, ShapeKey, ShapeView, Shift, Stack, To};

const ALL: [&str; 10] = ["01-text", "02-shapes", "03-drawing", "04-tables", "05-smartart", "06-media", "07-motion", "08-structure", "09-objects", "11-modern-comments"];

fn open(name: &str) -> Deck {
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/fixtures/{name}.pptx"));
    Deck::open(std::fs::read(file).unwrap()).unwrap()
}

fn parts(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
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

fn text(deck: &Deck, part: &str) -> String {
    String::from_utf8(parts(&deck.save().unwrap())[part].clone()).unwrap()
}

/// The parts that are not as they were, and leaves the file for PowerPoint when `PPTX_CASES` says where.
fn changed(name: &str, deck: &Deck, case: &str) -> Vec<String> {
    let after = deck.save().unwrap();
    if let Some(folder) = std::env::var_os("PPTX_CASES") {
        std::fs::write(PathBuf::from(folder).join(format!("{case}.pptx")), &after).unwrap();
    }
    let (a, b) = (parts(&open(name).save().unwrap()), parts(&after));
    a.keys().chain(b.keys().filter(|n| !a.contains_key(*n))).filter(|n| a.get(*n) != b.get(*n)).cloned().collect()
}

fn slides(deck: &Deck) -> usize {
    deck.slides().unwrap().len()
}

fn near(a: f64, b: f64, by: f64) -> bool {
    (a - b).abs() <= by
}

/// The same box: a turn of 180 with both mirrors is no turn.
fn same(a: &ShapeView, b: &ShapeView, by: f64) -> bool {
    let turn = |v: &ShapeView| (v.rot * 100.0).round() as i64 % 36_000;
    near(a.x, b.x, by) && near(a.y, b.y, by) && near(a.w, b.w, by) && near(a.h, b.h, by) && turn(a) == turn(b) && (a.flip_h, a.flip_v) == (b.flip_h, b.flip_v)
}

fn key(v: &ShapeView) -> ShapeKey {
    ShapeKey { id: v.id, nth: v.nth }
}

fn view(deck: &Deck, slide: usize, k: ShapeKey) -> ShapeView {
    deck.shape_views(slide).unwrap().into_iter().find(|v| key(v) == k).unwrap()
}

#[test]
fn every_shape_goes_where_it_is_put() {
    let mut tried = 0;
    for name in ALL {
        let before = open(name);
        let mut deck = open(name);
        let mut touched = std::collections::BTreeSet::new();
        for i in 0..slides(&before) {
            for v in before.shape_views(i).unwrap() {
                let k = key(&v);
                let was = view(&deck, i, k);
                let turn = if v.turns && !v.line { 30.0 } else { 0.0 };
                // A group in the drawing holds others, that go with it.
                let (dw, dh) = if v.resizes && !v.line { (120_000, 60_000) } else { (0, 0) };
                deck.arrange(i, &[Shift { id: v.id, nth: v.nth, dx: 50_000, dy: -30_000, dw, dh, turn, ..Shift::default() }]).unwrap();
                let now = view(&deck, i, k);
                let mut want = was.clone();
                (want.x, want.y, want.w, want.h) = (was.x + 50_000.0, was.y - 30_000.0, was.w + dw as f64, was.h + dh as f64);
                want.rot = (was.rot + turn) % 360.0;
                assert!(same(&now, &want, 12.0), "{name} {i}: {was:?}\n{now:?}");
                touched.insert(deck.slides().unwrap()[i].clone());
                tried += 1;
            }
        }
        for part in changed(name, &deck, &format!("placed-{name}")) {
            assert!(touched.contains(&part) || part.contains("vmlDrawing"), "{name}: {part}");
        }
    }
    assert!(tried > 60, "{tried}");
}

#[test]
fn what_a_group_holds_stays_where_it_was() {
    let before = open("03-drawing");
    let mut deck = open("03-drawing");
    let inner: Vec<ShapeView> = before.shape_views(1).unwrap().into_iter().filter(|v| v.depth == 2).collect();
    deck.arrange(1, &[Shift { id: inner[0].id, dx: 900_000, dy: 400_000, ..Shift::default() }]).unwrap();
    let after = deck.shape_views(1).unwrap();
    for v in before.shape_views(1).unwrap().iter().filter(|v| v.kind != "grpSp" && v.id != inner[0].id) {
        assert!(same(v, after.iter().find(|a| a.id == v.id).unwrap(), 12.0), "{v:?}");
    }
    // The groups around it reach it now.
    let groups: Vec<bool> = after.iter().zip(before.shape_views(1).unwrap()).filter(|(a, _)| a.kind == "grpSp").map(|(a, b)| same(a, &b, 12.0)).collect();
    assert!(groups.contains(&false));
}

#[test]
fn groups_come_apart_and_together() {
    for name in ALL {
        let mut deck = open(name);
        for i in 0..slides(&deck) {
            // From the outside in, until none is left.
            loop {
                let views = deck.shape_views(i).unwrap();
                let Some(g) = views.iter().find(|v| v.kind == "grpSp") else { break };
                let held = deck.ungroup(i, &[key(g)]).unwrap();
                let at = views.iter().position(|v| key(v) == key(g)).unwrap();
                let inside: Vec<&ShapeView> = views[at + 1..].iter().take_while(|v| v.depth > g.depth).collect();
                assert_eq!(held.len(), inside.iter().filter(|v| v.depth == g.depth + 1).count());
                let after = deck.shape_views(i).unwrap();
                for v in inside {
                    let now = after.iter().find(|a| a.id == v.id && a.nth == v.nth).unwrap();
                    assert!(same(v, now, 12.0) && now.depth + 1 == v.depth, "{name} {i}\n{v:?}\n{now:?}");
                }
            }
            let views = deck.shape_views(i).unwrap();
            let loose: Vec<&ShapeView> = views.iter().filter(|v| v.groups).collect();
            if loose.len() < 2 {
                continue;
            }
            let made = deck.group(i, &loose.iter().map(|v| key(v)).collect::<Vec<_>>(), true).unwrap();
            let after = deck.shape_views(i).unwrap();
            assert_eq!(view(&deck, i, made).kind, "grpSp");
            for v in loose {
                assert!(same(v, after.iter().find(|a| a.id == v.id && a.nth == v.nth).unwrap(), 1.0));
            }
        }
        changed(name, &deck, &format!("grouped-{name}"));
    }
}

#[test]
fn a_group_scales_what_it_holds() {
    let mut deck = open("02-shapes");
    let loose: Vec<ShapeView> = deck.shape_views(0).unwrap().into_iter().filter(|v| v.groups && !v.line).take(3).collect();
    let made = deck.group(0, &loose.iter().map(key).collect::<Vec<_>>(), false).unwrap();
    let g = view(&deck, 0, made);
    deck.arrange(0, &[Shift { id: made.id, dw: g.w as i64, dh: g.h as i64, ..Shift::default() }]).unwrap();
    for v in &loose {
        let now = view(&deck, 0, key(v));
        assert!(near(now.w, v.w * 2.0, 4.0) && near(now.x, g.x + (v.x - g.x) * 2.0, 4.0), "{v:?} {now:?}");
    }
    assert_eq!(deck.ungroup(0, &[made]).unwrap(), loose.iter().map(key).collect::<Vec<_>>());
    assert!(near(view(&deck, 0, key(&loose[1])).h, loose[1].h * 2.0, 4.0));
}

#[test]
fn every_shape_can_go() {
    let mut tried = 0;
    for name in ALL {
        let start = open(name);
        let mut each = open(name);
        for i in 0..slides(&start) {
            for v in start.shape_views(i).unwrap() {
                let mut deck = open(name);
                deck.remove_shapes(i, &[key(&v)]).unwrap();
                let left = deck.shape_views(i).unwrap();
                assert!(left.len() < start.shape_views(i).unwrap().len(), "{name} {i} {v:?}");
                let xml = text(&deck, &deck.slides().unwrap()[i]);
                if !left.iter().any(|l| l.id == v.id) {
                    for what in [format!("spid=\"{}\"", v.id), format!("Cxn id=\"{}\"", v.id)] {
                        assert!(!xml.contains(&what), "{name} {i}: {what}");
                    }
                }
                tried += 1;
            }
            // Every second one, as a person would.
            let some: Vec<ShapeKey> = each.shape_views(i).unwrap().iter().filter(|v| v.depth == 0).step_by(2).map(key).collect();
            if !some.is_empty() {
                each.remove_shapes(i, &some).unwrap();
            }
        }
        changed(name, &each, &format!("removed-{name}"));
    }
    assert!(tried > 60, "{tried}");
}

#[test]
fn a_removed_picture_leaves_the_file() {
    let mut deck = open("06-media");
    let before = parts(&deck.save().unwrap());
    for i in 0..slides(&deck) {
        let pics: Vec<ShapeKey> = deck.shape_views(i).unwrap().iter().filter(|v| v.kind == "pic").map(key).collect();
        if !pics.is_empty() {
            deck.remove_shapes(i, &pics).unwrap();
        }
    }
    let after = parts(&deck.save().unwrap());
    let media = |p: &BTreeMap<String, Vec<u8>>| p.keys().filter(|n| n.starts_with("ppt/media/")).count();
    assert!(media(&before) > 0 && media(&after) == 0, "{} {}", media(&before), media(&after));
}

#[test]
fn stacking_keeps_everything_and_only_moves_it() {
    let order = |d: &Deck| d.shape_views(0).unwrap().iter().filter(|v| v.depth == 0).map(key).collect::<Vec<_>>();
    let mut deck = open("02-shapes");
    let start = order(&deck);
    let one = [start[1]];
    let places = |d: &Deck| d.shape_views(0).unwrap().into_iter().map(|v| (v.id, v.x as i64, v.w as i64)).collect::<std::collections::BTreeSet<_>>();
    let was = places(&deck);
    deck.stack(0, &one, Stack::Front).unwrap();
    assert_eq!(order(&deck).last(), Some(&start[1]));
    deck.stack(0, &one, Stack::Back).unwrap();
    assert_eq!(order(&deck)[..2], [start[1], start[0]]);
    deck.stack(0, &one, Stack::Forward).unwrap();
    assert_eq!(order(&deck), start);
    deck.stack(0, &[start[1], start[2]], Stack::Backward).unwrap();
    assert_eq!(order(&deck)[..3], [start[1], start[2], start[0]]);
    deck.stack(0, &[start[1], start[2]], Stack::Forward).unwrap();
    assert_eq!(order(&deck), start);
    assert_eq!(places(&deck), was);
    assert!(changed("02-shapes", &deck, "stacked").is_empty() || text(&deck, "ppt/slides/slide1.xml") == text(&open("02-shapes"), "ppt/slides/slide1.xml"));
}

#[test]
fn every_shape_of_the_gallery() {
    let mut deck = open("01-text");
    let all: Vec<&str> = pptx::gallery().collect();
    assert!(all.len() > 30);
    let cell = |i: usize| [200_000 + 1_300_000 * (i % 9) as i64, 200_000 + 1_300_000 * (i / 9) as i64, 1_000_000, 1_000_000];
    let made: Vec<ShapeKey> = all.iter().enumerate().map(|(i, k)| deck.add_shape(1, k, cell(i), "es-ES").unwrap()).collect();
    let lines = [(Route::Straight, [true; 2]), (Route::Elbow, [false; 2]), (Route::Elbow, [false, true]), (Route::Curve, [false; 2]), (Route::Curve, [false, true])];
    for (i, (route, arrows)) in lines.into_iter().enumerate() {
        let [x, y, w, h] = cell(all.len() + i).map(|v| v as f64);
        // Up and to the left as well.
        let (a, b) = (End { x, y, to: None }, End { x: x + w, y: y + h, to: None });
        deck.insert_line(1, route, arrows, if i % 2 == 0 { [a, b] } else { [b, a] }, true).unwrap();
    }
    let xml = text(&deck, "ppt/slides/slide2.xml");
    for (key, name) in made.iter().zip(&all) {
        assert!(xml.contains(&format!("prst=\"{name}\"")), "{name}");
        let v = view(&deck, 1, *key);
        assert!(v.writes && !v.sites.is_empty(), "{name}");
        let outline = pptx::outline(name, 100.0, 80.0).unwrap();
        assert!(outline.iter().all(|p| p.d.starts_with('M') && !p.d.contains("NaN")) && !outline.is_empty(), "{name}");
    }
    assert!(xml.contains("<a:headEnd type=\"triangle\"/><a:tailEnd type=\"triangle\"/>"));
    assert!(deck.add_shape(1, "swooshArrow", cell(0), "es").is_err(), "only those of the gallery");
    assert_eq!(changed("01-text", &deck, "gallery"), ["ppt/slides/slide2.xml"]);
}

#[test]
fn new_shapes_lines_and_copies() {
    let mut deck = open("02-shapes");
    let kinds = ["text", "rect", "roundRect", "ellipse", "triangle", "rightArrow"];
    let made: Vec<ShapeKey> = kinds.iter().enumerate().map(|(i, k)| deck.add_shape(0, k, [300_000 + 1_900_000 * i as i64, 400_000, 1_500_000, 900_000], "es-ES").unwrap()).collect();
    let (a, b) = (view(&deck, 0, made[1]), view(&deck, 0, made[3]));
    assert_eq!((a.sites.len(), b.sites.len()), (4, 8));
    // Joined to the bottom of one and to the bottom of the other, wherever they say they are.
    let to = |v: &ShapeView, site: usize| End { x: 0.0, y: 0.0, to: Some(To { id: v.id, nth: v.nth, site }) };
    let line = deck.insert_line(0, Route::Straight, [false, true], [to(&a, 3), to(&b, 0)], true).unwrap();
    let ends = |d: &Deck| {
        let v = view(d, 0, line);
        let (l, r) = (v.x, v.x + v.w);
        let (t, b) = (v.y, v.y + v.h);
        [[if v.flip_h { r } else { l }, if v.flip_v { b } else { t }], [if v.flip_h { l } else { r }, if v.flip_v { t } else { b }]]
    };
    let close = |a: [f64; 2], b: [f64; 2]| near(a[0], b[0], 2.0) && near(a[1], b[1], 2.0);
    assert!(close(ends(&deck)[0], a.sites[3]) && close(ends(&deck)[1], b.sites[0]));
    // It follows both, whatever is done to them, and also inside of a group.
    deck.arrange(0, &[Shift { id: b.id, dx: -4_000_000, dy: 3_000_000, dw: 500_000, turn: 40.0, ..Shift::default() }]).unwrap();
    let now = view(&deck, 0, key(&b));
    assert!(close(ends(&deck)[0], a.sites[3]) && close(ends(&deck)[1], now.sites[0]), "{:?} {:?}", ends(&deck), now.sites);
    let g = deck.group(0, &[made[1], made[2]], true).unwrap();
    deck.arrange(0, &[Shift { id: g.id, dy: 1_000_000, dh: 300_000, ..Shift::default() }]).unwrap();
    assert!(close(ends(&deck)[0], view(&deck, 0, made[1]).sites[3]));
    let copies = deck.duplicate_shapes(0, &[made[3], line], 100_000, 100_000).unwrap();
    let copy = view(&deck, 0, copies[0]);
    assert!(near(copy.x, now.x + 100_000.0, 1.0) && copy.rot == now.rot);
    let xml = text(&deck, "ppt/slides/slide1.xml");
    assert!(xml.contains(&format!("<a:endCxn id=\"{}\" idx=\"0\"/>", copies[0].id)), "a copy joins the copy");
    // Taken by itself, it lets go.
    deck.arrange(0, &[Shift { id: line.id, dx: 10_000, ..Shift::default() }]).unwrap();
    assert!(!text(&deck, "ppt/slides/slide1.xml").contains(&format!("<a:stCxn id=\"{}\"", a.id)));
    assert_eq!(changed("02-shapes", &deck, "new-shapes"), ["ppt/slides/slide1.xml"]);
    // Copies of everything that can be copied.
    for name in ALL {
        let mut deck = open(name);
        for i in 0..slides(&deck) {
            let some: Vec<ShapeKey> = deck.shape_views(i).unwrap().iter().filter(|v| v.copies).map(key).collect();
            let top: Vec<ShapeKey> = deck.shapes(i).unwrap().iter().filter(|s: &&Shape| s.depth == 0 && some.contains(&s.key())).map(Shape::key).collect();
            if !top.is_empty() {
                let new = deck.duplicate_shapes(i, &top, 200_000, 200_000).unwrap();
                let views = deck.shape_views(i).unwrap();
                for (a, b) in top.iter().zip(&new) {
                    let at = |k: &ShapeKey| views.iter().find(|v| key(v) == *k).unwrap().clone();
                    let mut want = at(a);
                    want.x += 200_000.0;
                    want.y += 200_000.0;
                    assert!(same(&at(b), &want, 2.0), "{name} {i}");
                }
            }
        }
        changed(name, &deck, &format!("copied-{name}"));
    }
}

fn session(name: &str) -> (Session, u32) {
    let mut s = Session::open(open(name).save().unwrap()).unwrap();
    let first = s.everything().unwrap().order[0];
    (s, first)
}

#[test]
fn an_empty_placeholder_is_written_in() {
    let (mut s, slide) = session("08-structure");
    let views = s.shapes(slide).unwrap();
    let one = views.iter().find(|v| v.placeholder.is_some() && v.writes).unwrap().clone();
    let write = |text: &str| Edit::Text { slide, id: one.id, nth: one.nth, text: text.into(), runs: None, cell: None, grow: None };
    s.apply(write(""), false, None, None).unwrap();
    let find = |s: &Session| s.shapes(slide).unwrap().into_iter().find(|v| v.id == one.id).unwrap();
    // Of an empty place there is only its name, which the slide hides.
    let drawn = s.render(slide, "").unwrap();
    let place = drawn.split(&format!("data-id=\"{}\"", one.id)).nth(1).unwrap().split("data-id").next().unwrap();
    assert!(find(&s).empty.is_some() && place.contains("class=\"hint\"") && !place.contains("class=\"t\""));
    // The canvas gets the box with room for a letter, and the slide does not change.
    let rev = s.revision();
    assert!(s.preview(slide, write("\u{200b}"), "").unwrap().contains(&format!("data-id=\"{}\"", one.id)));
    assert_eq!(s.revision(), rev);
    assert!(find(&s).empty.is_some());
    s.apply(write("Written here"), false, None, None).unwrap();
    assert!(find(&s).empty.is_none() && s.render(slide, "").unwrap().contains("Written here"));
}

#[test]
fn undo_takes_back_every_edit_of_the_canvas() {
    let (mut s, slide) = session("02-shapes");
    let first = s.bytes().unwrap();
    let c = s.apply(Edit::Shape { slide, kind: "text".into(), at: [0, 0, 900_000, 400_000] }, false, None, None).unwrap();
    let one = c.made[0];
    s.apply(Edit::Text { slide, id: one.id, nth: 0, text: "A\nB".into(), runs: None, cell: None, grow: Some([0, 123_000]) }, false, None, None).unwrap();
    assert_eq!(s.shapes(slide).unwrap().last().unwrap().h, 523_000.0);
    let c = s.apply(Edit::Copy { slide, shapes: vec![one], dx: 9, dy: 9 }, false, None, None).unwrap();
    let two = c.made[0];
    let c = s.apply(Edit::Group { slide, shapes: vec![one, two] }, false, None, None).unwrap();
    s.apply(Edit::Stack { slide, shapes: c.made.clone(), to: Stack::Back }, false, None, None).unwrap();
    let c = s.apply(Edit::Ungroup { slide, shapes: c.made }, false, None, None).unwrap();
    assert_eq!(c.made, [one, two]);
    s.apply(Edit::Remove { slide, shapes: vec![one, two] }, false, None, None).unwrap();
    for _ in 0..7 {
        s.undo().unwrap().unwrap();
    }
    assert!(!s.dirty() && s.bytes().unwrap() == first);
}

#[test]
fn only_the_text_that_was_touched_is_fitted() {
    let (mut s, _) = session("01-text");
    let order = s.everything().unwrap().order;
    let slide = order[1];
    let one = s.shapes(slide).unwrap().into_iter().find(|v| v.writes).unwrap();
    let c = s.apply(Edit::Text { slide, id: one.id, nth: one.nth, text: "Other".into(), runs: None, cell: None, grow: None }, false, None, None).unwrap();
    assert_eq!(c.slides[0].touched.as_deref(), Some(&[key(&one)][..]));
}

/// The drawing of one shape, without its number.
fn drawn(html: &str, id: u32) -> String {
    let start = html.find(&format!("data-id=\"{id}\"")).unwrap_or_else(|| panic!("{id} is not drawn"));
    let rest = &html[start + format!("data-id=\"{id}\"").len()..];
    rest[..rest.find("data-id=").map_or(rest.len(), |e| rest[..e].rfind('<').unwrap_or(e))].to_string()
}

#[test]
fn what_is_taken_looks_the_same_in_another_deck() {
    let mut seen = 0;
    for name in ALL {
        let mut deck = open(name);
        for i in 0..slides(&deck) {
            let top: Vec<ShapeKey> = {
                let views = deck.shape_views(i).unwrap();
                deck.shapes(i).unwrap().iter().filter(|s| s.depth == 0 && views.iter().any(|v| key(v) == s.key() && v.copies)).map(Shape::key).collect()
            };
            if top.is_empty() {
                continue;
            }
            let before = parts(&deck.save().unwrap());
            let clip = deck.take(i, &top).unwrap();
            assert_eq!(parts(&deck.save().unwrap()), before, "taking changes nothing");
            // On its own slide, which has the same layout, nothing can look different.
            let made = deck.put_clip(i, &clip, true).unwrap();
            assert_eq!(made.len(), top.len());
            let html = deck.render(i).unwrap().html;
            for (a, b) in top.iter().zip(&made) {
                let (one, two) = (view(&deck, i, *a), view(&deck, i, *b));
                assert!(near(one.w, two.w, 2.0) && near(one.h, two.h, 2.0) && near(two.x - one.x, two.y - one.y, 2.0), "{name} {i} {}", one.name);
                // An empty place is only drawn while it is one.
                if !html.contains(&format!("data-id=\"{}\"", a.id)) {
                    println!("{name} {i} {} is not drawn", one.name);
                    continue;
                }
                assert_eq!(styles(&drawn(&html, a.id)), styles(&drawn(&html, b.id)), "{name} {i} {}", one.name);
                seen += 1;
            }
            changed(name, &deck, &format!("pasted-{name}-{i}"));
            let mut other = open(if name == "01-text" { "02-shapes" } else { "01-text" });
            let made = other.put_clip(0, &clip, false).unwrap();
            assert_eq!(made.len(), top.len(), "{name} {i}");
            other.render(0).unwrap();
            // Nothing points to what is not there.
            let saved = parts(&other.save().unwrap());
            for (rels, data) in saved.iter().filter(|(n, _)| n.ends_with(".rels")) {
                let owner = rels.replace("_rels/", "").trim_end_matches(".rels").to_string();
                for rel in String::from_utf8_lossy(data).split("<Relationship ").skip(1).filter(|r| !r.contains("External")) {
                    let target = rel.split("Target=\"").nth(1).unwrap().split('"').next().unwrap();
                    let mut at: Vec<&str> = if target.starts_with('/') { Vec::new() } else { owner.split('/').collect() };
                    at.pop();
                    for step in target.trim_start_matches('/').split('/') {
                        if step == ".." { at.pop(); } else { at.push(step); }
                    }
                    assert!(saved.contains_key(&at.join("/")), "{name} {i}: {rels} to {target}");
                }
            }
            changed("01-text", &other, &format!("to-other-{name}-{i}"));
        }
    }
    assert!(seen > 40, "{seen}");
}
/// Sizes, colors and letters of a drawing.
fn styles(html: &str) -> Vec<String> {
    let inside = html.split_once('>').map_or("", |h| h.1);
    inside.split('<').map(|t| unnamed(t.trim())).filter(|t| !t.is_empty() && !t.starts_with('/') && !t.starts_with("div class=\"s\"")).collect()
}
/// Without the names of its gradients, `i1-4`, which are different in each shape.
fn unnamed(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(['"', '#']) {
        let (head, tail) = rest.split_at(at + 1);
        out.push_str(head);
        let end = tail.find(|c: char| !c.is_ascii_alphanumeric() && c != '-').unwrap_or(tail.len());
        let name = &tail[..end];
        let own = name.starts_with('i') && name.contains('-') && name[1..].chars().all(|c| c.is_ascii_digit() || c == '-');
        rest = if own { &tail[end..] } else { tail };
    }
    out + rest
}
