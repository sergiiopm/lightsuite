//! Sections: names for stretches of slides, which PowerPoint keeps in an extension of the presentation.

use std::hash::{BuildHasher, Hasher};

use serde::{Deserialize, Serialize};

use crate::deck::{child, parse, qualified, Deck};
use crate::error::{Error, Result};
use crate::xml::{escape_attr, Doc, Id, Patch};

const URI: &str = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";
const NS: &str = "http://schemas.microsoft.com/office/powerpoint/2010/main";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Section {
    /// Empty in a new one, which gets its own.
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub slides: Vec<u32>,
}

fn list(doc: &Doc) -> Option<Id> {
    doc.descendants(0).find(|&e| doc.is_element(e) && doc.local(e) == "sectionLst")
}

fn new_id() -> String {
    let random = || std::collections::hash_map::RandomState::new().build_hasher().finish();
    let (a, b) = (random(), random());
    format!("{{{:08X}-{:04X}-4{:03X}-{:04X}-{:012X}}}", a >> 32, a >> 16 & 0xFFFF, a & 0xFFF, b >> 48 & 0x3FFF | 0x8000, b & 0xFFFF_FFFF_FFFF)
}

impl Deck {
    pub fn sections(&self) -> Result<Vec<Section>> {
        let text = self.text(&self.main)?;
        if !text.contains("sectionLst") {
            return Ok(Vec::new());
        }
        let doc = parse(&self.main, &text)?;
        let Some(list) = list(&doc) else { return Ok(Vec::new()) };
        let read = |e: Id| Section {
            id: doc.plain(e, "id").unwrap_or_default().into_owned(),
            name: doc.plain(e, "name").unwrap_or_default().into_owned(),
            slides: child(&doc, e, "sldIdLst").map(|l| doc.elements(l).filter_map(|s| doc.plain(s, "id")?.parse().ok()).collect()).unwrap_or_default(),
        };
        Ok(doc.elements(list).filter(|&e| doc.local(e) == "section").map(read).collect())
    }

    /// Every slide has to be in one of them, in order. None leaves the deck without sections.
    pub fn set_sections(&mut self, sections: &[Section]) -> Result<()> {
        if self.sections()? == sections {
            return Ok(());
        }
        let main = self.main.clone();
        let text = self.text(&main)?;
        let doc = parse(&main, &text)?;
        let old = list(&doc);
        let mut patch = Patch::new(&doc);
        let p = old.map_or("p14:".into(), |l| qualified(&doc, l).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:")));
        let inner: String = sections
            .iter()
            .map(|s| {
                // What this does not know of a section stays with it.
                let was = old.and_then(|l| doc.elements(l).find(|&e| !s.id.is_empty() && doc.plain(e, "id").is_some_and(|v| v == s.id)));
                let more: String = was.map(|e| doc.elements(e).filter(|&c| doc.local(c) != "sldIdLst").map(|c| &doc.src[doc.span(c)]).collect()).unwrap_or_default();
                let id = if s.id.is_empty() { new_id() } else { s.id.clone() };
                let slides: String = s.slides.iter().map(|i| format!("<{p}sldId id=\"{i}\"/>")).collect();
                format!("<{p}section name=\"{}\" id=\"{}\"><{p}sldIdLst>{slides}</{p}sldIdLst>{more}</{p}section>", escape_attr(&s.name), escape_attr(&id))
            })
            .collect();
        match old {
            Some(l) if sections.is_empty() => {
                let ext = doc.parent(l);
                let all = doc.parent(ext);
                patch.remove(if doc.elements(all).count() == 1 { all } else { ext });
            }
            Some(l) => patch.set_inner(l, &inner),
            None => {
                let root = doc.root().ok_or_else(|| Error::Invalid("no presentation".into()))?;
                let x = qualified(&doc, root).split_once(':').map_or(String::new(), |(p, _)| format!("{p}:"));
                let ext = format!("<{x}ext uri=\"{URI}\"><p14:sectionLst xmlns:p14=\"{NS}\">{inner}</p14:sectionLst></{x}ext>");
                match child(&doc, root, "extLst") {
                    Some(l) => patch.append(l, &ext),
                    None => patch.append(root, &format!("<{x}extLst>{ext}</{x}extLst>")),
                }
            }
        }
        let out = patch.finish();
        self.put(&main, out)
    }
}
