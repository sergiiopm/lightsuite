//! Command line of the technical test. `pdf-spike help` lists what it does.

use pdf::child::{own_peak, Child, Lock, MEMORY};
use pdf::compose::{compose, Pick};
use pdf::object::Right;
use pdf::pdfium::Engine;
use pdf::{edit, object, protect, reduce, Error, Outcome, Result};
use std::path::{Path, PathBuf};
use std::time::Instant;

const HELP: &str = "pdf-spike <command>. Pages count from 1, as 1-3,7. Every command that opens takes --password <p>.
  info <in>                                  pages, signature, conformance, fields
  draw <in> <page> <scale> <out.png>
  text <in> <out.txt>                        pages end in a form feed
  find <in> <words>                          page and boxes of each hit
  save <in> <out>                            without changes
  join <out> <in> <in>...
  split <in> <out folder> <pages> <pages>... one file for each group
  delete <in> <out> <pages>
  order <in> <out> <pages>
  turn <in> <out> <pages> <degrees>          appended
  fill <in> <out> <field=value>...           appended
  highlight <in> <out> <words> [comment]     appended
  sign <in> <out> <page> <x> <y>             a drawn signature, appended
  reduce <in> <out> lossless|light|medium|strong|<size in KB>
  protect <in> <out> <new password>
  unprotect <in> <out>
  rescue <in> <out>                          PDFium writes again a file too damaged for the rest
  bench <in> <words> <runs>                  times, in process
  bench-child <in> <runs>                    times of the process apart
  isolate <in> [none|low|no-win32k] [MB] [ms]  draws page 1 apart with those limits, and says how it ended
  crash-child <in>                           breaks the child on purpose";

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "child") {
        std::process::exit(i32::from(pdf::child::serve(&args[1..]).is_err()));
    }
    let password = args.iter().position(|a| a == "--password").map(|at| {
        args.remove(at);
        if at < args.len() {
            args.remove(at)
        } else {
            String::new()
        }
    });
    if let Err(error) = run(&args, password.as_deref()) {
        eprintln!("ERROR {error}");
        std::process::exit(match error {
            Error::Password => 3,
            Error::Refused(_) => 4,
            Error::Limits(_) => 5,
            _ => 1,
        });
    }
}

fn library() -> PathBuf {
    let beside = std::env::current_exe().ok().and_then(|p| Some(p.parent()?.join("pdfium.dll")));
    std::env::var_os("PDFIUM_DLL").map(PathBuf::from).or(beside).unwrap_or_else(|| "pdfium.dll".into())
}

fn pages(text: &str, count: usize) -> Result<Vec<usize>> {
    let bad = || Error::Refused(format!("\"{text}\" is not a list of pages of a file with {count}"));
    let mut out = Vec::new();
    for part in text.split(',') {
        let (from, to) = part.split_once('-').unwrap_or((part, part));
        let number = |n: &str| if n == "z" { Ok(count) } else { n.parse::<usize>().map_err(|_| bad()) };
        let (from, to) = (number(from)?, number(to)?);
        if from == 0 || to > count || from > to {
            return Err(bad());
        }
        out.extend(from - 1..to);
    }
    Ok(out)
}

/// The bytes to work on. A file too damaged for lopdf goes first through PDFium, which repairs more.
fn load(path: &str, password: Option<&str>) -> Result<Vec<u8>> {
    let bytes = std::fs::read(path)?;
    match object::open(&bytes, password) {
        Err(Error::Damaged(why)) => {
            let rescued = Engine::load(&library())?.open(bytes, password)?.rescue()?;
            object::open(&rescued, password)?;
            println!("lost\tthe damaged file as it was: PDFium repaired it first ({why})");
            Ok(rescued)
        }
        _ => Ok(bytes),
    }
}

fn put(path: &str, outcome: Outcome) -> Result<()> {
    std::fs::write(path, outcome.bytes)?;
    outcome.lost.iter().for_each(|l| println!("lost\t{l}"));
    Ok(())
}

fn picks(pages: Vec<usize>) -> Vec<Pick> {
    pages.into_iter().map(|page| Pick { source: 0, page, turn: 0 }).collect()
}

fn run(args: &[String], password: Option<&str>) -> Result<()> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let read = |path: &str| std::fs::read(path).map_err(Error::from);
    match args[..] {
        ["info", input] => {
            let doc = object::open(&read(input)?, password)?;
            println!("pages\t{}\nsigned\t{:?}\nclaims\t{}", doc.get_pages().len(), edit::signed(&doc), object::claims(&doc).join(", "));
            let rights = [Right::Fill, Right::Note, Right::Pages, Right::Content, Right::All];
            println!("allows\t{:?}", rights.into_iter().filter(|&r| doc.allows(r).is_ok()).collect::<Vec<_>>());
            for f in edit::fields(&doc) {
                println!(
                    "field\t{}\t{:?}\t{}\t{}\t{}",
                    f.name,
                    f.kind,
                    if f.read_only { "read only" } else { "" },
                    f.value.replace('\n', "\\n"),
                    f.options.join("|")
                );
            }
        }
        ["draw", input, page, scale, output] => {
            let engine = Engine::load(&library())?;
            let reader = engine.open(read(input)?, password)?;
            let page = pages(page, reader.pages())?[0];
            std::fs::write(output, reader.draw(page, scale.parse().unwrap_or(1.0))?.png()?)?;
        }
        ["text", input, output] => {
            let engine = Engine::load(&library())?;
            let reader = engine.open(read(input)?, password)?;
            let mut out = String::new();
            for page in 0..reader.pages() {
                out += &reader.text(page).unwrap_or_default();
                out.push('\u{c}');
            }
            std::fs::write(output, out)?;
        }
        ["find", input, words] => {
            let engine = Engine::load(&library())?;
            let reader = engine.open(read(input)?, password)?;
            for page in 0..reader.pages() {
                for hit in reader.find(page, words)? {
                    println!("{}\t{}\t{:.1?}", hit.page + 1, hit.text, hit.rects);
                }
            }
        }
        ["save", input, output] => std::fs::write(output, read(input)?)?,
        ["join", output, ref inputs @ ..] if inputs.len() > 1 => {
            let mut sources = Vec::new();
            for input in inputs {
                sources.push(object::open(&load(input, password)?, password).or_else(|e| {
                    if password.is_some() {
                        object::open(&read(input)?, None)
                    } else {
                        Err(e)
                    }
                })?);
            }
            let all: Vec<Pick> = sources.iter().enumerate().flat_map(|(i, d)| Pick::all(i, d.get_pages().len())).collect();
            put(output, compose(sources, &all)?)?;
        }
        ["split", input, folder, ref groups @ ..] => {
            let doc = object::open(&load(input, password)?, password)?;
            std::fs::create_dir_all(folder)?;
            for (n, group) in groups.iter().enumerate() {
                let wanted = picks(pages(group, doc.get_pages().len())?);
                put(&format!("{folder}/{}.pdf", n + 1), compose(vec![doc.clone()], &wanted)?)?;
            }
        }
        ["delete", input, output, list] => {
            let doc = object::open(&load(input, password)?, password)?;
            let count = doc.get_pages().len();
            let out = pages(list, count)?;
            put(output, compose(vec![doc], &picks((0..count).filter(|p| !out.contains(p)).collect()))?)?;
        }
        ["order", input, output, list] => {
            let doc = object::open(&load(input, password)?, password)?;
            let wanted = picks(pages(list, doc.get_pages().len())?);
            put(output, compose(vec![doc], &wanted)?)?;
        }
        ["turn", input, output, list, degrees] => {
            let bytes = load(input, password)?;
            let count = object::open(&bytes, password)?.get_pages().len();
            put(output, edit::turn(&bytes, password, &pages(list, count)?, degrees.parse().unwrap_or(1))?)?;
        }
        ["fill", input, output, ref values @ ..] => {
            let values: Vec<(String, String)> =
                values.iter().filter_map(|v| v.split_once('=')).map(|(k, v)| (k.into(), v.into())).collect();
            put(output, edit::fill(&load(input, password)?, password, &values)?)?;
        }
        ["highlight", input, output, words, ref comment @ ..] => {
            let engine = Engine::load(&library())?;
            let bytes = load(input, password)?;
            let reader = engine.open(bytes.clone(), password)?;
            let mut marks = Vec::new();
            for page in 0..reader.pages() {
                marks.push((page, reader.find(page, words)?.into_iter().flat_map(|h| h.rects).collect()));
            }
            put(output, edit::highlight(&bytes, password, &marks, [1.0, 0.86, 0.2], comment.first().copied())?)?;
        }
        ["sign", input, output, page, x, y] => {
            let bytes = load(input, password)?;
            let page = pages(page, object::open(&bytes, password)?.get_pages().len())?[0];
            let at = |v: &str| v.parse::<f64>().unwrap_or(72.0);
            let (x, y) = (at(x), at(y));
            let loops: Vec<(f64, f64)> = (0..40)
                .map(|i| i as f64 / 4.0)
                .map(|t| (x + t * 9.0 + 6.0 * (t * 2.0).sin(), y + 14.0 * (t * 2.0).cos() * (1.0 - t / 14.0)))
                .collect();
            put(
                output,
                edit::ink(&bytes, password, page, &[loops, vec![(x - 4.0, y - 18.0), (x + 50.0, y - 15.0), (x + 98.0, y - 19.0)]], 1.4)?,
            )?;
        }
        ["reduce", input, output, level] => {
            let bytes = load(input, password)?;
            let level = match level {
                "lossless" => reduce::LOSSLESS,
                "light" => reduce::LIGHT,
                "medium" => reduce::MEDIUM,
                "strong" => reduce::STRONG,
                size => {
                    let target = size.parse::<usize>().map_err(|_| Error::Refused(format!("\"{size}\" is not a level or a size")))? * 1024;
                    let made = reduce::reduce_to(&bytes, password, target)?;
                    println!("reached\t{}\t{:?}", made.reached, made.level);
                    return put(output, made.outcome);
                }
            };
            put(output, reduce::reduce(&bytes, password, level)?)?;
        }
        ["protect", input, output, new] => put(output, protect::protect(&load(input, password)?, password, new)?)?,
        ["unprotect", input, output] => put(output, protect::unprotect(&load(input, password)?, password.unwrap_or(""))?)?,
        ["rescue", input, output] => {
            let engine = Engine::load(&library())?;
            let rescued = engine.open(read(input)?, password)?.rescue()?;
            std::fs::write(output, rescued)?;
        }
        ["bench", input, words, runs] => bench(input, words, runs.parse().unwrap_or(5), password)?,
        ["bench-child", input, runs] => bench_child(input, runs.parse().unwrap_or(5), password)?,
        ["isolate", input, ref rest @ ..] => {
            let lock = match rest.first() {
                Some(&"none") => Lock::None,
                Some(&"no-win32k") => Lock::NoWin32k,
                _ => Lock::Low,
            };
            let memory = rest.get(1).and_then(|m| m.parse::<usize>().ok()).map_or(MEMORY, |m| m << 20);
            let start = Instant::now();
            let ended = child(input, password, lock, memory).and_then(|mut child| {
                if let Some(ms) = rest.get(2).and_then(|m| m.parse().ok()) {
                    child.patience = std::time::Duration::from_millis(ms);
                }
                let bitmap = child.draw(0, 1.0)?;
                let ink = bitmap.pixels.as_chunks::<4>().0.iter().filter(|p| p[..3] != [255, 255, 255]).count();
                let text = child.text(0)?.chars().count();
                Ok(format!(
                    "drawn {}x{}, {ink} pixels with ink, {text} letters, child peak {} MB",
                    bitmap.width,
                    bitmap.height,
                    child.peak() >> 20
                ))
            });
            println!(
                "{}\t{} ms, parent alive, its peak {} MB",
                ended.unwrap_or_else(|e| e.to_string()),
                start.elapsed().as_millis(),
                own_peak() >> 20
            );
        }
        ["crash-child", input] => {
            for lock in [Lock::None, Lock::Low, Lock::NoWin32k] {
                let mut child = match child(input, password, lock, MEMORY) {
                    Ok(child) => child,
                    Err(error) => {
                        println!("{lock:?}: does not start: {error}");
                        continue;
                    }
                };
                let target = std::env::temp_dir().join("lightsuite-pdf").join("out").join("written-by-child.txt");
                println!("{lock:?}: {}", child.probe(&target)?);
                println!("  {}", child.crash().expect_err("it must fall"));
                println!("  parent alive; another child draws: {}", self::child(input, password, lock, MEMORY)?.draw(0, 1.0).is_ok());
            }
        }
        _ => {
            println!("{HELP}");
            return Err(Error::Refused("unknown command".into()));
        }
    }
    Ok(())
}

fn child(input: &str, password: Option<&str>, lock: Lock, memory: usize) -> Result<Child> {
    let program = std::env::current_exe()?;
    Child::open(&program, &library(), &std::fs::read(Path::new(input))?, password, lock, memory)
}

fn median(mut times: Vec<f64>) -> f64 {
    times.sort_by(f64::total_cmp);
    times[times.len() / 2]
}

fn timed<T>(runs: usize, mut work: impl FnMut() -> Result<T>) -> Result<f64> {
    let mut times = Vec::new();
    for _ in 0..runs.max(1) {
        let start = Instant::now();
        work()?;
        times.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    Ok(median(times))
}

fn bench(input: &str, words: &str, runs: usize, password: Option<&str>) -> Result<()> {
    let bytes = std::fs::read(input)?;
    let start = Instant::now();
    let engine = Engine::load(&library())?;
    println!("load library\t{:.1}", start.elapsed().as_secs_f64() * 1000.0);
    println!("open\t{:.1}", timed(runs, || engine.open(bytes.clone(), password))?);
    println!("open and first page\t{:.1}", timed(runs, || engine.open(bytes.clone(), password)?.draw(0, 1.0))?);
    let reader = engine.open(bytes.clone(), password)?;
    let step = (reader.pages() / 10).max(1);
    let some: Vec<usize> = (0..reader.pages()).step_by(step).take(10).collect();
    for scale in [1.0, 2.0] {
        let mut each = Vec::new();
        for &page in &some {
            each.push(timed(runs.min(3), || reader.draw(page, scale))?);
        }
        println!("page at {scale}x\t{:.1}", median(each));
    }
    let mut hits = 0;
    let search = timed(runs.min(3), || {
        hits = (0..reader.pages()).map(|p| reader.find(p, words).map_or(0, |h| h.len())).sum::<usize>();
        Ok(())
    })?;
    println!("search {} pages\t{search:.1}\nhits\t{hits}\npeak MB\t{}", reader.pages(), own_peak() >> 20);
    Ok(())
}

fn bench_child(input: &str, runs: usize, password: Option<&str>) -> Result<()> {
    println!("start, open\t{:.1}", timed(runs, || child(input, password, Lock::Low, MEMORY))?);
    println!("start, open and first page\t{:.1}", timed(runs, || child(input, password, Lock::Low, MEMORY)?.draw(0, 1.0))?);
    let bytes = std::fs::read(input)?;
    let mut apart = child(input, password, Lock::Low, MEMORY)?;
    let engine = Engine::load(&library())?;
    let here = engine.open(bytes, password)?;
    for scale in [1.0, 2.0] {
        println!("draw here {scale}x\t{:.1}", timed(runs, || here.draw(0, scale))?);
        println!("draw apart, shared memory {scale}x\t{:.1}", timed(runs, || apart.draw(0, scale))?);
        println!("draw apart, pipe {scale}x\t{:.1}", timed(runs, || apart.draw_by_pipe(0, scale))?);
    }
    // Several pages at once: as many children as workers, since PDFium has one thread.
    let count = here.pages().min(24);
    for workers in [1usize, 2, 4] {
        let mut children = (0..workers).map(|_| child(input, password, Lock::Low, MEMORY)).collect::<Result<Vec<_>>>()?;
        let time = timed(runs.min(3), || {
            std::thread::scope(|s| {
                for (w, child) in children.iter_mut().enumerate() {
                    s.spawn(move || (w..count).step_by(workers).for_each(|p| drop(child.draw(p, 2.0))));
                }
            });
            Ok(())
        })?;
        println!("{count} pages at 2x with {workers} processes\t{time:.1}");
    }
    Ok(())
}
