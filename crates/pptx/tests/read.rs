//! What is read beside a deck of others.

use pptx::{Session, Verdict};

fn open(name: &str) -> Session {
    let bytes = std::fs::read(format!("{}/tests/fixtures/{name}.pptx", env!("CARGO_MANIFEST_DIR"))).unwrap();
    Session::open(bytes).unwrap()
}

#[test]
fn every_line_names_its_paragraph_letter_by_letter() {
    let mut read = 0;
    for name in ["01-text", "05-smartart", "07-motion", "08-structure", "09-objects"] {
        let mut s = open(name);
        for slide in s.everything().unwrap().order {
            let texts = s.texts(slide).unwrap();
            let r = s.read(slide).unwrap();
            for line in r.title.iter().chain(&r.lines) {
                let Some(key) = line.shape else { continue };
                let own = texts.iter().find(|t| (t.id, t.nth, t.para) == (key.id, key.nth, line.para)).unwrap();
                assert_eq!(own.text, line.text, "{name}, slide {slide}");
                read += 1;
            }
        }
        // Reading writes nothing.
        assert!(!s.everything().unwrap().dirty);
    }
    assert!(read > 30, "{read}");
}

#[test]
fn what_cannot_be_followed_is_said() {
    let mut s = open("02-shapes");
    for slide in s.everything().unwrap().order {
        assert_eq!(s.read(slide).unwrap().verdict, Verdict::Poor);
    }
    // A diagram has words and no paragraph of the slide.
    let mut s = open("05-smartart");
    let first = s.everything().unwrap().order[0];
    let r = s.read(first).unwrap();
    assert!(r.lines.iter().any(|l| l.shape.is_none()));
    assert_eq!(r.things.iter().filter(|t| t.kind == "diagram").count(), 1);
}
