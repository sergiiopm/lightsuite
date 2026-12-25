//! `pptx-spike list deck.pptx`
//! `pptx-spike script deck.pptx`, the deck as an outline with a verdict per slide
//! `pptx-spike render deck.pptx <folder>`
//! `pptx-spike edit deck.pptx out.pptx <edit>...`, slides counted from 1:
//! `text:<slide>:<shape id>:<new text>` (`\n` paragraph, `\v` break),
//! `move:<slide>:<shape id>:<dx>:<dy>` in EMU, `dup:<slide>`, `del:<slide>`,
//! `say:<slide>:<line>:<text>` types over a line of the script (0 is the title),
//! `under:<slide>:<line>:<text>` adds one below it,
//! `order:<from>:<to>`. Without edits it opens and saves. When several shapes
//! of a slide share an id, `5#2` is the second one.

use std::error::Error;
use std::fs;
use std::path::Path;

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["list", file] => list(file),
        ["script", file] => script(file),
        ["render", file, folder] => render(file, Path::new(folder)),
        ["edit", file, out, ref edits @ ..] => {
            let mut deck = pptx::Deck::open(fs::read(file)?)?;
            for e in edits {
                apply(&mut deck, e).map_err(|x| format!("{e}: {x}"))?;
            }
            Ok(fs::write(out, deck.save()?)?)
        }
        _ => Err("usage: pptx-spike list|render|edit, see the source".into()),
    }
}

fn apply(deck: &mut pptx::Deck, edit: &str) -> Result<(), Box<dyn Error>> {
    let f: Vec<&str> = edit.splitn(5, ':').collect();
    let slide = |s: &str| -> Result<usize, Box<dyn Error>> { Ok(s.parse::<usize>()?.checked_sub(1).ok_or("slides count from 1")?) };
    match f[..] {
        ["text", s, id, ..] => {
            let new = edit.splitn(4, ':').nth(3).ok_or("no text")?;
            deck.set_text(slide(s)?, key(id)?, &new.replace("\\n", "\n").replace("\\v", "\u{b}"))?
        }
        ["say" | "under", s, n, ..] => {
            let new = edit.splitn(4, ':').nth(3).ok_or("no text")?;
            let line = deck.script_line(slide(s)?, n.parse()?)?;
            if f[0] == "say" {
                deck.type_line(slide(s)?, &line, new)?
            } else {
                deck.add_line(slide(s)?, &line, new)?
            }
        }
        ["move", s, id, dx, dy] => deck.move_shape(slide(s)?, key(id)?, dx.parse()?, dy.parse()?)?,
        ["dup", s] => deck.duplicate_slide(slide(s)?)?,
        ["del", s] => deck.delete_slide(slide(s)?)?,
        ["order", a, b] => deck.move_slide(slide(a)?, slide(b)?)?,
        _ => return Err("unknown edit".into()),
    }
    Ok(())
}

fn key(s: &str) -> Result<pptx::ShapeKey, Box<dyn Error>> {
    let (id, nth) = s.split_once('#').unwrap_or((s, "1"));
    Ok(pptx::ShapeKey { id: id.parse()?, nth: nth.parse::<usize>()?.checked_sub(1).ok_or("shapes count from 1")? })
}

fn list(file: &str) -> Result<(), Box<dyn Error>> {
    let deck = pptx::Deck::open(fs::read(file)?)?;
    for (i, part) in deck.slides()?.iter().enumerate() {
        println!("{}\t{part}", i + 1);
        for s in deck.shapes(i)? {
            let at = s.place.map_or("-".into(), |p| {
                let from = ["", " layout", " master"][s.place_from];
                format!("{:.0},{:.0} {:.0}x{:.0} r{:.1}{from}", p.x, p.y, p.w, p.h, p.rot)
            });
            let ph = s.placeholder.map(|(t, i)| format!("{t}#{i}")).unwrap_or_default();
            let nth = if s.nth == 0 { String::new() } else { format!("#{}", s.nth + 1) };
            println!("\t{}{}{nth}\t{}\t{}\t{ph}\t{at}\t{:?}", "  ".repeat(s.depth), s.id, s.kind, s.name, s.text.unwrap_or_default());
        }
    }
    Ok(())
}

/// Tab separated, one row per thing, for people and for `script.py`.
fn script(file: &str) -> Result<(), Box<dyn Error>> {
    let deck = pptx::Deck::open(fs::read(file)?)?;
    let from = |l: &pptx::Line| l.from.map_or("-".into(), |(k, p)| format!("{}#{}.{p}", k.id, k.nth + 1));
    for i in 0..deck.slides()?.len() {
        let s = deck.script(i)?;
        println!("slide\t{}\t{:?}\t{}", i + 1, s.verdict, s.why.join("; "));
        if let Some(t) = &s.title {
            println!("title\t{}\t{}", from(t), t.text);
        }
        for l in &s.lines {
            println!("line\t{}\t{}\t{}", from(l), l.level, l.text);
        }
        for t in &s.things {
            println!("thing\t{}", t.replace(['\t', '\n'], " "));
        }
        if !s.notes.is_empty() {
            println!("notes\t{}", s.notes.replace('\n', " / "));
        }
    }
    Ok(())
}

fn render(file: &str, folder: &Path) -> Result<(), Box<dyn Error>> {
    let deck = pptx::Deck::open(fs::read(file)?)?;
    fs::create_dir_all(folder.join("media"))?;
    for i in 0..deck.slides()?.len() {
        let r = deck.render(i)?;
        fs::write(folder.join(format!("{}.html", i + 1)), r.html)?;
        for (name, data) in r.media {
            fs::write(folder.join("media").join(name), data)?;
        }
    }
    Ok(())
}
