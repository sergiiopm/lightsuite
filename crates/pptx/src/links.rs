//! Where the links of a text go. A run names a relation of its slide; the script says the address, or `#` and the
//! number of a slide. Links that do something else, such as running a program, are kept and not shown.

use std::sync::Arc;

use crate::deck::Deck;
use crate::error::Result;
use crate::ns::rel_kind;
use crate::package::{parse_rels, rels_path, resolve_target, RelTable};
use crate::xml::escape_attr;

const JUMP: &str = "ppaction://hlinksldjump";

pub(crate) struct Links {
    part: String,
    table: RelTable,
    slides: Arc<Vec<(u32, String)>>,
}

impl Links {
    /// Of the attributes of a `hlinkClick`.
    pub fn address(&self, rel: &str, action: Option<&str>) -> Option<String> {
        let r = self.table.get(rel)?;
        match action {
            None | Some("") if r.external => Some(r.target.clone()),
            Some(JUMP) if rel_kind(&r.rel_type) == "slide" => {
                let to = resolve_target(&self.part, &r.target);
                self.slides.iter().find(|s| s.1.eq_ignore_ascii_case(&to)).map(|s| format!("#{}", s.0))
            }
            _ => None,
        }
    }

    /// The element that goes to an address, or nothing when there is no such place.
    pub fn element(&mut self, to: &str, a: &str) -> Option<String> {
        // It keeps the color of its text, because the one of the links of a theme does not read on every background.
        const TEXT_COLOR: &str = "ext uri=\"{A12FA001-AC4F-418D-AE19-62706E023703}\"><ahyp:hlinkClr xmlns:ahyp=\"http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor\" val=\"tx\"/>";
        const R: &str = "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";
        let color = format!("<{a}extLst><{a}{TEXT_COLOR}</{a}ext></{a}extLst>");
        if let Some(slide) = to.strip_prefix('#') {
            let id = slide.parse::<u32>().ok()?;
            let part = self.slides.iter().find(|s| s.0 == id)?.1.clone();
            let rel = self.table.link_part("slide", &part);
            return Some(format!("<{a}hlinkClick {R} r:id=\"{rel}\" action=\"{JUMP}\">{color}</{a}hlinkClick>"));
        }
        let scheme = to.trim().split(':').next().unwrap_or_default().to_ascii_lowercase();
        if to.trim().is_empty() || matches!(scheme.as_str(), "javascript" | "vbscript" | "data") {
            return None;
        }
        let rel = self.table.link_external("hyperlink", to);
        Some(format!("<{a}hlinkClick {R} r:id=\"{}\">{color}</{a}hlinkClick>", escape_attr(&rel)))
    }
}

impl Deck {
    pub(crate) fn links(&self, part: &str) -> Result<Links> {
        Ok(Links { part: part.to_string(), table: RelTable::new(part, self.rels(part), false), slides: self.order()? })
    }

    pub(crate) fn keep_links(&mut self, links: &Links) -> Result<()> {
        if !links.table.changed() {
            return Ok(());
        }
        let name = rels_path(&links.part);
        // Pictures may have added theirs meanwhile, so these go in one by one.
        let old = self.text(&name)?;
        debug_assert!(parse_rels(&old).len() <= links.table.rels.len());
        self.put(&name, links.table.write(Some(&old)))
    }
}
