//! Time to draw each slide of a deck, once everything about this PC is known: `cargo run --release --example drawing -- deck.pptx`.
use pptx::Deck;
use std::time::Instant;

fn main() {
    let file = std::env::args().nth(1).expect("a deck");
    let deck = Deck::open(std::fs::read(file).unwrap()).unwrap();
    let start = Instant::now();
    let _ = pptx::local_faces() + &pptx::office_faces(|_, _| String::new());
    println!("fonts of this PC, once: {:.0} ms", start.elapsed().as_secs_f64() * 1000.0);
    let mut all = Vec::new();
    for i in 0..deck.slides().unwrap().len() {
        let start = Instant::now();
        for _ in 0..5 {
            let _ = deck.section(i, "");
        }
        all.push((start.elapsed().as_secs_f64() * 200.0, i + 1));
    }
    let sum: f64 = all.iter().map(|a| a.0).sum();
    all.sort_by(|a, b| b.0.total_cmp(&a.0));
    println!("{} slides, {:.2} ms each; slowest {:.1?}", all.len(), sum / all.len() as f64, &all[..all.len().min(5)]);
}
