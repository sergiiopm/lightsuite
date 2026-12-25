//! Draws pages with hayro, the renderer written only in Rust, to compare it with PDFium and pdf.js.
//! `hayro_draw <in.pdf> <out folder> <scale> <page,page...> [password]`, pages from 0. Prints milliseconds per page.

use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::Pdf;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{render, PixmapSettings, RenderCache, RenderSettings};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [input, folder, scale, pages, password @ ..] = args.as_slice() else { return Err("in out scale pages".into()) };
    let scale: f32 = scale.parse()?;
    std::fs::create_dir_all(folder)?;
    let start = Instant::now();
    let pdf = Pdf::new_with_password(std::fs::read(input)?, password.first().map_or("", String::as_str)).map_err(|e| format!("{e:?}"))?;
    println!("open\t{:.1}", start.elapsed().as_secs_f64() * 1000.0);
    for number in pages.split(',') {
        let page = pdf.pages().get(number.parse::<usize>()?).ok_or("no such page")?;
        let start = Instant::now();
        let settings = PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE, ..Default::default() };
        let picture = render(page, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &settings);
        println!("{number}\t{:.1}", start.elapsed().as_secs_f64() * 1000.0);
        std::fs::write(format!("{folder}/{number}.png"), picture.into_png()?)?;
    }
    Ok(())
}
