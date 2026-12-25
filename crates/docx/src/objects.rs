//! The objects that the model keeps without editing them, drawn to be looked at. Nothing here is written to a file.

use drawing::package::Rel as Link;
use drawing::word::{Document, Object};
use drawing::Host;
use serde_json::Value;

use crate::copies;
use crate::drawing as shapes;
use crate::model::Node;
use crate::ns::rel_kind;
use crate::package::{Rel, RelTable, EXTERNAL};
use crate::session::Session;
use crate::theme::Theme;

/// Draws the objects of a document one by one.
pub struct Objects<'a> {
    session: &'a Session,
    document: Document,
    theme: std::cell::OnceCell<Theme>,
}

impl Session {
    pub fn objects(&self) -> Objects<'_> {
        Objects { session: self, document: Document::new(&Files { session: self, links: None }, &self.main), theme: Default::default() }
    }
}

impl Objects<'_> {
    /// The language of the program, as `es`: Office writes in it the titles of charts that say nothing.
    pub fn speaking(mut self, language: &str) -> Self {
        self.document.language = language.into();
        self
    }

    /// Draws a node by its `xml` or its `raw`, and its `links`. `prefix`: letters and numbers of this object alone, for
    /// the ids of its drawing. None when it cannot be drawn: then its box stays.
    pub fn draw(&self, xml: &str, links: Option<&Value>, prefix: &str) -> Option<Object> {
        // A damaged object must not take the application with it.
        let files = Files { session: self.session, links };
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.document.object(&files, OBJECT, xml, prefix))).ok()?
    }

    /// Draws a `shape` by the attributes of its node, as it would be saved now, and without its text, which has its own
    /// place in the page. `anchor` does not count.
    pub fn shape(&self, attrs: &Value, prefix: &str) -> Option<Object> {
        let node: Node = serde_json::from_value(serde_json::json!({ "type": "shape", "attrs": attrs })).ok()?;
        let mut rels = RelTable::new("", Vec::new(), false);
        let theme = self.theme.get_or_init(|| self.session.theme());
        let xml = shapes::write(&node, node.str("raw"), Some(""), &mut shapes::Out { rels: &mut rels, theme, next_id: &mut 0 })?;
        self.draw(&xml, node.attr("links"), prefix)
    }
}

/// The name of the part that an object is in, whose relationships are its links.
const OBJECT: &str = "object";

struct Files<'a> {
    session: &'a Session,
    links: Option<&'a Value>,
}

impl Files<'_> {
    fn bytes(&self, part: &str) -> Option<Vec<u8>> {
        match self.session.added.get(part) {
            Some(added) => Some(added.data.clone()),
            None => self.session.package.get(part).ok()?,
        }
    }
}

impl Host for Files<'_> {
    fn text(&self, part: &str) -> drawing::error::Result<String> {
        let bytes = self.bytes(part).ok_or_else(|| drawing::error::Error::MissingPart(part.into()))?;
        drawing::package::decode_xml(bytes, part)
    }

    fn rels(&self, part: &str) -> Vec<Link> {
        if part == OBJECT {
            let links = self.links.and_then(Value::as_object).into_iter().flatten();
            return links
                .filter_map(|(id, to)| {
                    let to = to.as_str()?;
                    // `external type address`, see `RelTable::link_of`.
                    let address = to.strip_prefix(EXTERNAL).and_then(|l| l.split_once(' ')).map(|l| l.1);
                    let (target, external) = address.map_or_else(|| (format!("/{to}"), false), |a| (a.to_string(), true));
                    Some(Link { id: id.clone(), rel_type: String::new(), target, external })
                })
                .collect();
        }
        let own = |r: Rel| Link { id: r.id, rel_type: r.rel_type, target: r.target, external: r.external };
        match self.session.added.get(part) {
            Some(added) => added.rels.iter().cloned().map(own).collect(),
            None => self.session.package.rels(part).into_iter().map(own).collect(),
        }
    }

    /// The picture itself, so that the drawing needs nothing else.
    fn picture(&self, part: &str) -> Option<String> {
        let mime = self.session.media(part).ok()??.1;
        let (bytes, mime) = drawing::metafile::drawable(self.bytes(part)?, mime);
        let shown = ["png", "jpeg", "gif", "bmp", "webp", "svg+xml"].iter().any(|t| mime.strip_prefix("image/") == Some(t));
        shown.then(|| format!("data:{mime};base64,{}", base64(&bytes)))
    }

    fn diagram(&self, data: &str) -> Option<String> {
        if let Some(added) = self.session.added.get(data) {
            return added.drawing.clone();
        }
        let package = &self.session.package;
        // The story that has it is not known, and its data says a relationship of that story.
        let main = RelTable::new(&self.session.main, package.rels(&self.session.main), false);
        let stories = main.rels.iter().filter(|r| matches!(rel_kind(&r.rel_type), "header" | "footer" | "footnotes" | "endnotes"));
        let others = stories.filter_map(|r| main.target(&r.id)).map(|part| RelTable::new(&part, package.rels(&part), false));
        let homes = std::iter::once(main.clone()).chain(others.collect::<Vec<_>>());
        homes.filter(|home| home.rels.iter().any(|r| home.target(&r.id).is_some_and(|t| t.eq_ignore_ascii_case(data)))).find_map(|home| Some(copies::drawn(package, data, &home).ok()??.1))
    }

    fn link(&self, part: &str, rel: &str, _: Option<&str>) -> Option<String> {
        self.rels(part).into_iter().find(|r| r.id == rel && r.external).map(|r| r.target)
    }
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for three in bytes.chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - three.len()));
        for i in 0..4 {
            out.push(if i <= three.len() { char::from(LETTERS[(n >> (18 - 6 * i) & 63) as usize]) } else { '=' });
        }
    }
    out
}
