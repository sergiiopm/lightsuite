//! What two sets of files from outside broke, each finding of `docs/pdf/REVIEW.md` with the smallest file that shows it.

use lopdf::{Document, Object, ObjectId};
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

// ---------------------------------------------------------------- names, fields and places

fn with_attachment(name: &str, content: &str) -> Vec<u8> {
    let root = format!("/Names<</EmbeddedFiles<</Names[{name} 10 0 R]>>>>");
    let more = vec![text_of(10, "<</Type/Filespec/F(factura.xml)/EF<</F 11 0 R>>>>"), stream(11, "/Type/EmbeddedFile", content.as_bytes())];
    pages(1, &root, |_| String::new(), more)
}

/// `factura.xml` in UTF-16.
const WIDE: &str = "<FEFF0066006100630074007500720061002E0078006D006C>";

#[test]
fn f02_two_attachments_with_one_name_in_two_encodings_stay() {
    let (a, b) = (with_attachment("(factura.xml)", "one"), with_attachment(WIDE, "two"));
    for files in [[&a[..], &b[..]], [&b, &a], [&a, &a], [&b, &b]] {
        let doc = load(&join(&files).unwrap().bytes);
        let catalog = doc.catalog().unwrap();
        let found = tree(&doc, sub(&doc, sub(&doc, catalog, b"Names").unwrap(), b"EmbeddedFiles"), b"Names");
        let names: std::collections::HashSet<String> = found.iter().map(|(k, _)| text(k.as_str().unwrap())).collect();
        assert_eq!((found.len(), names.len()), (2, 2), "{names:?}");
        let content = |v: &Object| {
            let file = sub(&doc, pdf::object::dict(&doc, v).unwrap(), b"EF").unwrap();
            key(&doc, file, b"F").as_stream().unwrap().get_plain_content().unwrap()
        };
        assert_eq!(
            found.iter().map(|(_, v)| content(v)).collect::<std::collections::HashSet<_>>().len(),
            if files[0] == files[1] { 1 } else { 2 }
        );
    }
}

fn with_field(name: &str, more: &str) -> Vec<u8> {
    let field = format!("<</Type/Annot/Subtype/Widget/FT/Tx/T{name}/Rect[10 10 200 30]/DA(/Helv 10 Tf 0 g)/P 3 0 R{more}>>");
    pages(1, "/AcroForm<</Fields[10 0 R]>>", |_| "/Annots[10 0 R]".into(), vec![text_of(10, &field)])
}

fn names(bytes: &[u8]) -> Vec<String> {
    pdf::edit::fields(&load(bytes)).into_iter().map(|f| f.name).collect()
}

#[test]
fn f09_two_fields_with_one_name_in_two_encodings_do_not_become_one() {
    let (a, b) = (with_field("(Nombre)", ""), with_field("<FEFF004E006F006D006200720065>", ""));
    let made = join(&[&a, &b]).unwrap();
    assert_eq!(names(&made.bytes), ["Nombre", "Nombre-2"]);
    says(&made, "the name of 1 form fields");
    assert_eq!(names(&join(&[&b, &a]).unwrap().bytes), ["Nombre", "Nombre-2"]);
}

#[test]
fn f04_a_place_to_sign_stays_and_a_signature_goes() {
    let place = "/Type/Annot/Subtype/Widget/FT/Sig/Rect[0 0 90 30]";
    let more = vec![
        text_of(20, &format!("<<{place}/T(empty)/P 3 0 R/Lock<</Type/SigFieldLock/Action/All>>>>")),
        text_of(21, &format!("<<{place}/T(signed)/P 3 0 R/V 22 0 R>>")),
        text_of(22, "<</Type/Sig/Filter/Adobe.PPKLite/ByteRange[0 1 2 3]/Contents<00>>>"),
        text_of(23, "<</FT/Sig/T(apart)/Kids[24 0 R]>>"),
        text_of(24, "<</Type/Annot/Subtype/Widget/Rect[0 0 90 30]/Parent 23 0 R/P 4 0 R>>"),
    ];
    let notes = |n| ["/Annots[20 0 R 21 0 R]", "/Annots[24 0 R]", ""][n as usize].to_string();
    let file = pages(3, "/AcroForm<</SigFlags 3/Fields[20 0 R 21 0 R 23 0 R]>>", notes, more);
    let made = only(&file, &[2, 1, 0]);
    assert_eq!(names(&made.bytes), ["empty", "apart"]);
    says(&made, "1 digital signatures");
    let doc = load(&made.bytes);
    let form = sub(&doc, doc.catalog().unwrap(), b"AcroForm").unwrap();
    assert_eq!(key(&doc, form, b"SigFlags").as_i64().unwrap(), 1);
    assert_eq!(names(&only(&file, &[0, 2]).bytes), ["empty"]);
    assert_eq!(names(&join(&[&with_field("(x)", ""), &file]).unwrap().bytes), ["x", "empty", "apart"]);
}

#[test]
fn f06_a_deep_tree_of_fields_does_not_end_the_program() {
    for deep in [300, 2_000, 20_000] {
        let chain = (10..10 + deep).map(|i| text_of(i, &format!("<</T(a)/Kids[{} 0 R]>>", i + 1))).collect();
        let file = pages(1, "/AcroForm<</Fields[10 0 R]>>", |_| String::new(), chain);
        let made = compose(vec![open(&file, None).unwrap()], &[Pick { source: 0, page: 0, turn: 0 }]);
        assert!(matches!(made, Err(Error::Refused(_))));
        assert!(matches!(join(&[&file, &file]), Err(Error::Refused(_))));
        let _ = pdf::edit::fields(&load(&file));
    }
}

#[test]
fn f06_fields_that_share_their_kids_or_loop_are_read_once() {
    // Each one has the next one twice, so counting ways instead of fields would never end.
    let shared = (10..110).map(|i| text_of(i, &format!("<</T(a)/FT/Tx/Kids[{0} 0 R {0} 0 R]>>", i + 1))).collect();
    let file = pages(1, "/AcroForm<</Fields[10 0 R]>>", |_| String::new(), shared);
    assert!(pdf::edit::fields(&load(&file)).len() < 100);
    let value = vec![text_of(10, "<</T(a)/FT/Ch/V 11 0 R/Opt 11 0 R>>"), text_of(11, "[(b) 11 0 R 11 0 R]")];
    let file = pages(1, "/AcroForm<</Fields[10 0 R]>>", |_| String::new(), value);
    assert_eq!(pdf::edit::fields(&load(&file))[0].value.trim(), "b");
}

#[test]
fn f22_many_equal_names_take_little_time() {
    let refs: String = (10..30_010).map(|i| format!("{i} 0 R ")).collect();
    let file = pages(
        1,
        &format!("/AcroForm<</Fields[{refs}]>>"),
        |_| String::new(),
        (10..30_010).map(|i| text_of(i, "<</FT/Tx/T(a)>>")).collect(),
    );
    let start = std::time::Instant::now();
    join(&[&file, &file]).unwrap();
    assert!(start.elapsed().as_secs() < 20, "{:?}", start.elapsed());
}

/// The page, counting from zero, to which each kind of place leads.
fn places(bytes: &[u8]) -> Vec<(&'static str, Option<usize>)> {
    let doc = load(bytes);
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let catalog = doc.catalog().unwrap();
    let to = |place: &Object| {
        let place = match get(&doc, place) {
            Object::Dictionary(d) => key(&doc, d, b"D"),
            other => other,
        };
        match place.as_array().ok()?.first()? {
            Object::Reference(id) => pages.iter().position(|p| p == id),
            Object::Integer(n) => panic!("still the number {n}"),
            _ => None,
        }
    };
    let mark = sub(&doc, sub(&doc, catalog, b"Outlines").unwrap(), b"First").unwrap();
    let note = pages.iter().flat_map(|p| array(&doc, doc.get_dictionary(*p).unwrap(), b"Annots")).next().unwrap();
    let named = tree(&doc, sub(&doc, sub(&doc, catalog, b"Names").unwrap(), b"Dests"), b"Names");
    vec![
        ("bookmark", to(key(&doc, mark, b"Dest"))),
        ("link", to(key(&doc, pdf::object::dict(&doc, note).unwrap(), b"A"))),
        ("name", to(&named[0].1)),
        ("old name", to(key(&doc, sub(&doc, catalog, b"Dests").unwrap(), b"old"))),
        ("opening", to(key(&doc, catalog, b"OpenAction"))),
    ]
}

#[test]
fn f10_a_place_said_with_a_page_number_follows_its_page() {
    let root = "/Outlines 20 0 R/OpenAction[2/Fit]/Names<</Dests<</Names[(new)<</D[2/Fit]>>]>>>>/Dests<</old 23 0 R>>";
    let more = vec![
        text_of(20, "<</First 21 0 R/Last 21 0 R/Count 1>>"),
        text_of(21, "<</Title(third)/Parent 20 0 R/Dest[2/XYZ 0 0 0]>>"),
        text_of(22, "<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/A<</S/GoTo/D 23 0 R>>>>"),
        text_of(23, "[2/Fit]"),
    ];
    let file = pages(4, root, |n| if n == 0 { "/Annots[22 0 R]".into() } else { String::new() }, more);
    assert!(places(&only(&file, &[0, 2, 3]).bytes).iter().all(|p| p.1 == Some(1)));
    assert!(places(&only(&file, &[2, 1, 0]).bytes).iter().all(|p| p.1 == Some(0)));
    let second = join(&[&pages(3, "", |_| String::new(), vec![]), &file]).unwrap();
    let to: Vec<_> = places(&second.bytes[..]).into_iter().filter(|p| p.0 != "opening").collect();
    assert!(to.iter().all(|p| p.1 == Some(5)), "{to:?}");
    let gone = only(&file, &[0, 1, 3]);
    says(&gone, "1 bookmarks that led to pages left out");
    says(&gone, "1 links that led to pages left out");
}

#[test]
fn f17_a_portfolio_joined_is_no_longer_one() {
    let folder = pages(1, "/Collection<</View/D>>", |_| String::new(), vec![]);
    let plain = pages(1, "", |_| String::new(), vec![]);
    for files in [[&folder[..], &plain[..]], [&plain, &folder]] {
        let made = join(&files).unwrap();
        assert!(!load(&made.bytes).catalog().unwrap().has(b"Collection"));
        says(&made, "portfolio");
    }
    assert!(load(&only(&folder, &[0]).bytes).catalog().unwrap().has(b"Collection"));
}

fn tagged(lang: &str, tag: &str) -> Vec<u8> {
    let more = vec![
        text_of(20, "<</Type/StructTreeRoot/K[21 0 R 22 0 R]/ParentTree<</Nums[]>>>>"),
        text_of(21, "<</S/P/P 20 0 R/Pg 3 0 R/K 0>>"),
        text_of(22, tag),
    ];
    pages(2, &format!("{lang}/MarkInfo<</Marked true>>/StructTreeRoot 20 0 R"), |_| String::new(), more)
}

#[test]
fn f19_the_language_of_the_second_file_goes_with_its_tags() {
    let spanish = tagged("/Lang(es-ES)", "<</S/P/P 20 0 R/Pg 4 0 R/K 0/Lang(fr)>>");
    let languages = |bytes: &[u8]| {
        let doc = load(bytes);
        let root = sub(&doc, doc.catalog().unwrap(), b"StructTreeRoot").unwrap();
        let of = |t: &Object| key(&doc, pdf::object::dict(&doc, t).unwrap(), b"Lang").as_str().map(text).unwrap_or_default();
        array(&doc, root, b"K").iter().map(of).collect::<Vec<_>>()
    };
    let english = tagged("/Lang(en)", "<</S/P/P 20 0 R/Pg 4 0 R/K 0>>");
    assert_eq!(languages(&join(&[&english, &spanish]).unwrap().bytes), ["", "", "es-ES", "fr"]);
    assert_eq!(languages(&join(&[&pages(1, "/Lang(en)", |_| String::new(), vec![]), &spanish]).unwrap().bytes), ["es-ES", "fr"]);
    says(&join(&[&english, &pages(1, "/Lang(es)", |_| String::new(), vec![])]).unwrap(), "language");
    // The tree written inside the catalog, and not as an object of its own.
    let inside = pages(1, "/Lang(de)/StructTreeRoot<</K[21 0 R]>>", |_| String::new(), vec![text_of(21, "<</S/P/Pg 4 0 R/K 0>>")]);
    assert_eq!(languages(&join(&[&english, &inside]).unwrap().bytes), ["", "", "de"]);
}

#[test]
fn f20_the_words_of_a_picture_go_with_its_page() {
    for tag in ["<</S/Figure/P 20 0 R/Pg 4 0 R/Alt(secret)>>", "<</S/Figure/P 20 0 R/Pg 4 0 R/K[]/Alt(secret)>>"] {
        let file = tagged("", tag);
        let has = |bytes: &[u8]| load(bytes).objects.values().any(|o| o.as_dict().is_ok_and(|d| d.has(b"Alt")));
        assert!(has(&only(&file, &[1, 0]).bytes) && has(&only(&file, &[1]).bytes) && !has(&only(&file, &[0]).bytes));
    }
}

#[test]
fn f21_the_notes_of_a_repeated_page_speak_of_each_other() {
    let more = vec![
        text_of(20, "<</Type/Annot/Subtype/Text/Rect[0 0 9 9]/Contents(note)/Popup 21 0 R>>"),
        text_of(21, "<</Type/Annot/Subtype/Popup/Rect[0 0 9 9]/Parent 20 0 R>>"),
        text_of(22, "<</Type/Annot/Subtype/Text/Rect[0 0 9 9]/Contents(reply)/IRT 20 0 R>>"),
    ];
    let doc = load(&only(&pages(1, "", |_| "/Annots[20 0 R 21 0 R 22 0 R]".into(), more), &[0, 0]).bytes);
    for page in doc.get_pages().into_values() {
        let own = array(&doc, doc.get_dictionary(page).unwrap(), b"Annots").to_vec();
        let of = |i: usize, name: &[u8]| doc.get_dictionary(own[i].as_reference().unwrap()).unwrap().get(name).unwrap().clone();
        assert_eq!((of(0, b"Popup"), of(1, b"Parent"), of(2, b"IRT")), (own[1].clone(), own[0].clone(), own[0].clone()));
    }
}

// ---------------------------------------------------------------- filling in

/// What the box of the only field draws, and its value.
fn filled(bytes: &[u8]) -> (String, Object) {
    let doc = load(bytes);
    let field = doc.objects.values().filter_map(|o| o.as_dict().ok()).find(|d| d.has(b"FT")).unwrap();
    let look = key(&doc, sub(&doc, field, b"AP").unwrap(), b"N").as_stream().unwrap().get_plain_content().unwrap();
    (String::from_utf8_lossy(&look).into_owned(), key(&doc, field, b"V").clone())
}

fn put(bytes: &[u8], value: &str) -> pdf::Result<Outcome> {
    pdf::edit::fill(bytes, None, &[("list".into(), value.into())])
}

#[test]
fn f05_a_list_keeps_the_code_and_shows_the_text() {
    let list =
        |flags: i64| with_field("(list)", &format!("/Ff {flags}/Opt[[(CA)(Capellen)][(CL)(Clervaux)][(DI)(Diekirch)]]")).replace_tx();
    let made = put(&list(1 << 17), "CL").unwrap();
    let (look, value) = filled(&made.bytes);
    assert!(look.contains("(Clervaux) Tj") && !look.contains("CL)") && !look.contains("Capellen"), "{look}");
    assert_eq!(text(value.as_str().unwrap()), "CL");
    let options = pdf::edit::fields(&load(&made.bytes)).remove(0).options;
    assert_eq!((options[1].code.as_str(), options[1].text.as_str()), ("CL", "Clervaux"));
    assert!(matches!(put(&list(1 << 17), "XX"), Err(Error::Refused(_))));

    // A list box shows the others too, and marks the one chosen.
    let (look, value) = filled(&put(&list(0), "DI").unwrap().bytes);
    assert_eq!(text(value.as_str().unwrap()), "DI");
    assert!(look.contains("(Diekirch) Tj") && look.matches(" re f").count() == 1, "{look}");
    let (look, value) = filled(&put(&list(1 << 21), "CA\nDI").unwrap().bytes);
    assert_eq!((value.as_array().unwrap().len(), look.matches(" re f").count()), (2, 2), "{look}");
}

trait AsList {
    fn replace_tx(self) -> Self;
}

impl AsList for Vec<u8> {
    /// The same file with a list instead of a text, tall enough for two lines.
    fn replace_tx(self) -> Self {
        let text = String::from_utf8(self).unwrap().replace("/FT/Tx/T(list)/Rect[10 10 200 30]", "/FT/Ch/T(list)/Rect[10 10 200 35]");
        text.into_bytes()
    }
}

#[test]
fn f11_scripts_that_format_and_check_are_announced() {
    let plain = with_field("(list)", "");
    assert!(put(&plain, "1234.5").unwrap().lost.is_empty());
    for script in ["F", "K", "V"] {
        let made =
            put(&with_field("(list)", &format!("/AA<</{script}<</S/JavaScript/JS(AFNumber_Format(2,0,0,0,\"\",false);)>>>>")), "1234.5");
        says(&made.unwrap(), "the scripts that give form to \"list\"");
    }
}

#[test]
fn f12_a_field_that_a_signature_closed_is_not_filled_in() {
    let file = |rule: &str, lock: &str| {
        let field = |name: &str| format!("<</Type/Annot/Subtype/Widget/FT/Tx/T({name})/Rect[10 10 200 30]/DA(/Helv 10 Tf 0 g)/P 3 0 R>>");
        let more = vec![
            text_of(10, &field("list")),
            text_of(11, &field("other")),
            text_of(12, &format!("<</Type/Annot/Subtype/Widget/FT/Sig/T(sig)/Rect[0 0 9 9]/V 13 0 R{lock}>>")),
            text_of(
                13,
                &format!(
                    "<</Type/Sig/ByteRange[0 1 2 3]/Contents<00>/Reference[<</TransformMethod/FieldMDP/TransformParams<<{rule}>>>>]>>"
                ),
            ),
        ];
        pages(1, "/AcroForm<</SigFlags 3/Fields[10 0 R 11 0 R 12 0 R]>>", |_| "/Annots[10 0 R 11 0 R 12 0 R]".into(), more)
    };
    for (rule, lock, shut) in [
        ("/Action/All", "", true),
        ("/Action/Include/Fields[(list)]", "", true),
        ("/Action/Include/Fields[(other)]", "", false),
        ("/Action/Exclude/Fields[(list)]", "", false),
        ("/Action/Exclude/Fields[(other)]", "", true),
        ("", "/Lock<</Action/Include/Fields[(list)]>>", true),
        ("", "/Lock<</Action/Include/Fields[(other)]/P 1>>", true),
    ] {
        let made = put(&file(rule, lock), "x");
        assert_eq!(matches!(made, Err(Error::Refused(_))), shut, "{rule} {lock}");
    }
}

// ---------------------------------------------------------------- what reducing keeps

fn width_and_height(bytes: &[u8]) -> (i64, i64) {
    let made = picture(bytes);
    (made.dict.get(b"Width").unwrap().as_i64().unwrap(), made.dict.get(b"Height").unwrap().as_i64().unwrap())
}

#[test]
fn f13_a_scan_of_a_page_keeps_more_than_a_photograph_in_it() {
    // 900 pixels in 216 points are 300 for each inch.
    let file = with_picture("/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode", &deflate(&photo()), vec![]);
    let shown = |side: u32, page: u32| {
        let content = format!("q {side} 0 0 {side} 0 0 cm /I Do Q");
        let file = replace(&file, b"q 300 0 0 300 0 0 cm /I Do Q", format!("{content:<28}").as_bytes());
        let file = replace(&file, b"[0 0 300 300]", format!("[0 0 {page} {page}]").as_bytes());
        width_and_height(&reduce(&file, None, MEDIUM).unwrap().bytes).0
    };
    assert_eq!((shown(216, 216), shown(216, 999)), (600, 450));
}

/// Changes a text by another of the same length.
fn replace(bytes: &[u8], old: &[u8], new: &[u8]) -> Vec<u8> {
    assert_eq!(old.len(), new.len());
    let at = bytes.windows(old.len()).position(|w| w == old).unwrap();
    [&bytes[..at], new, &bytes[at + old.len()..]].concat()
}

/// A picture in black and white, shown at 300 points, with what `ink` says of each point.
fn drawn(w: usize, h: usize, ink: impl Fn(usize, usize) -> bool) -> Vec<u8> {
    let mut data = vec![0xFFu8; w.div_ceil(8) * h];
    for (x, y) in (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).filter(|&(x, y)| ink(x, y)) {
        data[y * w.div_ceil(8) + x / 8] &= !(0x80 >> (x % 8));
    }
    with_picture(&format!("/Width {w}/Height {h}/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/FlateDecode"), &deflate(&data), vec![])
}

#[test]
fn f14_a_fax_keeps_its_lines_and_a_gray_of_dots_its_dots() {
    // 600 by 300 for each inch, with thick strokes here and there. The lines are as many as before.
    let word = |x: usize, y: usize| (x / 30 * 7919 + y / 30 * 104_729) % 97 < 40;
    let fax = drawn(2500, 1250, |x, y| word(x, y) && x % 30 < 14 && y % 15 < 9);
    assert_eq!(width_and_height(&reduce(&fax, None, MEDIUM).unwrap().bytes), (1250, 1250));
    let dots = drawn(2500, 2500, |x, y| (x + y) % 2 == 0 && x > 500 && y > 500);
    assert_eq!(width_and_height(&reduce(&dots, None, MEDIUM).unwrap().bytes), (2500, 2500));
    let strokes = drawn(2500, 2500, |x, y| word(x, y) && x % 30 < 14 && y % 30 < 18);
    assert_eq!(width_and_height(&reduce(&strokes, None, MEDIUM).unwrap().bytes), (1250, 1250));
}

#[test]
fn f15_a_jpeg_that_means_other_colors_stays() {
    let mut jpeg = Vec::new();
    let encoder = jpeg_encoder::Encoder::new(&mut jpeg, 97);
    encoder.encode(&photo(), SIDE as u16, SIDE as u16, jpeg_encoder::ColorType::Rgb).unwrap();
    // Without the mark that says how its colors are kept, so that the setting of the PDF counts.
    let jfif = jpeg.windows(4).position(|w| w == b"JFIF").unwrap() - 4;
    let size = 2 + u16::from_be_bytes([jpeg[jfif + 2], jpeg[jfif + 3]]) as usize;
    jpeg.drain(jfif..jfif + size);
    let mut gray = Vec::new();
    let shades: Vec<u8> = photo().iter().step_by(3).copied().collect();
    jpeg_encoder::Encoder::new(&mut gray, 97).encode(&shades, SIDE as u16, SIDE as u16, jpeg_encoder::ColorType::Luma).unwrap();
    let palette: String = (0..256).map(|i| format!("{i:02X}{:02X}10", 255 - i)).collect();
    let rgb = "/Filter/DCTDecode/BitsPerComponent 8/ColorSpace/DeviceRGB";
    for (entries, data, changes) in [
        (rgb.to_string(), &jpeg, true),
        (format!("{rgb}/DecodeParms<</ColorTransform 1>>"), &jpeg, true),
        (format!("{rgb}/DecodeParms<</ColorTransform 0>>"), &jpeg, false),
        (format!("/Filter/DCTDecode/BitsPerComponent 8/ColorSpace[/Indexed/DeviceRGB 255<{palette}>]"), &gray, false),
        ("/Filter/DCTDecode/BitsPerComponent 8/ColorSpace/DeviceGray".to_string(), &gray, true),
    ] {
        let made = picture(&reduce(&with_picture(&entries, data, vec![]), None, MEDIUM).unwrap().bytes);
        assert_eq!(made.content != *data, changes, "{}", &entries[..60.min(entries.len())]);
    }
}

// ---------------------------------------------------------------- the second set of new files

/// Where the links of each page go: the address, or the number of the page counted from zero.
fn links(bytes: &[u8]) -> Vec<Vec<String>> {
    let doc = load(bytes);
    let all: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let goes = |note: &Object| {
        let Some(d) = pdf::object::dict(&doc, note) else { return "GONE".to_string() };
        if let Some(address) = sub(&doc, d, b"A").and_then(|a| key(&doc, a, b"URI").as_str().ok()) {
            return text(address);
        }
        match array(&doc, d, b"Dest").first() {
            Some(Object::Reference(id)) => all.iter().position(|p| p == id).map_or("GONE".into(), |n| n.to_string()),
            Some(Object::Null) | None => "nowhere".into(),
            Some(other) => format!("{other:?}"),
        }
    };
    all.iter().map(|&p| array(&doc, doc.get_dictionary(p).unwrap(), b"Annots").iter().map(goes).collect()).collect()
}

/// Three pages with their links written inside, and not as objects of their own.
fn linked(name: &str, count: u32, root: &str) -> Vec<u8> {
    let link = |n: u32, i: u32| format!("<</Subtype/Link/Rect[0 {i} 9 9]/A<</S/URI/URI({name}{n}.{i})>>>>");
    pages(3, root, |n| format!("/Annots[{}]", (0..count).map(|i| link(n, i)).collect::<String>()), vec![])
}

#[test]
fn a_links_written_inside_their_page_stay_with_it() {
    for count in [1, 2, 5] {
        for root in ["", "/StructTreeRoot<</K[<</S/P/Pg 3 0 R/K 0>>]>>"] {
            let (one, two) = (linked("a", count, root), linked("b", count, root));
            let (a, b) = (links(&one), links(&two));
            assert_eq!(a[2].len(), count as usize);
            assert_eq!(links(&only(&one, &[2, 1, 0]).bytes), [a[2].clone(), a[1].clone(), a[0].clone()]);
            assert_eq!(links(&only(&one, &[1, 2]).bytes), a[1..]);
            assert_eq!(links(&only(&one, &[0, 1, 0]).bytes), [a[0].clone(), a[1].clone(), a[0].clone()]);
            assert_eq!(links(&join(&[&one, &two, &one]).unwrap().bytes), [a.clone(), b, a].concat());
        }
    }
}

#[test]
fn b_a_protected_file_says_its_identity_without_references() {
    let shapes = [
        ("20 0 R", vec![text_of(20, "[<0102><0304>]")], true),
        ("[20 0 R 21 0 R]", vec![text_of(20, "<0102>"), text_of(21, "<0304>")], true),
        ("[<0102><0304>]", vec![], true),
        ("20 0 R", vec![], false),
        ("(no)", vec![], false),
        ("[5]", vec![], false),
    ];
    for (id, more, kept) in shapes {
        let plain =
            String::from_utf8(pages(1, "", |_| String::new(), more)).unwrap().replace("/Root 1 0 R", &format!("/Root 1 0 R/ID {id}"));
        let made = pdf::protect::protect(plain.as_bytes(), None, "x").unwrap().bytes;
        let doc = open(&made, Some("x")).unwrap().doc;
        let parts: Vec<&[u8]> = doc.trailer.get(b"ID").unwrap().as_array().unwrap().iter().map(|p| p.as_str().unwrap()).collect();
        assert_eq!(parts.len(), 2, "{id}");
        assert_eq!(parts == [&[1, 2][..], &[3, 4]], kept, "{id}");
        assert!(parts.iter().all(|p| !p.is_empty()));
    }
}

#[test]
fn c_every_field_with_the_name_takes_the_value() {
    let field =
        |id, y, extra: &str| text_of(id, &format!("<</Subtype/Widget/FT/Tx/T(a)/V(old)/Rect[0 {y} 99 {}]/DA(/F 9 Tf){extra}>>", y + 20));
    let file = pages(
        1,
        "/AcroForm<</Fields[10 0 R 11 0 R 12 0 R]>>",
        |_| "/Annots[10 0 R 11 0 R 12 0 R]".into(),
        vec![field(10, 0, ""), field(11, 30, ""), field(12, 60, "/Ff 1")],
    );
    let made = pdf::edit::fill(&file, None, &[("a".to_string(), "new".to_string())]).unwrap();
    let doc = load(&made.bytes);
    for id in 10..13 {
        let d = doc.get_dictionary((id, 0)).unwrap();
        assert_eq!(text(key(&doc, d, b"V").as_str().unwrap()), "new");
        let look = get(&doc, sub(&doc, d, b"AP").unwrap().get(b"N").unwrap()).as_stream().unwrap();
        assert!(String::from_utf8_lossy(&look.content).contains("(new) Tj"));
    }
    // Joined after another file they are still one, with the same new name if theirs was taken.
    let names = |files: &[&[u8]]| {
        let made = join(files).unwrap().bytes;
        pdf::edit::fields(&load(&made)).into_iter().map(|f| f.name).collect::<Vec<_>>()
    };
    assert_eq!(names(&[&pages(1, "", |_| String::new(), vec![]), &file]), ["a", "a", "a"]);
    assert_eq!(names(&[&file, &file]), ["a", "a", "a", "a-2", "a-2", "a-2"]);
    // Buttons that make one group although nobody hangs them from one field: each has a state of its own.
    let button =
        |id, state| text_of(id, &format!("<</Subtype/Widget/FT/Btn/Ff 32768/T(b)/AS/Off/AP<</N<</{state} 20 0 R/Off 20 0 R>>>>>>"));
    let file = pages(
        1,
        "/AcroForm<</Fields[10 0 R 11 0 R]>>",
        |_| "/Annots[10 0 R 11 0 R]".into(),
        vec![button(10, "One"), button(11, "Two"), stream(20, "", b"")],
    );
    let doc = load(&pdf::edit::fill(&file, None, &[("b".to_string(), "Two".to_string())]).unwrap().bytes);
    let states = [10, 11].map(|id| text(key(&doc, doc.get_dictionary((id, 0)).unwrap(), b"AS").as_name().unwrap()));
    assert_eq!(states, ["Off", "Two"]);
}

#[test]
fn d_a_page_shown_twice_changes_only_where_it_is_touched() {
    let stroke = [vec![(10.0, 10.0), (50.0, 50.0)]];
    let one = |kids: &str, more| {
        let file = pages(2, "", |n| if n == 0 { "/Annots 20 0 R".into() } else { "/Annots 20 0 R/Rotate 90".into() }, more);
        replace(&file, b"/Kids[3 0 R 4 0 R ]", format!("/Kids[{kids:<12}]").as_bytes())
    };
    // The same page twice; a branch of the tree twice; and two pages with one list of notes.
    let shapes = [
        (one("3 0 R 3 0 R", vec![text_of(20, "[]")]), 2),
        (one("9 0 R 9 0 R", vec![text_of(9, "<</Type/Pages/Parent 2 0 R/Count 2/Kids[3 0 R 4 0 R]>>"), text_of(20, "[]")]), 4),
        (one("3 0 R 4 0 R", vec![text_of(20, "[]")]), 2),
    ];
    for (file, count) in shapes {
        let look = |bytes: &[u8]| -> Vec<(i64, usize)> {
            let doc = load(bytes);
            let page = |id: ObjectId| {
                let turned = pdf::object::inherited(&doc, id, b"Rotate").and_then(|r| r.as_i64().ok()).unwrap_or(0);
                (turned, array(&doc, doc.get_dictionary(id).unwrap(), b"Annots").len())
            };
            doc.get_pages().into_values().map(page).collect()
        };
        let before = look(&file);
        assert_eq!(before.len(), count);
        for at in 0..count {
            let mut want = before.clone();
            want[at].0 += 90;
            assert_eq!(look(&pdf::edit::turn(&file, None, &[at], 90).unwrap().bytes), want);
            let mut want = before.clone();
            want[at].1 += 1;
            assert_eq!(look(&pdf::edit::ink(&file, None, at, &stroke, 1.0).unwrap().bytes), want);
        }
        let all: Vec<usize> = (0..count).collect();
        let want: Vec<_> = before.iter().map(|p| (p.0 + 90, p.1)).collect();
        assert_eq!(look(&pdf::edit::turn(&file, None, &all, 90).unwrap().bytes), want);
    }
}

#[test]
fn f_a_page_number_that_does_not_exist_leads_nowhere() {
    let file = pages(
        2,
        "",
        |n| format!("/Annots[<</Subtype/Link/Dest[{} /Fit]>><</Subtype/Link/Dest[-1 /Fit]>><</Subtype/Link/Dest[1]>>]", 1 + n),
        vec![],
    );
    let want = [["1", "nowhere", "1"], ["nowhere", "nowhere", "1"]];
    let other = pages(3, "", |_| String::new(), vec![]);
    assert_eq!(links(&join(&[&file, &other]).unwrap().bytes)[..2], want);
    assert_eq!(links(&only(&file, &[0, 1]).bytes), want);
}

// ---------------------------------------------------------------- the third set of new files

/// Spoils the checksum at the end of every stream of zlib, as some printers write it. Nobody but lopdf looks at it.
fn wrong_checksums(bytes: &[u8]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    let (mut from, mut spoiled) = (0, 0);
    while let Some(at) = pdf::object::find(&bytes[from..], b"stream").map(|at| from + at) {
        from = at + 6;
        if bytes[..at].ends_with(b"end") {
            continue;
        }
        let start = from + bytes[from..].iter().take_while(|b| b"\r\n".contains(b)).count();
        if let Ok((content, size)) = pdf::unpack::zlib(&bytes[start..], 1 << 28) {
            if content.whole && size > 2 && bytes[start] & 15 == 8 {
                out[start + size + 3] ^= 0x55;
                spoiled += 1;
            }
        }
    }
    assert!(spoiled > 0);
    out
}

/// Something of more than 32 KB to write on a page, that does not pack to nothing.
fn long_page(page: u32) -> Vec<u8> {
    let mut noise = page + 1;
    let mut line = |n: u32| {
        noise = noise.wrapping_mul(1664525).wrapping_add(1013904223);
        format!("BT /F1 9 Tf {} {} Td (page {page} line {n} {:x}) Tj ET\n", noise % 300, noise / 7 % 300, noise)
    };
    (0..2000).flat_map(|n| line(n).into_bytes()).collect()
}

fn long_file() -> Vec<u8> {
    let contents = (0..3).map(|n| stream(20 + n, "/Filter/FlateDecode", &deflate(&long_page(n)))).collect();
    pages(3, "", |n| format!("/Contents {} 0 R", 20 + n), contents)
}

fn page_contents(bytes: &[u8]) -> Vec<Vec<u8>> {
    let doc = load(bytes);
    doc.get_pages().into_values().map(|page| pdf::unpack::page_content(&doc, page, 1 << 28)).collect()
}

#[test]
fn g_a_wrong_checksum_does_not_cut_the_pages() {
    let bytes = wrong_checksums(&long_file());
    let expected: Vec<Vec<u8>> = (0..3).map(|n| [long_page(n), b"\n".to_vec()].concat()).collect();
    for level in [pdf::reduce::LOSSLESS, MEDIUM] {
        let reduced = reduce(&bytes, None, level).unwrap();
        assert!(reduced.bytes.len() < bytes.len(), "nothing was packed again, so nothing was proved");
        assert!(page_contents(&reduced.bytes) == expected);
        // And whoever does look at the checksum finds a good one.
        let doc = load(&reduced.bytes);
        for page in doc.get_pages().into_values() {
            assert!(doc.get_page_content(page).len() > 60_000);
        }
    }
}

#[test]
fn g_what_cannot_be_read_to_its_end_stays_as_it_came() {
    let whole = deflate(&long_page(0));
    let cut = &whole[..whole.len() * 2 / 3];
    let bytes = pages(1, "", |_| "/Contents 20 0 R".into(), vec![stream(20, "/Filter/FlateDecode", cut), stream(21, "", &[b' '; 9000])]);
    let bytes = [&bytes[..], b"%", &[b' '; 9000]].concat();
    let reduced = reduce(&bytes, None, MEDIUM).unwrap();
    assert!(reduced.bytes.len() < bytes.len());
    let doc = load(&reduced.bytes);
    let page = doc.get_pages()[&1];
    let content = doc.get_object(doc.get_page_contents(page)[0]).unwrap().as_stream().unwrap();
    assert!(content.content == cut);
}

#[test]
fn g_a_wrong_checksum_does_not_lose_objects() {
    // Written again, so the objects and the index go in packs.
    let notes: String = (0..900).map(|n| format!("{} 0 R ", 100 + n)).collect();
    let more = (0..900)
        .map(|n| text_of(100 + n, &format!("<</Type/Annot/Subtype/Text/Rect[0 0 9 9]/Contents(note {n} {:x})>>", n * 7919 % 65521)))
        .collect();
    let packed = only(&pages(2, "", |n| if n == 0 { format!("/Annots[{notes}]") } else { String::new() }, more), &[0, 1]).bytes;
    assert!(pdf::object::find(&packed, b"ObjStm").is_some());
    let spoiled = wrong_checksums(&packed);
    let again = only(&spoiled, &[0, 1]).bytes;
    let doc = load(&again);
    let page = doc.get_dictionary(doc.get_pages()[&1]).unwrap();
    let texts = array(&doc, page, b"Annots").iter().filter(|n| pdf::object::dict(&doc, n).is_some_and(|d| d.has(b"Contents"))).count();
    assert_eq!(texts, 900);
}

#[test]
fn h_a_damaged_line_of_the_index_leaves_no_gap_in_the_pages() {
    let mut bytes = long_file();
    // The line of the second page: a letter that is not one, as when a file goes through a program for text.
    let line = pdf::object::find(&bytes, b"xref").unwrap() + b"xref\n0 23\n".len() + 20 * 4;
    bytes[line + 17] = 0xEF;
    let gaps = |doc: &Document| {
        let root = doc.catalog().unwrap();
        array(doc, sub(doc, root, b"Pages").unwrap(), b"Kids").iter().filter(|k| pdf::object::dict(doc, k).is_none()).count()
    };
    let result = only(&bytes, &[0, 1, 2]);
    assert_eq!((page_contents(&result.bytes).len(), gaps(&load(&result.bytes))), (3, 0));
    let deleted = only(&bytes, &[1, 2]);
    assert!(page_contents(&deleted.bytes)[0].starts_with(&long_page(1)));
    // One that is nowhere cannot be made up. It is for PDFium to repair, or for nobody.
    let gone = pages(2, "", |_| String::new(), vec![]);
    let gone = String::from_utf8(gone).unwrap().replace("/Kids[3 0 R 4 0 R ]", "/Kids[3 0 R 9 0 R ]").into_bytes();
    assert!(matches!(open(&gone, None), Err(Error::Damaged(_))));
}

#[test]
fn i_settings_without_a_filter_do_not_start_to_count() {
    let look: Vec<u8> = (0..120 * 90u32).flat_map(|n| [(n % 7 * 30) as u8, (n / 120) as u8, 9]).collect();
    let picture = "/Type/XObject/Subtype/Image/Width 120/Height 90/ColorSpace/DeviceRGB/BitsPerComponent 8";
    let settings = "/DecodeParms<</Predictor 15/Colors 3/Columns 120>>/DP<</Predictor 15/Colors 3/Columns 120>>";
    let bytes = pages(
        1,
        "",
        |_| "/Resources<</XObject<</I 20 0 R/J 21 0 R>>>>".into(),
        vec![stream(20, &format!("{picture}{settings}"), &look), stream(21, &format!("{picture}/Filter[]{settings}"), &look)],
    );
    for level in [pdf::reduce::LOSSLESS, MEDIUM] {
        let reduced = reduce(&bytes, None, level).unwrap();
        assert!(reduced.bytes.len() < bytes.len() / 2);
        let doc = load(&reduced.bytes);
        let pictures: Vec<_> = doc.objects.values().filter_map(|o| o.as_stream().ok()).filter(|s| s.dict.has(b"Width")).collect();
        assert_eq!(pictures.len(), 2);
        for picture in pictures {
            assert!(!picture.dict.has(b"DecodeParms") && !picture.dict.has(b"DP"));
            if level == pdf::reduce::LOSSLESS {
                assert!(picture.get_plain_content().unwrap() == look);
            }
        }
    }
}

#[test]
fn j_a_password_that_is_asked_for_has_to_be_known() {
    use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
    use lopdf::{EncryptionState, EncryptionVersion, Permissions};
    // Whoever made it left the password of permissions empty.
    let filter: std::sync::Arc<dyn CryptFilter> = std::sync::Arc::new(Aes256CryptFilter);
    let state = EncryptionState::try_from(EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: std::collections::BTreeMap::from([(b"StdCF".to_vec(), filter)]),
        file_encryption_key: &[7; 32],
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: "",
        user_password: "asked",
        permissions: Permissions::all(),
    })
    .unwrap();
    let mut doc = load(&pages(1, "", |_| String::new(), vec![]));
    doc.encryption_state = Some(state);
    let locked = pdf::object::write(&mut doc).unwrap();
    for wrong in [None, Some(""), Some("nothing")] {
        assert!(matches!(open(&locked, wrong), Err(Error::Password)), "{wrong:?}");
    }
    for wrong in ["", "nothing"] {
        assert!(matches!(pdf::protect::unprotect(&locked, wrong), Err(Error::Password)));
    }
    assert!(open(&pdf::protect::unprotect(&locked, "asked").unwrap().bytes, None).is_ok());
    // A wrong one is refused too where none was needed.
    let mut open_to_all = pdf::protect::protect(&pages(1, "", |_| String::new(), vec![]), None, "key").unwrap().bytes;
    assert!(open(&open_to_all, Some("kez")).is_err());
    open_to_all = pdf::protect::unprotect(&open_to_all, "key").unwrap().bytes;
    assert!(open(&open_to_all, None).is_ok());
}

#[test]
fn l_a_field_that_is_on_no_page_stays() {
    let one = pages(
        2,
        "/AcroForm<</Fields[20 0 R 21 0 R]>>",
        |n| if n == 0 { "/Annots[20 0 R]".into() } else { String::new() },
        vec![
            text_of(20, "<</Type/Annot/Subtype/Widget/FT/Tx/T(shown)/Rect[0 0 9 9]>>"),
            text_of(21, "<</Type/Annot/Subtype/Widget/FT/Tx/T(kept apart)/V(here)/Rect[0 0 9 9]>>"),
        ],
    );
    let names = |bytes: &[u8]| pdf::edit::fields(&load(bytes)).into_iter().map(|f| f.name).collect::<Vec<_>>();
    assert_eq!(names(&only(&one, &[0]).bytes), ["shown", "kept apart"]);
    assert_eq!(names(&only(&one, &[1]).bytes), ["kept apart"]);
    assert_eq!(names(&join(&[&one, &pages(1, "", |_| String::new(), vec![])]).unwrap().bytes), ["shown", "kept apart"]);
}

#[test]
fn l_a_field_goes_with_the_page_that_showed_it() {
    // Another of its boxes was on no page. What the field says would stay in the file and nobody would see it.
    let one = pages(
        2,
        "/AcroForm<</Fields[20 0 R]>>",
        |n| if n == 0 { "/Annots[21 0 R]".into() } else { String::new() },
        vec![
            text_of(20, "<</FT/Tx/T(seller)/V(Jack)/Kids[21 0 R 22 0 R]>>"),
            text_of(21, "<</Type/Annot/Subtype/Widget/Parent 20 0 R/Rect[0 0 9 9]>>"),
            text_of(22, "<</Type/Annot/Subtype/Widget/Parent 20 0 R/Rect[0 0 9 9]>>"),
        ],
    );
    let names = |bytes: &[u8]| pdf::edit::fields(&load(bytes)).into_iter().map(|f| f.name).collect::<Vec<_>>();
    assert_eq!(names(&only(&one, &[0]).bytes), ["seller"]);
    assert!(names(&only(&one, &[1]).bytes).is_empty());
    assert!(!only(&one, &[1]).bytes.windows(4).any(|w| w == b"Jack"));
}

#[test]
fn how_a_form_is_written_does_not_reach_another_one() {
    let form = |more: &str| {
        let catalog = format!("/AcroForm<</Fields[20 0 R]{more}>>");
        let field = text_of(20, "<</Type/Annot/Subtype/Widget/FT/Tx/T(one)/Rect[0 0 9 9]>>");
        pages(1, &catalog, |_| "/Annots[20 0 R]".into(), vec![field])
    };
    let (says, silent) = (form("/DA(/Helv 12 Tf 0 g)"), form(""));
    for (files, first) in [([&says, &silent], true), ([&silent, &says], false)] {
        let doc = load(&join(&files.map(|f| f as &[u8])).unwrap().bytes);
        let form = sub(&doc, doc.catalog().unwrap(), b"AcroForm").unwrap().clone();
        assert!(!form.has(b"DA"));
        let has: Vec<bool> = array(&doc, &form, b"Fields").iter().map(|f| doc.get_dictionary(f.as_reference().unwrap()).unwrap().has(b"DA")).collect();
        assert_eq!(has, [first, !first]);
    }
    // When both say it, each field is still written as its own file says.
    let other = form("/DA(/Helv 8 Tf 0 g)");
    let doc = load(&join(&[&says, &other]).unwrap().bytes);
    let form = sub(&doc, doc.catalog().unwrap(), b"AcroForm").unwrap();
    let sizes: Vec<Vec<u8>> = array(&doc, form, b"Fields")
        .iter()
        .map(|f| doc.get_dictionary(f.as_reference().unwrap()).unwrap())
        .map(|f| f.get(b"DA").or(form.get(b"DA")).unwrap().as_str().unwrap().to_vec())
        .collect();
    assert_eq!(sizes, [b"/Helv 12 Tf 0 g".to_vec(), b"/Helv 8 Tf 0 g".to_vec()]);
}

#[test]
fn values_of_a_list_can_be_apart() {
    // A place by the number of the page, and a turn, each in an object of its own.
    let bytes = pages(
        2,
        "",
        |n| {
            if n == 0 {
                "/Rotate 21 0 R/Annots[<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/Dest[20 0 R/Fit]>>]".into()
            } else {
                String::new()
            }
        },
        vec![text_of(20, "1"), text_of(21, "90")],
    );
    let swapped = only(&bytes, &[1, 0]).bytes;
    assert_eq!(links(&swapped)[1], ["0"]);
    let turned = load(&pdf::edit::turn(&bytes, None, &[0], 90).unwrap().bytes);
    let page = turned.get_dictionary(turned.get_pages()[&1]).unwrap();
    assert_eq!(key(&turned, page, b"Rotate").as_i64().unwrap(), 180);
}

#[test]
fn g_looking_for_wrong_checksums_changes_nothing_else() {
    // Text that is no pack, in a file that says `#` near it, as those that qpdf writes to be read by people. Each letter
    // begins what deflate could take for a block, and what comes after it is a link.
    for first in 0..=255u8 {
        let text = [&[first][..], b"\nq\nBT\n  /F1 24 Tf\n  72 720 Td\n  (Potato) Tj\nET\nQ\n"].concat();
        let bytes = pages(
            1,
            "",
            |_| "/Contents 20 0 R/Annots[21 0 R]".into(),
            vec![
                stream(20, "/Some#20name 1/X/ObjStm", &text),
                text_of(21, "<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/A<</S/URI/URI(https://example.com)>>>>"),
            ],
        );
        let doc = load(&bytes);
        assert!(doc.objects.len() == 5 && doc.get_object((20, 0)).unwrap().as_stream().unwrap().content == text, "{first}");
        assert_eq!(links(&bytes), [["https://example.com"]]);
    }
}

#[test]
fn the_number_of_a_page_can_be_an_object_of_its_own() {
    let more = || vec![text_of(20, "<< /Nums [0 21 0 R 1 21 0 R] >>"), text_of(21, "<< /S 22 0 R /P 23 0 R /St 24 0 R >>"), text_of(22, "/r"), text_of(23, "(A-)"), text_of(24, "6")];
    let file = pages(2, "/PageLabels 20 0 R", |_| String::new(), more());
    let doc = load(&only(&file, &[1, 0]).bytes);
    let labels = doc.catalog().unwrap().get_deref(b"PageLabels", &doc).unwrap().as_dict().unwrap();
    let first = doc.dereference(&labels.get_deref(b"Nums", &doc).unwrap().as_array().unwrap()[1]).unwrap().1.as_dict().unwrap();
    assert_eq!(first.get(b"St").unwrap().as_i64().unwrap(), 6);
    assert_eq!(first.get(b"S").unwrap().as_name().unwrap(), b"r");
    assert_eq!(first.get(b"P").unwrap().as_str().unwrap(), b"A-");
}

#[test]
fn the_piece_of_a_tag_can_be_an_object_of_its_own() {
    for kids in ["23 0 R", "[23 0 R]", "24 0 R"] {
        let more = vec![
            text_of(20, "<</Type/StructTreeRoot/K[21 0 R 22 0 R]/ParentTree<</Nums[]>>>>"),
            text_of(21, &format!("<</S/P/P 20 0 R/Pg 3 0 R/K {kids}>>")),
            text_of(22, &format!("<</S/P/P 20 0 R/Pg 4 0 R/K {kids}>>")),
            text_of(23, "0"),
            text_of(24, "[23 0 R]"),
        ];
        let file = pages(2, "/MarkInfo<</Marked true>>/StructTreeRoot 20 0 R", |_| String::new(), more);
        let doc = load(&only(&file, &[0]).bytes);
        let left = array(&doc, sub(&doc, doc.catalog().unwrap(), b"StructTreeRoot").unwrap(), b"K").len();
        assert_eq!(left, 1, "{kids}");
    }
}

#[test]
fn fields_written_inside_their_list_stay_and_a_signature_among_them_is_told() {
    let form = "/AcroForm<</Fields[<</FT/Tx/T(one)/V(1)>><</T(two)/Kids[<</FT/Tx/T(three)/V(3)>>]>><</FT/Sig/T(signed)/V<</Type/Sig/ByteRange[0 1 2 3]/Contents<00>>>>>]>>";
    let out = only(&pages(2, form, |_| String::new(), vec![]), &[1, 0]);
    says(&out, "1 digital signatures");
    let doc = load(&out.bytes);
    let fields = array(&doc, sub(&doc, doc.catalog().unwrap(), b"AcroForm").unwrap(), b"Fields");
    let named = |o: &Object| key(&doc, pdf::object::dict(&doc, o).unwrap(), b"T").as_str().map(text).unwrap();
    assert_eq!(fields.iter().map(named).collect::<Vec<_>>(), ["one", "two"]);
    assert_eq!(array(&doc, pdf::object::dict(&doc, &fields[1]).unwrap(), b"Kids").iter().map(named).collect::<Vec<_>>(), ["three"]);
}

// ---------------------------------------------------------------- the review of the first beta

#[test]
fn b1_the_copy_of_a_page_keeps_its_fields_with_other_names() {
    let more = vec![
        text_of(20, "<</Type/Annot/Subtype/Widget/FT/Tx/T(name)/V(Ana)/Rect[10 10 90 30]/P 3 0 R/AP<</N 30 0 R>>>>"),
        // One field with a box in each page, and one of two boxes in the same page.
        text_of(21, "<</FT/Tx/T(both)/V(x)/Kids[22 0 R 23 0 R]>>"),
        text_of(22, "<</Type/Annot/Subtype/Widget/Parent 21 0 R/Rect[10 40 90 60]/P 3 0 R>>"),
        text_of(23, "<</Type/Annot/Subtype/Widget/Parent 21 0 R/Rect[10 40 90 60]/P 4 0 R>>"),
        text_of(24, "<</FT/Btn/Ff 32768/T(pick)/V/a/Kids[25 0 R 26 0 R]>>"),
        text_of(25, "<</Type/Annot/Subtype/Widget/Parent 24 0 R/Rect[10 70 20 80]/AS/a/AP<</N<</a 30 0 R>>>>>>"),
        text_of(26, "<</Type/Annot/Subtype/Widget/Parent 24 0 R/Rect[30 70 40 80]/AS/Off/AP<</N<</b 30 0 R>>>>>>"),
        stream(30, "/Type/XObject/Subtype/Form/BBox[0 0 9 9]", b"0 0 9 9 re f"),
    ];
    let notes = |n| ["/Annots[20 0 R 22 0 R 25 0 R 26 0 R]", "/Annots[23 0 R]"][n as usize].to_string();
    let file = pages(2, "/AcroForm<</Fields[20 0 R 21 0 R 24 0 R]/CO[20 0 R]/XFA(<xdp/>)>>", notes, more);
    let made = only(&file, &[0, 0, 1, 0]);
    says(&made, "the name of 3 fields in the copy of page 1");
    says(&made, "XFA version of the form");
    assert!(!made.lost.iter().any(|l| l.contains("form fields")), "{:?}", made.lost);
    let doc = load(&made.bytes);
    let fields: Vec<(String, String)> = pdf::edit::fields(&doc).into_iter().map(|f| (f.name, f.value)).collect();
    let own = |end: &str| [("name", "Ana"), ("both", "x"), ("pick", "a")].map(|(n, v)| (format!("{n}{end}"), v.to_string()));
    assert_eq!(fields, [own(""), own("-2"), own("-3")].concat());
    let ids: Vec<_> = doc.get_pages().into_values().collect();
    let boxes = |page: usize| array(&doc, doc.get_dictionary(ids[page]).unwrap(), b"Annots").to_vec();
    assert_eq!([0, 1, 2, 3].map(|p| boxes(p).len()), [4, 4, 1, 4]);
    for page in [1, 3] {
        for (at, note) in boxes(page).iter().enumerate() {
            let d = pdf::object::dict(&doc, note).unwrap();
            assert!(at != 0 || d.get(b"P").unwrap().as_reference().unwrap() == ids[page]);
            assert!(!boxes(0).contains(note));
        }
    }
    let form = sub(&doc, doc.catalog().unwrap(), b"AcroForm").unwrap();
    assert_eq!(array(&doc, form, b"CO").len(), 3);
    assert!(!form.has(b"XFA"), "it does not know the copies");
    // What is written in the copy stays out of the first one.
    let filled = pdf::edit::fill(&made.bytes, None, &[("name-2".into(), "Eva".into())]).unwrap().bytes;
    let values: Vec<String> = pdf::edit::fields(&load(&filled)).into_iter().filter(|f| f.name.starts_with("name")).map(|f| f.value).collect();
    assert_eq!(values, ["Ana", "Eva", "Ana"]);
}

#[test]
fn b3_a_page_taken_out_does_not_keep_the_numbers_of_the_whole_file() {
    let more = vec![text_of(70_001, "<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/Dest[4 0 R/Fit]/Lost 60000 0 R>>")];
    let file = pages(2, "", |_| "/Annots[70001 0 R]".into(), more);
    let doc = load(&only(&file, &[1]).bytes);
    assert!(doc.objects.keys().all(|id| id.0 < 20 && id.1 == 0), "{:?}", doc.objects.keys());
    let page = doc.get_pages()[&1];
    let link = pdf::object::dict(&doc, &array(&doc, doc.get_dictionary(page).unwrap(), b"Annots")[0]).unwrap();
    assert_eq!(array(&doc, link, b"Dest")[0].as_reference().unwrap(), page);
    // What pointed to nothing does not point to another object now.
    assert!(link.get(b"Lost").map_or(true, |o| matches!(o, Object::Null)));
}

#[test]
fn b4_a_joined_form_that_leaves_its_drawing_to_the_viewer_does_not_touch_the_others() {
    let asks = |field: &str| {
        let form = "/AcroForm<</NeedAppearances true/DA(/Helv 10 Tf 0 g)/Fields[20 0 R]>>";
        pages(1, form, |_| "/Annots[20 0 R]".into(), vec![text_of(20, &format!("<</Type/Annot/Subtype/Widget/Rect[10 10 90 30]/T(second){field}>>"))])
    };
    let first = with_field("(first)", "/V(one)");
    let needs = |doc: &Document| sub(doc, doc.catalog().unwrap(), b"AcroForm").unwrap().has(b"NeedAppearances");
    let drawing = |doc: &Document| {
        let named = |d: &&lopdf::Dictionary| key(doc, d, b"T").as_str().is_ok_and(|t| text(t) == "second");
        let ap = sub(doc, doc.objects.values().filter_map(|o| o.as_dict().ok()).find(named).unwrap(), b"AP")?;
        Some(text(&key(doc, ap, b"N").as_stream().ok()?.get_plain_content().ok()?))
    };
    let made = join(&[&first, &asks("/FT/Tx/V(two)")]).unwrap();
    let doc = load(&made.bytes);
    assert!(!needs(&doc) && drawing(&doc).unwrap().contains("(two) Tj"));
    assert!(!made.lost.iter().any(|l| l.contains("without a drawing")));
    let list = load(&join(&[&first, &asks("/FT/Ch/Ff 131072/Opt[[(c1)(Red)][(c2)(Blue)]]/V(c2)")]).unwrap().bytes);
    assert!(drawing(&list).unwrap().contains("(Blue) Tj"));
    // The other way round, the first file is the one that is drawn.
    let turned = join(&[&asks("/FT/Tx/V(two)"), &first]).unwrap();
    let doc = load(&turned.bytes);
    assert!(!needs(&doc) && drawing(&doc).unwrap().contains("(two) Tj"));
    assert!(!turned.lost.iter().any(|l| l.contains("without a drawing")));
    // Dashes, quotes and a bullet as PDF keeps them, over the empty drawing that a program left.
    let empty = |field: &str| {
        let form = "/AcroForm<</NeedAppearances true/DA(/Helv 10 Tf 0 g)/Fields[20 0 R]/DR<</Font<</Helv 31 0 R/Doc 32 0 R>>>>>>";
        let more = vec![
            text_of(20, &format!("<</Type/Annot/Subtype/Widget/Rect[10 10 90 30]/T(second)/AP<</N 30 0 R>>{field}>>")),
            stream(30, "/Type/XObject/Subtype/Form/BBox[0 0 80 20]", b"/Tx BMC EMC"),
            text_of(31, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"),
            text_of(32, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding<</Type/Encoding/Differences[133/endash 141/quotedblleft/quotedblright]>>>>"),
        ];
        pages(1, form, |_| "/Annots[20 0 R]".into(), more)
    };
    let codes = |file: &[u8]| {
        let doc = load(file);
        assert!(!needs(&doc));
        let shown = drawing(&doc).unwrap();
        shown.split_once("Tm (").unwrap().1.split_once(") Tj").unwrap().0.chars().map(|c| c as u32 as u8).collect::<Vec<u8>>()
    };
    let value = "/FT/Tx/V(a \\205 \\215b\\216)";
    for files in [[&first, &empty(value)], [&empty(value), &first]] {
        assert_eq!(codes(&join(&files.map(|f| &f[..])).unwrap().bytes), b"a \x96 \x93b\x94");
    }
    assert_eq!(codes(&join(&[&first, &empty(&format!("{value}/DA(/Doc 10 Tf)"))]).unwrap().bytes), b"a \x85 \x8db\x8e", "each font has its codes");
    // Letters that no usual font has: each viewer draws them, as before, and that is said. Never an empty field.
    let named = "/MK<</BC[0]>>/FT/Btn/Ff 65536";
    let bar = "/FT/Tx/V(code)/PMD<</Type/PaperMetaData>>";
    for field in ["/FT/Tx/V<FEFF014100F30064017A>", "/FT/Tx/V<FEFF03B103B2>", "/FT/Tx/V<FEFF041F0440>", bar] {
        for files in [[&first, &empty(field)], [&empty(field), &first]] {
            let made = join(&files.map(|f| &f[..])).unwrap();
            assert!(says(&made, "1 boxes without a drawing"), "{:?}", made.lost);
            assert!(needs(&load(&made.bytes)), "{field}");
        }
    }
    let made = join(&[&first, &asks(named)]).unwrap();
    assert!(says(&made, "1 boxes without a drawing"));
    assert!(needs(&load(&made.bytes)));
}

#[test]
fn a_page_used_twice_turns_each_one_by_its_own() {
    let file = pages(1, "", |_| "/Rotate 90".into(), Vec::new());
    let picks = [90, 90, 0].map(|turn| Pick { source: 0, page: 0, turn });
    let doc = load(&compose(vec![open(&file, None).unwrap()], &picks).unwrap().bytes);
    let turns: Vec<i64> = doc.get_pages().into_values().map(|id| key(&doc, doc.get_dictionary(id).unwrap(), b"Rotate").as_i64().unwrap()).collect();
    assert_eq!(turns, [180, 180, 90]);
}

/// Every letter of WinAnsi, with the code that it has there.
fn usual_letters() -> Vec<(char, u8)> {
    let high = "€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ".chars().zip(128..=159u8).filter(|(c, _)| *c != ' ');
    (32..=126u8).map(|c| (c as char, c)).chain(high).chain((160..=255u8).map(|c| (c as char, c))).collect()
}

#[test]
fn d_every_letter_of_a_form_is_drawn_with_the_code_of_its_font() {
    // As Acrobat writes its /Helv, with names that nobody knows among the others, and the differences in another object.
    let acrobat = "/Differences 32 0 R";
    let names = "[24/breve/caron/circumflex/dotaccent/hungarumlaut/ogonek/ring/tilde 39/quotesingle 96/grave 128/bullet/dagger/daggerdbl/ellipsis\
        /emdash/endash/florin/fraction/guilsinglleft/guilsinglright/minus/perthousand/quotedblbase/quotedblleft/quotedblright/quoteleft\
        /quoteright/quotesinglbase/trademark/fi/fl/Lslash/OE/Scaron/Ydieresis/Zcaron/dotlessi/lslash/oe/scaron/zcaron/nobodyknows 160/Euro\
        /exclamdown/cent/sterling/currency/yen/brokenbar/section/dieresis/copyright/ordfeminine/guillemotleft/logicalnot 177/plusminus]";
    let form = |field: &str, coding: &str| {
        let root = "/AcroForm<</NeedAppearances true/DA(/Helv 10 Tf 0 g)/Fields[20 0 R]/DR<</Font<</Helv 31 0 R>>>>>>";
        let more = vec![
            text_of(20, &format!("<</Type/Annot/Subtype/Widget/FT/Tx/Rect[10 10 5000 30]/T(second){field}>>")),
            text_of(31, &format!("<</Type/Font/Subtype/Type1/BaseFont/Helvetica{coding}>>")),
            text_of(32, names),
        ];
        pages(1, root, |_| "/Annots[20 0 R]".into(), more)
    };
    // The codes that are shown, and whether they are of the font of the form.
    let shown = |bytes: &[u8]| -> (Vec<u8>, bool) {
        let doc = load(bytes);
        let field = doc.objects.values().filter_map(|o| o.as_dict().ok()).find(|d| key(&doc, d, b"T").as_str().is_ok_and(|t| text(t) == "second")).unwrap();
        let look = key(&doc, sub(&doc, field, b"AP").unwrap(), b"N").as_stream().unwrap();
        let fonts = sub(&doc, sub(&doc, &look.dict, b"Resources").unwrap(), b"Font").unwrap();
        let coding = key(&doc, sub(&doc, fonts, b"Helv").unwrap(), b"Encoding");
        let content = lopdf::content::Content::decode(&look.get_plain_content().unwrap()).unwrap();
        let codes = content.operations.iter().filter(|o| o.operator == "Tj").flat_map(|o| o.operands[0].as_str().unwrap().to_vec()).collect();
        (codes, coding.as_name().is_ok_and(|n| n == b"WinAnsiEncoding"))
    };
    let by_name = |c: char| match c {
        '•' => Some(128),
        '…' => Some(131),
        '—' => Some(132),
        '–' => Some(133),
        '“' => Some(141),
        '”' => Some(142),
        '‘' => Some(143),
        '’' => Some(144),
        '€' => Some(160),
        '±' => Some(177),
        'a' => Some(b'a'),
        '\'' => Some(39),
        // In the coding of the form there is none.
        _ => None,
    };
    let coding = format!("/Encoding<</Type/Encoding{acrobat}>>");
    for (c, win) in usual_letters() {
        let utf16: String = c.encode_utf16(&mut [0; 2]).iter().map(|u| format!("{u:04X}")).collect();
        let filled = pdf::edit::fill(&form("", &coding), None, &[("second".into(), c.to_string())]).unwrap().bytes;
        let joined = join(&[&with_field("(first)", ""), &form(&format!("/V<FEFF{utf16}>"), &coding)]).unwrap().bytes;
        for (bytes, how) in [(filled, "written"), (joined, "joined")] {
            let (codes, usual) = shown(&bytes);
            if usual {
                assert_eq!(codes, [win], "{c} {how}");
            }
            if let Some(code) = by_name(c) {
                assert_eq!((codes, usual), (vec![code], false), "{c} {how}");
            }
        }
    }
    // All at once there are some that the form does not have, so the whole value goes with the usual coding. "Ł" is nowhere.
    let (all, codes): (String, Vec<u8>) = usual_letters().into_iter().unzip();
    for coding in [&coding[..], "/Encoding<</BaseEncoding/WinAnsiEncoding>>", "/Encoding/WinAnsiEncoding", "/Encoding/MacRomanEncoding", "/Encoding/Whatever", ""] {
        let made = pdf::edit::fill(&form("", coding), None, &[("second".into(), all.clone())]).unwrap().bytes;
        assert_eq!(shown(&made).0, codes, "{coding}");
    }
}
