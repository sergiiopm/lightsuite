//! What the writer promises, on files made here. The judge in `tools/pdf-qa` checks the same with
//! real files and other engines. Nothing here needs PDFium.

use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
use lopdf::{dictionary, Dictionary, Document, EncryptionState, EncryptionVersion, Object, Permissions, Stream};
use pdf::compose::{compose, Pick};
use pdf::edit::{fill, highlight, turn};
use pdf::object::{claims, open, File};
use pdf::protect::{protect, unprotect};
use pdf::reduce::{reduce, STRONG};
use pdf::Error;
use std::collections::BTreeMap;
use std::sync::Arc;

/// Three pages, a bookmark and a named place on each one, and one text field.
fn sample(claim: &str) -> Vec<u8> {
    let mut doc = Document::with_version("1.7");
    let tree = doc.new_object_id();
    let outlines = doc.new_object_id();
    let pages: Vec<_> = (1..=3)
        .map(|n| {
            let content = doc.add_object(Stream::new(Dictionary::new(), format!("BT (page {n}) Tj ET").into_bytes()));
            doc.add_object(dictionary! { "Type" => "Page", "Parent" => tree, "Contents" => content })
        })
        .collect();
    let marks: Vec<_> = pages.iter().map(|_| doc.new_object_id()).collect();
    for (i, (&mark, &page)) in marks.iter().zip(&pages).enumerate() {
        let mut d = dictionary! { "Title" => Object::string_literal(format!("Chapter {}", i + 1)), "Parent" => outlines };
        d.set("Dest", vec![page.into(), "Fit".into()]);
        if let Some(&next) = marks.get(i + 1) {
            d.set("Next", next);
        }
        doc.objects.insert(mark, d.into());
    }
    doc.objects.insert(outlines, dictionary! { "First" => marks[0], "Last" => marks[2], "Count" => 3 }.into());
    let kids: Vec<Object> = pages.iter().map(|&p| p.into()).collect();
    let size: Vec<Object> = [0, 0, 300, 300].map(Object::from).to_vec();
    doc.objects.insert(tree, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => 3, "MediaBox" => size }.into());
    let place: Vec<Object> = [10, 10, 200, 30].map(Object::from).to_vec();
    let field = doc.add_object(dictionary! {
        "FT" => "Tx", "T" => Object::string_literal("name"), "Subtype" => "Widget", "Rect" => place,
        "DA" => Object::string_literal("/Helv 10 Tf 0 g"), "P" => pages[0],
    });
    doc.get_object_mut(pages[0]).unwrap().as_dict_mut().unwrap().set("Annots", vec![field.into()]);
    let xmp = doc.add_object(Stream::new(dictionary! { "Type" => "Metadata", "Subtype" => "XML" }, claim.as_bytes().to_vec()));
    let names: Vec<Object> = vec![Object::string_literal("start"), vec![pages[0].into(), "Fit".into()].into()];
    let catalog = doc.add_object(dictionary! {
        "Type" => "Catalog", "Pages" => tree, "Outlines" => outlines, "Metadata" => xmp,
        "AcroForm" => dictionary! { "Fields" => vec![field.into()] },
        "Names" => dictionary! { "Dests" => dictionary! { "Names" => names } },
    });
    doc.trailer.set("Root", catalog);
    let mut bytes = Vec::new();
    doc.save_to(&mut bytes).unwrap();
    bytes
}

fn titles(doc: &Document) -> Vec<String> {
    let mut out = Vec::new();
    let outlines = doc.catalog().unwrap().get(b"Outlines").and_then(Object::as_reference).unwrap();
    let mut next = doc.get_dictionary(outlines).unwrap().get(b"First").and_then(Object::as_reference).ok();
    while let Some(id) = next {
        let mark = doc.get_dictionary(id).unwrap();
        out.push(String::from_utf8_lossy(mark.get(b"Title").unwrap().as_str().unwrap()).into_owned());
        next = mark.get(b"Next").and_then(Object::as_reference).ok();
    }
    out
}

#[test]
fn nothing_asked_nothing_changed() {
    let file = sample("");
    assert_eq!(turn(&file, None, &[0], 360).unwrap().bytes, file);
    assert_eq!(turn(&file, None, &[], 90).unwrap().bytes, file);
    assert_eq!(fill(&file, None, &[]).unwrap().bytes, file);
    assert_eq!(highlight(&file, None, &[(0, vec![])], [1.0, 1.0, 0.0], None).unwrap().bytes, file);
    assert_eq!(unprotect(&file, "").unwrap().bytes, file);
}

#[test]
fn small_changes_are_appended() {
    let file = sample("");
    let turned = turn(&file, None, &[1], 90).unwrap();
    let filled = fill(&file, None, &[("name".into(), "Zoë (7)".into())]).unwrap();
    let marked = highlight(&file, None, &[(2, vec![[10.0, 10.0, 50.0, 20.0]])], [1.0, 1.0, 0.0], Some("note")).unwrap();
    for made in [&turned, &filled, &marked] {
        assert!(made.bytes.starts_with(&file) && made.bytes.len() > file.len());
        assert!(made.lost.is_empty(), "{:?}", made.lost);
    }
    let doc = open(&turned.bytes, None).unwrap();
    let page = doc.get_pages()[&2];
    assert_eq!(doc.get_dictionary(page).unwrap().get(b"Rotate").unwrap().as_i64().unwrap(), 90);
}

#[test]
fn what_leads_to_a_removed_page_goes_and_is_said() {
    let file = sample("");
    let doc = open(&file, None).unwrap();
    let picks: Vec<Pick> = Pick::all(0, 3).filter(|p| p.page != 1).collect();
    let made = compose(vec![doc], &picks).unwrap();
    assert_eq!(titles(&open(&made.bytes, None).unwrap()), ["Chapter 1", "Chapter 3"]);
    assert!(made.lost.iter().any(|l| l.contains("bookmark")), "{:?}", made.lost);
}

#[test]
fn joining_keeps_both_and_drops_the_claim() {
    let claim = "<x pdfaid:part=\"2\" pdfaid:conformance=\"B\"/>";
    let docs: Vec<File> = (0..2).map(|_| open(&sample(claim), None).unwrap()).collect();
    let picks: Vec<Pick> = (0..2).flat_map(|i| Pick::all(i, 3)).collect();
    let made = compose(docs, &picks).unwrap();
    let doc = open(&made.bytes, None).unwrap();
    assert_eq!((doc.get_pages().len(), titles(&doc).len()), (6, 6));
    assert!(claims(&doc).is_empty());
    assert!(made.lost.iter().any(|l| l.contains("PDF/A-2b")), "{:?}", made.lost);
}

#[test]
fn a_change_that_breaks_the_standard_takes_the_claim_off() {
    let file = sample("<x pdfaid:part=\"1\" pdfaid:conformance=\"B\"/>");
    let marked = highlight(&file, None, &[(0, vec![[10.0, 10.0, 50.0, 20.0]])], [1.0, 1.0, 0.0], None).unwrap();
    assert!(claims(&open(&marked.bytes, None).unwrap()).is_empty() && marked.lost.iter().any(|l| l.contains("PDF/A-1b")));
    let turned = turn(&file, None, &[0], 90).unwrap();
    assert_eq!(claims(&open(&turned.bytes, None).unwrap()), ["PDF/A-1b"]);
}

#[test]
fn a_password_goes_on_and_comes_off_only_when_known() {
    let locked = protect(&sample(""), None, "páss word").unwrap().bytes;
    assert!(matches!(open(&locked, None), Err(Error::Password)));
    assert!(unprotect(&locked, "other").is_err());
    let free = unprotect(&locked, "páss word").unwrap();
    assert_eq!(titles(&open(&free.bytes, None).unwrap()).len(), 3);
}

/// Opens without a password, or with `user`, and only allows what `may` says. "owner" gives every right.
fn limited(user: &str, may: Permissions) -> Vec<u8> {
    let mut doc = open(&sample(""), None).unwrap().doc;
    let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let state = EncryptionState::try_from(EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
        file_encryption_key: &[7; 32],
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: "owner",
        user_password: user,
        permissions: may,
    })
    .unwrap();
    doc.encrypt(&state).unwrap();
    let mut bytes = Vec::new();
    doc.save_to(&mut bytes).unwrap();
    bytes
}

/// Every operation, with its name. Joining goes twice: the limited file as the base, and as what is added.
fn everything(file: &[u8], password: Option<&str>) -> Vec<(&'static str, pdf::Result<pdf::Outcome>)> {
    let get = || open(file, password).unwrap();
    let free = || open(&sample(""), None).unwrap();
    let both: Vec<Pick> = (0..2).flat_map(|i| Pick::all(i, 3)).collect();
    let mark = [(0, vec![[10.0, 10.0, 50.0, 20.0]])];
    vec![
        ("fill", fill(file, password, &[("name".into(), "x".into())])),
        ("note", highlight(file, password, &mark, [1.0, 1.0, 0.0], None)),
        ("turn", turn(file, password, &[0], 90)),
        ("pages", compose(vec![get()], &Pick::all(0, 2).collect::<Vec<_>>())),
        ("join", compose(vec![get(), free()], &both)),
        ("content", reduce(file, password, STRONG)),
        ("added", compose(vec![free(), get()], &both)),
        ("protect", protect(file, password, "new")),
        ("unprotect", unprotect(file, password.unwrap_or(""))),
    ]
}

#[test]
fn the_limits_of_a_file_hold_without_its_password() {
    let done = |file: &[u8], password| -> Vec<&str> {
        let tried = everything(file, password);
        assert!(tried.iter().all(|(name, r)| r.is_ok() || matches!(r, Err(Error::Limits(_))) || panic!("{name} failed otherwise")));
        tried.into_iter().filter(|(_, r)| r.is_ok()).map(|(name, _)| name).collect()
    };
    let all = ["fill", "note", "turn", "pages", "join", "content", "added", "protect", "unprotect"];
    for user in ["", "reader"] {
        let shut = limited(user, Permissions::empty());
        assert_eq!(done(&shut, Some(user)), [""; 0]);
        assert_eq!(done(&shut, Some("owner")), all, "the owner may do anything");
        assert_eq!(done(&limited(user, Permissions::FILLABLE), Some(user)), ["fill"]);
        assert_eq!(done(&limited(user, Permissions::ANNOTABLE), Some(user)), ["fill", "note"]);
        assert_eq!(done(&limited(user, Permissions::ASSEMBLABLE), Some(user)), ["turn", "pages", "join"]);
        assert_eq!(done(&limited(user, Permissions::all()), Some(user)), all, "a password without limits");
    }
}

#[test]
fn what_was_protected_stays_protected() {
    let file = limited("reader", Permissions::all() - Permissions::COPYABLE);
    for (name, made) in everything(&file, Some("owner")) {
        if matches!(name, "added" | "protect" | "unprotect") {
            continue;
        }
        let made = made.unwrap();
        assert!(matches!(open(&made.bytes, None), Err(Error::Password)), "{name} opens without a password");
        let doc = open(&made.bytes, Some("reader")).unwrap();
        assert!(doc.allows(pdf::object::Right::All).is_err(), "{name} lost the limits");
        assert!(titles(&doc).len() >= 2 && open(&made.bytes, Some("owner")).unwrap().allows(pdf::object::Right::All).is_ok());
    }
}

#[test]
fn a_password_takes_off_the_claim_that_it_breaks() {
    let both = "<x pdfaid:part=\"2\" pdfaid:conformance=\"B\" pdfuaid:part=\"1\"/>";
    let made = protect(&sample(both), None, "x").unwrap();
    assert_eq!(claims(&open(&made.bytes, Some("x")).unwrap()), ["PDF/UA-1"]);
    assert!(made.lost.iter().any(|l| l.contains("PDF/A-2b")), "{:?}", made.lost);
}

/// lopdf alone writes each object apart when there is a password.
#[test]
fn a_password_does_not_double_the_size() {
    let mut doc = open(&sample(""), None).unwrap().doc;
    let many: Vec<Object> = (0..3000).map(|i| doc.add_object(dictionary! { "Number" => i, "Same" => "Name" }).into()).collect();
    let root = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
    doc.get_object_mut(root).unwrap().as_dict_mut().unwrap().set("Many", many);
    let plain = pdf::object::write(&mut doc).unwrap();
    let locked = protect(&plain, None, "x").unwrap().bytes;
    assert!(locked.len() < plain.len() * 5 / 4, "{} and {}", plain.len(), locked.len());
    let back = unprotect(&locked, "x").unwrap().bytes.len();
    // What is scrambled looks like anything, even like a pack with a wrong checksum.
    for _ in 0..40 {
        let locked = protect(&plain, None, "x").unwrap().bytes;
        let count = |bytes: &[u8], key| open(bytes, key).unwrap().objects.values().filter(|o| o.as_dict().is_ok()).count();
        assert_eq!(count(&locked, Some("x")), count(&plain, None));
    }
    assert!(back.abs_diff(plain.len()) < plain.len() / 50, "{} and {back}", plain.len());
}

#[test]
fn reducing_never_makes_it_larger() {
    let mut file = sample("");
    for _ in 0..3 {
        let next = reduce(&file, None, STRONG).unwrap().bytes;
        assert!(next.len() <= file.len());
        file = next;
    }
}

#[test]
fn hostile_trees_end() {
    let around = b"%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R/Outlines 5 0 R/AcroForm<</Fields[6 0 R]>>/Names<</Dests 7 0 R>>\
        /StructTreeRoot 8 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R 2 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R\
        /MediaBox[0 0 9 9]/Annots[6 0 R]>>endobj\n5 0 obj<</First 5 0 R/Next 5 0 R/Title(a)>>endobj\n6 0 obj<</T(a)/FT/Tx\
        /Kids[6 0 R]/Parent 6 0 R/Subtype/Widget>>endobj\n7 0 obj<</Kids[7 0 R]>>endobj\n8 0 obj<</K 8 0 R/ParentTree\
        <</Kids[7 0 R]>>/S/P>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
    let deep = [b"%PDF-1.7\n1 0 obj<</Type/Catalog/X ".to_vec(), vec![b'['; 200_000], b">>endobj\ntrailer<</Root 1 0 R>>\n%%EOF".to_vec()]
        .concat();
    for file in [&around[..], &deep, b"", b"%PDF-1.7", b"hello"] {
        let _ = turn(file, None, &[0], 90);
        let _ = reduce(file, None, STRONG);
        let _ = protect(file, None, "x");
        if let Ok(doc) = open(file, None) {
            let _ = compose(vec![doc.clone(), doc], &(0..2).flat_map(|i| Pick::all(i, 1)).collect::<Vec<_>>());
        }
    }
}
