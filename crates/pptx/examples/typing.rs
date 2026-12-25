//! Time of a letter in a long deck, step by step: `cargo run --release --example typing -- 400`.
use pptx::{Edit, List, Run, ScriptLine, Session, Written};
use std::time::Instant;

fn main() {
    let n: u32 = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(400);
    let run = |t: String| vec![Run { text: t, bold: false, italic: false, link: None, look: None }];
    let slide = |i: u32, more: &str| Written {
        id: 256 + i,
        title: run(format!("Slide {i}")),
        lines: (0..3).map(|k| ScriptLine { id: (1 << 31) + i * 4 + k, runs: run(format!("Line {k} of {i}{more}")), list: List::None, level: 0, picture: None }).collect(),
        notes: String::new(),
    };
    let mut s = Session::new("es-ES").unwrap();
    s.apply(Edit::Script { order: Some((0..n).map(|i| 256 + i).collect()), slides: (0..n).map(|i| slide(i, "")).collect() }, false, None, None).unwrap();
    let at = 256 + n / 2;
    let (mut edit, mut draw) = (Vec::new(), Vec::new());
    let mut text = String::new();
    for _ in 0..60 {
        text.push('a');
        let t = Instant::now();
        let changed = s.apply(Edit::Script { order: None, slides: vec![slide(n / 2, &text)] }, true, None, None).unwrap();
        edit.push(t.elapsed().as_secs_f64() * 1e3);
        assert_eq!(changed.slides.len(), 1);
        let t = Instant::now();
        s.render(at, "").unwrap();
        draw.push(t.elapsed().as_secs_f64() * 1e3);
    }
    for (what, mut list) in [("edit", edit), ("draw", draw)] {
        list.sort_by(f64::total_cmp);
        println!("{what}: median {:.2} ms, 95 % {:.2} ms", list[30], list[57]);
    }
}
