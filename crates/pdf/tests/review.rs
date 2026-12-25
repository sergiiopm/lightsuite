//! What an independent review broke, each finding of `docs/pdf/REVIEW.md` with the smallest file that shows it.

use lopdf::{Dictionary, Document, Object, ObjectId};
use pdf::compose::{compose, Pick};
use pdf::object::{array, get, key, open, sub, text, tree};
use pdf::reduce::{reduce, MEDIUM};
use pdf::{Error, Outcome};
use std::io::Write;

/// A file from the text of its objects. The first one is the catalog.
fn file(objects: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut out = b"%PDF-1.7\n".to_vec();
    let mut at = std::collections::BTreeMap::new();
    for (id, body) in objects {
        at.insert(*id, out.len());
        out.extend(format!("{id} 0 obj\n").bytes().chain(body.iter().copied()).chain(*b"\nendobj\n"));
    }
    let (start, size) = (out.len(), at.keys().max().unwrap() + 1);
    out.extend(format!("xref\n0 {size}\n0000000000 65535 f \n").bytes());
    for id in 1..size {
        out.extend(at.get(&id).map_or("0000000000 65535 f \n".into(), |at| format!("{at:010} 00000 n \n")).bytes());
    }
    out.extend(format!("trailer\n<</Size {size}/Root 1 0 R>>\nstartxref\n{start}\n%%EOF").bytes());
    out
}

fn text_of(id: u32, body: &str) -> (u32, Vec<u8>) {
    (id, body.as_bytes().to_vec())
}

fn stream(id: u32, entries: &str, data: &[u8]) -> (u32, Vec<u8>) {
    (id, [format!("<<{entries}/Length {}>>\nstream\n", data.len()).as_bytes(), data, b"\nendstream"].concat())
}

/// A file with `pages` pages, numbered from object 3 with `page` inside, and the catalog with `root` inside.
fn pages(pages: u32, root: &str, page: impl Fn(u32) -> String, more: Vec<(u32, Vec<u8>)>) -> Vec<u8> {
    let kids: String = (0..pages).map(|n| format!("{} 0 R ", 3 + n)).collect();
    let mut all = vec![
        text_of(1, &format!("<</Type/Catalog/Pages 2 0 R{root}>>")),
        text_of(2, &format!("<</Type/Pages/Count {pages}/Kids[{kids}]/MediaBox[0 0 300 300]>>")),
    ];
    all.extend((0..pages).map(|n| text_of(3 + n, &format!("<</Type/Page/Parent 2 0 R{}>>", page(n)))));
    all.extend(more);
    file(&all)
}

fn deflate(data: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder.write_all(data).unwrap();
    encoder.finish().unwrap()
}

fn load(bytes: &[u8]) -> Document {
    open(bytes, None).unwrap().doc
}

fn join(files: &[&[u8]]) -> pdf::Result<Outcome> {
    let docs: Vec<_> = files.iter().map(|f| open(f, None).unwrap()).collect();
    let picks: Vec<Pick> = docs.iter().enumerate().flat_map(|(i, d)| Pick::all(i, d.get_pages().len())).collect();
    compose(docs, &picks)
}

/// The pages given, from zero, of one file.
fn only(bytes: &[u8], pages: &[usize]) -> Outcome {
    let picks: Vec<Pick> = pages.iter().map(|&page| Pick { source: 0, page, turn: 0 }).collect();
    compose(vec![open(bytes, None).unwrap()], &picks).unwrap()
}

fn says(outcome: &Outcome, what: &str) -> bool {
    outcome.lost.iter().any(|l| l.contains(what)) || panic!("nothing about {what:?} in {:?}", outcome.lost)
}

// ---------------------------------------------------------------- pictures

const SIDE: usize = 900;

/// A colored picture as rows with their predictor, which needs `DecodeParms` to be read.
fn photo() -> Vec<u8> {
    let mut noise = 7u32;
    (0..SIDE * SIDE)
        .flat_map(|i| {
            noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12345);
            let (x, y, n) = (i % SIDE, i / SIDE, (noise >> 16) as usize % 9);
            [(x * 200 / SIDE + n) as u8, (y * 200 / SIDE + n) as u8, (120 + n) as u8]
        })
        .collect()
}

fn predicted(data: &[u8]) -> Vec<u8> {
    let row = |line: &[u8]| {
        let left = |i: usize| if i < 3 { 0 } else { line[i - 3] };
        std::iter::once(1).chain((0..line.len()).map(|i| line[i].wrapping_sub(left(i)))).collect::<Vec<u8>>()
    };
    data.chunks(SIDE * 3).flat_map(row).collect()
}

/// One picture that fills the page. `more` are other objects that it uses.
fn with_picture(entries: &str, data: &[u8], more: Vec<(u32, Vec<u8>)>) -> Vec<u8> {
    let size = if entries.contains("/Width") { String::new() } else { format!("/Width {SIDE}/Height {SIDE}") };
    let mut all =
        vec![stream(10, "", b"q 300 0 0 300 0 0 cm /I Do Q"), stream(11, &format!("/Type/XObject/Subtype/Image{size}{entries}"), data)];
    all.extend(more);
    pages(1, "", |_| "/Contents 10 0 R/Resources<</XObject<</I 11 0 R>>>>".into(), all)
}

fn picture(bytes: &[u8]) -> lopdf::Stream {
    let doc = load(bytes);
    let found = doc.objects.values().filter_map(|o| o.as_stream().ok()).find(|s| s.dict.has(b"Width"));
    found.unwrap().clone()
}

fn is_jpeg(s: &lopdf::Stream) -> bool {
    s.filters().is_ok_and(|f| f == [b"DCTDecode"])
}

/// Mean difference between the photograph and a JPEG with fewer pixels.
fn far_from_photo(jpeg: &lopdf::Stream) -> f64 {
    let mut decoder = zune_jpeg::JpegDecoder::new(zune_jpeg::zune_core::bytestream::ZCursor::new(&jpeg.content));
    let data = decoder.decode().unwrap();
    let (w, h) = decoder.dimensions().unwrap();
    let photo = photo();
    let far = |i: usize| {
        let (x, y) = (i / 3 % w * SIDE / w, i / 3 / w * SIDE / h);
        f64::from(data[i].abs_diff(photo[(y * SIDE + x) * 3 + i % 3]))
    };
    (0..data.len()).map(far).sum::<f64>() / data.len() as f64
}

#[test]
fn f01_a_picture_whose_settings_are_other_objects_is_read_right() {
    let data = deflate(&predicted(&photo()));
    let color = "/ColorSpace/DeviceRGB/BitsPerComponent 8";
    let ways = [
        ("direct", "/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 3/Columns 900>>".to_string()),
        ("settings", "/Filter/FlateDecode/DecodeParms 12 0 R".into()),
        ("one of them", "/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 13 0 R/Columns 14 0 R>>".into()),
        ("in lists", "/Filter[15 0 R]/DecodeParms[12 0 R]".into()),
        ("filter", "/Filter 15 0 R/DecodeParms 12 0 R".into()),
    ];
    for (name, way) in ways {
        let more = vec![
            text_of(12, "<</Predictor 15/Colors 13 0 R/Columns 14 0 R>>"),
            text_of(13, "3"),
            text_of(14, "900"),
            text_of(15, "/FlateDecode"),
        ];
        let made = picture(&reduce(&with_picture(&format!("{color}{way}"), &data, more), None, MEDIUM).unwrap().bytes);
        assert!(is_jpeg(&made), "{name}: left as it was");
        assert!(far_from_photo(&made) < 6.0, "{name}: {} away", far_from_photo(&made));
    }
}

#[test]
fn f01_a_picture_with_other_data_than_its_size_asks_for_stays() {
    let photo = photo();
    for data in [&photo[..photo.len() - 1], &[&photo[..], b"\n"].concat(), &predicted(&photo)] {
        let made =
            reduce(&with_picture("/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode", &deflate(data), vec![]), None, MEDIUM);
        assert!(!is_jpeg(&picture(&made.unwrap().bytes)));
    }
}
