//! `pptx-spike list deck.pptx`
//! `pptx-spike script deck.pptx`, the deck as an outline with a verdict per slide
//! `pptx-spike sample out.pptx`, a deck written here with every composition
//! `pptx-spike pictures out.pptx photo.jpg drawing.svg drawing.png [look]`, a deck with pictures, quotes and tables
//! `pptx-spike read deck.pptx`, what the script of the app shows of a deck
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
        ["sample", out] => sample(out),
        ["pictures", out, photo, svg, png, ref look @ ..] => pictures(out, [photo, svg, png], look.first().copied()),
        ["read", file] => read(file),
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

/// `- ` opens a bullet, `1. ` a number and `*` a line in bold.
fn sample(out: &str) -> Result<(), Box<dyn Error>> {
    let slides: [(&str, &[&str], &str); 7] = [
        ("El mercado abre por la tarde", &["Propuesta de reforma para el mercado de Abastos de Villaluz"], "Buenas tardes.\nEn dieciocho minutos os enseño cómo."),
        ("A las dos, la plaza se vacía", &["31 grados en la plaza a las tres de la tarde", "0 sitios donde sentarse a comer", "9 puestos quieren abrir después de comer"], "No es falta de clientes."),
        ("Una luz que cae donde se compra", &["38 % menos consumo eléctrico que hoy, según el estudio de octubre"], ""),
        ("Lo que hace falta para abrir en mayo", &["*Antes del 15 de enero tiene que estar firmado el visto bueno del ayuntamiento", "- Acceso a la azotea desde el 25 de enero", "- Un punto de agua en la plaza", "1. La lista de puestos que quieren mesa", "1. El permiso de ocupación", "Lo demás puede esperar a febrero sin que se retrase nada de la obra"], ""),
        ("Dos turnos", &["Mañana", "- De siete a dos", "- Todos los puestos", "Tarde", "- De cinco a nueve", "- Nueve puestos"], ""),
        ("Cuatro barrios", &["1.200 vecinos en el centro", "840 vecinos en el puerto", "310 vecinos en la estación", "95 vecinos en la huerta"], ""),
        ("Catorce semanas de obra, de lunes a jueves, sin que los puestos pierdan una sola mañana de venta", &["Los puestos no pierden ninguna mañana de venta porque la obra empieza a las tres, cuando el mercado ya está recogido, y termina a las nueve de la noche", "La cubierta se cambia por mitades y cada mitad queda cerrada antes del viernes, que es cuando llega la mercancía del fin de semana y hacen falta todos los pasillos", "La marquesina se monta en el taller y llega entera, así que la plaza solo se corta dos tardes, y el autobús sigue parando en el mismo sitio de siempre", "La iluminación va al final, puesto a puesto, y cada uno elige qué tarde le viene mejor entre las tres que se le proponen con dos semanas de antelación"], ""),
    ];
    let mut s = pptx::Session::new("es-ES")?;
    let mut line = 0;
    let all = slides.iter().enumerate().map(|(i, (title, lines, notes))| pptx::Written {
        id: 256 + i as u32,
        title: vec![pptx::Run { text: title.to_string(), bold: false, italic: false, link: None, look: None }],
        lines: lines
            .iter()
            .map(|t| {
                line += 1;
                let (list, t) = match (t.strip_prefix("- "), t.strip_prefix("1. ")) {
                    (Some(t), _) => (pptx::List::Bullet, t),
                    (_, Some(t)) => (pptx::List::Number, t),
                    _ => (pptx::List::None, *t),
                };
                let bold = t.starts_with('*');
                pptx::ScriptLine { id: line, runs: vec![pptx::Run { text: t.trim_start_matches('*').into(), bold, italic: false, link: None, look: None }], list, level: 0, picture: None }
            })
            .collect(),
        notes: notes.to_string(),
    });
    let slides: Vec<_> = all.collect();
    let order = Some(slides.iter().map(|s| s.id).collect());
    s.apply(pptx::Edit::Script { order, slides }, false, None, None)?;
    Ok(fs::write(out, s.bytes()?)?)
}

fn pictures(out: &str, files: [&str; 3], look: Option<&str>) -> Result<(), Box<dyn Error>> {
    let [photo, svg, png] = files.map(fs::read);
    let (photo, drawing) = (pptx::Media::new(photo?, None)?, pptx::Media::new(png?, Some(svg?))?);
    // Pictures as (P)hoto or (D)rawing after the lines.
    let slides: [(&str, &[&str]); 12] = [
        ("El mercado abre por la tarde", &["Propuesta de reforma para el mercado de Abastos"]),
        ("“Aquí no se queda nadie, porque no hay ni una sombra donde sentarse a comer”", &["Una vecina de la plaza, en octubre"]),
        ("La plaza a las tres", &["Ni una sombra desde la una", "Los puestos cierran a las dos", "P"]),
        ("El plano nuevo", &["Toldos en el lado sur", "D"]),
        ("Antes y después", &["Las mismas piedras", "P", "D"]),
        ("Tres esquinas", &["P", "D", "P", "Una por cada entrada"]),
        ("Cuatro momentos del día", &["P", "D", "P", "D"]),
        ("La plaza vista desde la torre", &["P"]),
        ("Cuánto cambia cada zona", &["Puestos abiertos por la tarde", "Zona\tHoy\tCon la reforma\tDiferencia", "Pescado\t12\t9\t-3", "Verdura y fruta\t18\t21\t+3", "Total\t30\t30\t0", "Recuento propio, octubre de 2026"]),
        ("Horario", &["Día\tMañana\tTarde", "Lunes a jueves\tDe siete a dos\tDe cinco a nueve", "Viernes\tDe siete a tres\tDe cinco a diez, con la plaza abierta hasta las doce", "Sábado\tDe ocho a tres\tCerrado"]),
        ("Dieciséis filas", &["Mes\tVisitas", "Enero\t1.200", "Febrero\t1.350", "Marzo\t1.500", "Abril\t1.610", "Mayo\t1.720", "Junio\t1.810", "Julio\t1.300", "Agosto\t900", "Septiembre\t1.640", "Octubre\t1.700", "Noviembre\t1.500", "Diciembre\t2.100", "Media\t1.500", "Máximo\t2.100", "Total\t19.930"]),
        ("Siete de cada diez", &["72 % de las visitas llegan antes de las doce", "Recuento propio"]),
    ];
    let mut s = pptx::Session::new("es-ES")?;
    let mut line = 0;
    let mut order = Vec::new();
    for (i, (title, lines)) in slides.iter().enumerate() {
        let id = 256 + i as u32;
        order.push(id);
        let text = |t: &str| vec![pptx::Run { text: t.into(), bold: false, italic: false, link: None, look: None }];
        let mut last = None;
        let mut written = Vec::new();
        for t in lines.iter().filter(|t| !matches!(**t, "P" | "D")) {
            line += 1;
            written.push(pptx::ScriptLine { id: line, runs: text(t), list: pptx::List::None, level: 0, picture: None });
        }
        s.apply(pptx::Edit::Script { order: Some(order.clone()), slides: vec![pptx::Written { id, title: text(title), lines: written.clone(), notes: String::new() }] }, false, None, None)?;
        let mut texts = written.iter();
        for t in *lines {
            if !matches!(*t, "P" | "D") {
                last = texts.next().map(|l| l.id);
                continue;
            }
            line += 1;
            let media = s.stash(if *t == "P" { photo.clone() } else { drawing.clone() });
            let (name, alt) = if *t == "P" { ("Plaza", "La plaza a las tres de la tarde") } else { ("Plano", "") };
            s.apply(pptx::Edit::Picture { slide: id, line, after: last, media, name: name.into(), alt: alt.into() }, false, None, None)?;
            last = Some(line);
        }
        // In the order they have above, also those before the first line.
        let (mut texts, mut shown) = (written.into_iter(), s.everything()?.slides[i].reading.lines.clone().into_iter().filter(|l| l.picture.is_some()));
        let all = lines.iter().filter_map(|t| if matches!(*t, "P" | "D") { shown.next() } else { texts.next() }).collect();
        s.apply(pptx::Edit::Script { order: None, slides: vec![pptx::Written { id, title: text(title), lines: all, notes: String::new() }] }, false, None, None)?;
    }
    if let Some(l) = look.and_then(|l| pptx::LOOKS.iter().find(|x| x.id == l)) {
        s.apply(pptx::Edit::Theme { theme: pptx::Theme { colors: l.colors.map(String::from).to_vec(), fonts: l.fonts.map(String::from) } }, false, None, None)?;
    }
    Ok(fs::write(out, s.bytes()?)?)
}

fn read(file: &str) -> Result<(), Box<dyn Error>> {
    let mut s = pptx::Session::open(fs::read(file)?)?;
    println!("script: {}", s.scripted());
    for v in s.everything()?.slides {
        let r = v.reading;
        let text = |runs: &[pptx::Run]| runs.iter().map(|r| if r.bold { format!("*{}*", r.text) } else { r.text.clone() }).collect::<String>();
        println!("{} {:?}{}{} {}", v.id, r.composition, if v.auto { " auto" } else { "" }, if r.by_hand { " by hand" } else { "" }, text(&r.title));
        for l in &r.lines {
            match r.pictures.iter().find(|p| l.picture.is_some() && p.line == Some(l.id)) {
                Some(p) => println!("  <{}{}{}>", p.name, if p.alt.is_empty() { "" } else { ": " }, p.alt),
                None => println!("  {:?} {} {}", l.list, l.level, text(&l.runs)),
            }
        }
        r.things.iter().for_each(|t| println!("  [{} {}]", t.kind, t.name));
        if !r.notes.is_empty() {
            println!("  > {}", r.notes.replace('\n', " / "));
        }
    }
    Ok(())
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
            println!("thing\t{}", t.says.replace(['\t', '\n'], " "));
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
