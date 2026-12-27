//! Command line of the technical test. `pdf-spike help` lists what it does.

use pdf::child::{own_peak, write, write_unchecked, Child, Lock, MEMORY};
use pdf::object::Right;
use pdf::pdfium::Engine;
use pdf::work::{pages, Work};
use pdf::{edit, object, Error, Outcome, Result};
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
  word <in> <out.docx>                       the text as a Word document that can be edited
  rescue <in> <out>                          PDFium writes again a file too damaged for the rest
  bench <in> <words> <runs>                  times, in process
  bench-child <in> <runs>                    times of the process apart
  bench-check <in> <runs>                    what comparing each result with the original adds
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

/// Changes a file in a process apart. `PDF_SPIKE_HERE` does it in this one, to look for a fault or measure.
fn change(words: &[&str], inputs: &[&str], password: Option<&str>, mut ready: impl FnMut(Outcome) -> Result<()>) -> Result<()> {
    let files = inputs.iter().map(std::fs::read).collect::<std::io::Result<_>>()?;
    let pdfium = library();
    let words = words.iter().map(|w| w.to_string()).collect();
    let work = Work { words, files, password: password.map(str::to_owned), pdfium: &pdfium };
    let ready = |outcome: Outcome| {
        outcome.lost.iter().for_each(|l| println!("lost\t{l}"));
        ready(outcome)
    };
    if std::env::var_os("PDF_SPIKE_HERE").is_some() {
        return work.run(ready);
    }
    write(&std::env::current_exe()?, work, ready)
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
                    f.options
                        .iter()
                        .map(|o| if o.text == o.code { o.code.clone() } else { format!("{}={}", o.code, o.text) })
                        .collect::<Vec<_>>()
                        .join("|")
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
            change(&["join"], inputs, password, |o| Ok(std::fs::write(output, o.bytes)?))?
        }
        ["split", input, folder, ref groups @ ..] => {
            std::fs::create_dir_all(folder)?;
            let mut n = 0;
            change(&[&["split"], groups].concat(), &[input], password, |o| {
                n += 1;
                Ok(std::fs::write(format!("{folder}/{n}.pdf"), o.bytes)?)
            })?;
        }
        ["delete" | "order" | "turn" | "fill" | "highlight" | "sign" | "reduce" | "protect" | "unprotect", input, output, ref rest @ ..] => {
            change(&[&args[..1], rest].concat(), &[input], password, |o| Ok(std::fs::write(output, o.bytes)?))?
        }
        ["word", input, output] => {
            let done = pdf::word::convert(&std::env::current_exe()?, &library(), &read(input)?, password, &mut |_| true)?;
            let done = done.ok_or_else(|| Error::Refused("stopped".into()))?;
            for loss in &done.lost {
                let pages: Vec<String> = loss.pages.iter().map(|p| (p + 1).to_string()).collect();
                println!("lost\t{:?}\t{}", loss.what, pages.join(","));
            }
            std::fs::write(output, done.bytes)?;
        }
        ["rescue", input, output] => {
            let engine = Engine::load(&library())?;
            let rescued = engine.open(read(input)?, password)?.rescue()?;
            std::fs::write(output, rescued)?;
        }
        ["bench", input, words, runs] => bench(input, words, runs.parse().unwrap_or(5), password)?,
        ["bench-child", input, runs] => bench_child(input, runs.parse().unwrap_or(5), password)?,
        ["bench-check", input, runs] => bench_check(input, runs.parse().unwrap_or(3), password)?,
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
                let work = std::env::var_os("PDFQA_WORK").map_or_else(|| std::env::temp_dir().join("lightsuite-pdf"), PathBuf::from);
                let target = work.join("out").join("written-by-child.txt");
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

fn bench_check(input: &str, runs: usize, password: Option<&str>) -> Result<()> {
    let (program, pdfium, files) = (std::env::current_exe()?, library(), [std::fs::read(input)?]);
    let work = |words: &[&str]| Work {
        words: words.iter().map(|w| w.to_string()).collect(),
        files: Vec::new(),
        password: password.map(str::to_owned),
        pdfium: &pdfium,
    };
    println!("operation\talone\tand compared (ms)");
    for words in [&["turn", "1", "90"][..], &["order", "1-z"], &["reduce", "lossless"]] {
        let alone = timed(runs, || write_unchecked(&program, work(words), &files, |_| Ok(())))?;
        let both = timed(runs, || write(&program, Work { files: files.to_vec(), ..work(words) }, |_| Ok(())))?;
        println!("{}\t{alone:.0}\t{both:.0}", words[0]);
    }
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
