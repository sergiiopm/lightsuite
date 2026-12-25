//! A small namespace-aware XML tree over borrowed source text.
//!
//! Every node knows its byte range, so untouched content is copied verbatim and
//! edits are applied as splices ([`Patch`]). There is no DTD support at all:
//! documents with a DOCTYPE are rejected, so no entity is ever resolved.

use std::borrow::Cow;
use std::ops::Range;

use crate::ns::{self, Ns};

/// Deeper nesting than any real document; keeps recursive readers bounded.
const MAX_DEPTH: usize = 400;

pub type Id = u32;
const NIL: u32 = u32::MAX;

#[derive(Debug, Clone)]
pub struct Attr<'a> {
    pub name: &'a str,
    pub ns: Ns,
    value: Range<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Root,
    Element,
    Text,
    CData,
}

#[derive(Debug, Clone)]
struct Node<'a> {
    kind: Kind,
    ns: Ns,
    /// Qualified name.
    name: &'a str,
    local: &'a str,
    attrs: Range<u32>,
    scope: u32,
    start: u32,
    end: u32,
    /// Content range between the tags; empty at the end of `<x/>`.
    inner: Range<u32>,
    parent: u32,
    first: u32,
    next: u32,
}

#[derive(Debug, Clone)]
struct Decl<'a> {
    prefix: &'a str,
    uri: Cow<'a, str>,
    ns: Ns,
    parent: u32,
}

#[derive(Debug)]
pub struct Doc<'a> {
    pub src: &'a str,
    nodes: Vec<Node<'a>>,
    attrs: Vec<Attr<'a>>,
    decls: Vec<Decl<'a>>,
    /// Prefixes used without a declaration (fragments and generated parts).
    pub undeclared: Vec<&'a str>,
    lenient: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct XmlError {
    pub message: &'static str,
    pub offset: usize,
}

impl<'a> Doc<'a> {
    /// Parses a complete part.
    pub fn parse(src: &'a str) -> Result<Doc<'a>, XmlError> {
        let doc = Parser::new(src, false).run()?;
        match doc.root() {
            Some(_) => Ok(doc),
            None => Err(XmlError { message: "no root element", offset: 0 }),
        }
    }

    /// Parses zero or more sibling elements. Undeclared prefixes get their
    /// canonical meaning and are listed in `undeclared`.
    pub fn fragment(src: &'a str) -> Result<Doc<'a>, XmlError> {
        Parser::new(src, true).run()
    }

    pub fn root(&self) -> Option<Id> {
        self.elements(0).next()
    }

    fn node(&self, id: Id) -> &Node<'a> {
        &self.nodes[id as usize]
    }

    pub fn is_element(&self, id: Id) -> bool {
        self.node(id).kind == Kind::Element
    }

    pub fn ns(&self, id: Id) -> Ns {
        self.node(id).ns
    }

    pub fn local(&self, id: Id) -> &'a str {
        self.node(id).local
    }

    pub fn is(&self, id: Id, ns: Ns, local: &str) -> bool {
        let n = self.node(id);
        n.ns == ns && n.local == local
    }

    /// Local name when `id` is in the WordprocessingML namespace.
    pub fn w(&self, id: Id) -> Option<&'a str> {
        let n = self.node(id);
        (n.ns == Ns::W && n.kind == Kind::Element).then_some(n.local)
    }

    pub fn parent(&self, id: Id) -> Id {
        self.node(id).parent
    }

    pub fn span(&self, id: Id) -> Range<usize> {
        let n = self.node(id);
        n.start as usize..n.end as usize
    }

    pub fn inner(&self, id: Id) -> Range<usize> {
        let n = self.node(id);
        n.inner.start as usize..n.inner.end as usize
    }

    /// Whether the element was written as `<x/>`.
    pub fn self_closed(&self, id: Id) -> bool {
        let n = self.node(id);
        n.inner.end == n.end
    }

    pub fn children(&self, id: Id) -> Children<'_, 'a> {
        Children { doc: self, next: self.node(id).first }
    }

    pub fn elements(&self, id: Id) -> impl Iterator<Item = Id> + '_ {
        self.children(id).filter(|&c| self.is_element(c))
    }

    pub fn child(&self, id: Id, ns: Ns, local: &str) -> Option<Id> {
        self.children(id).find(|&c| self.is(c, ns, local))
    }

    pub fn wchild(&self, id: Id, local: &str) -> Option<Id> {
        self.child(id, Ns::W, local)
    }

    /// First match in document order, `id` excluded.
    pub fn find(&self, id: Id, ns: Ns, local: &str) -> Option<Id> {
        self.descendants(id).find(|&c| self.is(c, ns, local))
    }

    /// All nodes below `id` in document order.
    pub fn descendants(&self, id: Id) -> impl Iterator<Item = Id> + '_ {
        let end = self.node(id).end;
        // Nodes are stored in document order, so a subtree is contiguous.
        (id + 1..self.nodes.len() as u32).take_while(move |&c| self.node(c).start < end)
    }

    pub fn attrs(&self, id: Id) -> &[Attr<'a>] {
        let r = &self.node(id).attrs;
        &self.attrs[r.start as usize..r.end as usize]
    }

    pub fn attr_value(&self, attr: &Attr<'a>) -> Cow<'a, str> {
        unescape(&self.src[attr.value.start as usize..attr.value.end as usize])
    }

    /// Attribute by namespace and local name.
    pub fn attr(&self, id: Id, ns: Ns, local: &str) -> Option<Cow<'a, str>> {
        self.attrs(id).iter().find(|a| a.ns == ns && local_name(a.name) == local).map(|a| self.attr_value(a))
    }

    /// Unprefixed attribute.
    pub fn plain(&self, id: Id, local: &str) -> Option<Cow<'a, str>> {
        self.attr(id, Ns::None, local)
    }

    /// WordprocessingML attribute; unprefixed ones are accepted too.
    pub fn wattr(&self, id: Id, local: &str) -> Option<Cow<'a, str>> {
        self.attrs(id).iter().find(|a| (a.ns == Ns::W || a.ns == Ns::None) && local_name(a.name) == local).map(|a| self.attr_value(a))
    }

    pub fn val(&self, id: Id) -> Option<Cow<'a, str>> {
        self.wattr(id, "val")
    }

    /// Text of a text node.
    pub fn text(&self, id: Id) -> Option<Cow<'a, str>> {
        let n = self.node(id);
        let raw = &self.src[n.start as usize..n.end as usize];
        match n.kind {
            Kind::Text => Some(unescape(raw)),
            Kind::CData => Some(Cow::Borrowed(raw.strip_prefix("<![CDATA[").and_then(|s| s.strip_suffix("]]>")).unwrap_or(raw))),
            _ => None,
        }
    }

    /// Concatenated direct text of an element.
    pub fn text_of(&self, id: Id) -> Cow<'a, str> {
        let mut out = Cow::Borrowed("");
        for t in self.children(id).filter_map(|c| self.text(c)) {
            if out.is_empty() {
                out = t;
            } else {
                out.to_mut().push_str(&t);
            }
        }
        out
    }

    /// Whether `id` sees exactly the namespace bindings of the root element.
    pub fn in_root_scope(&self, id: Id) -> bool {
        let root = self.root().map_or(0, |r| self.node(r).scope);
        self.node(id).scope == root || self.node(self.node(id).parent).scope == root
    }

    /// Source of an element, standing on its own: bindings other than the
    /// canonical ones are declared on it.
    pub fn raw(&self, id: Id) -> String {
        let span = self.span(id);
        let text = &self.src[span.clone()];
        if self.lenient && self.decls.is_empty() {
            return text.to_string();
        }
        let outer = self.node(self.node(id).parent).scope;
        let mut wanted: Vec<(&str, &str)> = Vec::new();
        if !self.scope_is_canonical(outer) {
            let mut want = |scope: u32, prefix: &'a str| {
                if let Some(d) = self.lookup(scope, prefix) {
                    // Declared outside the fragment?
                    if self.is_outer(outer, d) {
                        let decl = &self.decls[d as usize];
                        let canonical = !prefix.is_empty() && ns::is_canonical(prefix, &decl.uri);
                        if !canonical && !wanted.iter().any(|(p, _)| *p == prefix) && !(prefix.is_empty() && decl.uri.is_empty()) {
                            wanted.push((prefix, &self.decls[d as usize].uri));
                        }
                    }
                }
            };
            for c in std::iter::once(id).chain(self.descendants(id)).filter(|&c| self.is_element(c)) {
                let n = self.node(c);
                want(n.scope, prefix_of(n.name));
                for a in self.attrs(c) {
                    if let Some((p, _)) = a.name.split_once(':') {
                        want(n.scope, p);
                    } else if a.name == "Requires" || a.name == "Ignorable" {
                        let v = &self.src[a.value.start as usize..a.value.end as usize];
                        v.split_ascii_whitespace().for_each(|p| want(n.scope, p));
                    }
                }
            }
        }
        if wanted.is_empty() {
            return text.to_string();
        }
        let at = 1 + self.node(id).name.len();
        let mut out = String::with_capacity(text.len() + 80);
        out.push_str(&text[..at]);
        for (prefix, uri) in wanted {
            let colon = if prefix.is_empty() { "" } else { ":" };
            out.push_str(&format!(" xmlns{colon}{prefix}=\"{}\"", escape_attr(uri)));
        }
        out.push_str(&text[at..]);
        out
    }

    /// Raw source of every child element, concatenated.
    pub fn raw_children(&self, id: Id) -> String {
        self.elements(id).map(|c| self.raw(c)).collect()
    }

    /// The root's own declarations as `(prefix, uri)`.
    pub fn root_decls(&self) -> Vec<(&'a str, &str)> {
        let Some(root) = self.root() else { return Vec::new() };
        let mut out = Vec::new();
        let mut at = self.node(root).scope;
        while at != NIL {
            let d = &self.decls[at as usize];
            out.push((d.prefix, d.uri.as_ref()));
            at = d.parent;
        }
        out
    }

    fn scope_is_canonical(&self, mut scope: u32) -> bool {
        while scope != NIL {
            let d = &self.decls[scope as usize];
            if d.prefix.is_empty() && !d.uri.is_empty() || !d.prefix.is_empty() && !ns::is_canonical(d.prefix, &d.uri) {
                return false;
            }
            scope = d.parent;
        }
        true
    }

    fn is_outer(&self, mut outer: u32, decl: u32) -> bool {
        while outer != NIL {
            if outer == decl {
                return true;
            }
            outer = self.decls[outer as usize].parent;
        }
        false
    }

    fn lookup(&self, mut scope: u32, prefix: &str) -> Option<u32> {
        while scope != NIL {
            let d = &self.decls[scope as usize];
            if d.prefix == prefix {
                return Some(scope);
            }
            scope = d.parent;
        }
        None
    }
}

pub struct Children<'d, 'a> {
    doc: &'d Doc<'a>,
    next: u32,
}

impl Iterator for Children<'_, '_> {
    type Item = Id;
    fn next(&mut self) -> Option<Id> {
        if self.next == NIL {
            return None;
        }
        let id = self.next;
        self.next = self.doc.nodes[id as usize].next;
        Some(id)
    }
}

pub fn local_name(name: &str) -> &str {
    name.split_once(':').map_or(name, |(_, l)| l)
}

fn prefix_of(name: &str) -> &str {
    name.split_once(':').map_or("", |(p, _)| p)
}

struct Parser<'a> {
    src: &'a str,
    b: &'a [u8],
    at: usize,
    doc: Doc<'a>,
    /// Open elements: node id and last child.
    stack: Vec<(u32, u32)>,
    /// Memo of prefix lookups for one scope.
    memo_scope: u32,
    memo: Vec<(&'a str, Ns)>,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str, lenient: bool) -> Parser<'a> {
        let doc = Doc {
            src,
            nodes: Vec::with_capacity(src.len() / 24 + 4),
            attrs: Vec::with_capacity(src.len() / 48 + 4),
            decls: Vec::new(),
            undeclared: Vec::new(),
            lenient,
        };
        Parser { src, b: src.as_bytes(), at: 0, doc, stack: Vec::new(), memo_scope: NIL, memo: Vec::new() }
    }

    fn fail<T>(&self, message: &'static str) -> Result<T, XmlError> {
        Err(XmlError { message, offset: self.at })
    }

    fn push(&mut self, mut node: Node<'a>) -> u32 {
        let id = self.doc.nodes.len() as u32;
        if let Some((parent, last)) = self.stack.last_mut() {
            node.parent = *parent;
            if *last == NIL {
                self.doc.nodes[*parent as usize].first = id;
            } else {
                self.doc.nodes[*last as usize].next = id;
            }
            *last = id;
        }
        self.doc.nodes.push(node);
        id
    }

    fn blank(&self, kind: Kind, start: usize, end: usize) -> Node<'a> {
        Node {
            kind,
            ns: Ns::None,
            name: "",
            local: "",
            attrs: 0..0,
            scope: NIL,
            start: start as u32,
            end: end as u32,
            inner: end as u32..end as u32,
            parent: 0,
            first: NIL,
            next: NIL,
        }
    }

    fn run(mut self) -> Result<Doc<'a>, XmlError> {
        if self.src.len() >= NIL as usize {
            return self.fail("part too large");
        }
        let root = self.blank(Kind::Root, 0, self.src.len());
        self.push(root);
        self.stack.push((0, NIL));
        if self.src.starts_with('\u{feff}') {
            self.at = 3;
        }
        while self.at < self.b.len() {
            if self.b[self.at] != b'<' {
                self.text()?;
                continue;
            }
            match self.b.get(self.at + 1) {
                Some(b'/') => self.close()?,
                Some(b'?') => self.skip("?>")?,
                Some(b'!') if self.src[self.at..].starts_with("<!--") => self.skip("-->")?,
                Some(b'!') if self.src[self.at..].starts_with("<![CDATA[") => {
                    let start = self.at;
                    self.skip("]]>")?;
                    if self.stack.len() == 1 {
                        return self.fail("text outside the root element");
                    }
                    let node = self.blank(Kind::CData, start, self.at);
                    self.push(node);
                }
                Some(b'!') => return self.fail("DTDs are not allowed"),
                Some(_) => self.open()?,
                None => return self.fail("unexpected end"),
            }
        }
        if self.stack.len() != 1 {
            return self.fail("unclosed element");
        }
        if !self.doc.lenient && self.doc.elements(0).count() > 1 {
            return self.fail("more than one root element");
        }
        Ok(self.doc)
    }

    fn skip(&mut self, until: &str) -> Result<(), XmlError> {
        // Past the opening delimiter, so `<!-->` is not taken as a comment.
        let from = self.at + if until == "-->" { 4 } else { 2 };
        match self.src.get(from..).and_then(|s| s.find(until)) {
            Some(i) => {
                self.at = from + i + until.len();
                Ok(())
            }
            None => self.fail("unterminated markup"),
        }
    }

    fn text(&mut self) -> Result<(), XmlError> {
        let start = self.at;
        let len = self.b[start..].iter().position(|&c| c == b'<').unwrap_or(self.b.len() - start);
        self.at += len;
        if self.stack.len() == 1 {
            if self.b[start..self.at].iter().any(|c| !c.is_ascii_whitespace()) {
                self.at = start;
                return self.fail("text outside the root element");
            }
            return Ok(());
        }
        let node = self.blank(Kind::Text, start, self.at);
        self.push(node);
        Ok(())
    }

    fn name(&mut self) -> Result<&'a str, XmlError> {
        let start = self.at;
        while self.at < self.b.len()
            && !matches!(self.b[self.at], b' ' | b'\t' | b'\r' | b'\n' | b'/' | b'>' | b'=' | b'<' | b'"' | b'\'' | b'&')
        {
            self.at += 1;
        }
        if self.at == start {
            return self.fail("expected a name");
        }
        Ok(&self.src[start..self.at])
    }

    fn space(&mut self) {
        while self.b.get(self.at).is_some_and(u8::is_ascii_whitespace) {
            self.at += 1;
        }
    }

    fn open(&mut self) -> Result<(), XmlError> {
        if self.stack.len() > MAX_DEPTH {
            return self.fail("nested too deeply");
        }
        let start = self.at;
        self.at += 1;
        let name = self.name()?;
        let first_attr = self.doc.attrs.len();
        let mut scope = self.stack.last().map_or(NIL, |(p, _)| self.doc.nodes[*p as usize].scope);
        let closed = loop {
            self.space();
            match self.b.get(self.at) {
                Some(b'>') => {
                    self.at += 1;
                    break false;
                }
                Some(b'/') if self.b.get(self.at + 1) == Some(&b'>') => {
                    self.at += 2;
                    break true;
                }
                Some(_) => {
                    let attr = self.name()?;
                    self.space();
                    if self.b.get(self.at) != Some(&b'=') {
                        return self.fail("expected =");
                    }
                    self.at += 1;
                    self.space();
                    let quote = match self.b.get(self.at) {
                        Some(&q @ (b'"' | b'\'')) => q,
                        _ => return self.fail("expected a quoted value"),
                    };
                    self.at += 1;
                    let from = self.at;
                    match self.b[from..].iter().position(|&c| c == quote || c == b'<') {
                        Some(i) if self.b[from + i] == quote => self.at = from + i,
                        _ => return self.fail("unterminated attribute value"),
                    }
                    let value = from as u32..self.at as u32;
                    self.at += 1;
                    let declared = if attr == "xmlns" { Some("") } else { attr.strip_prefix("xmlns:") };
                    if let Some(prefix) = declared {
                        let uri = unescape(&self.src[value.start as usize..value.end as usize]);
                        let ns = ns::classify(&uri);
                        self.doc.decls.push(Decl { prefix, uri, ns, parent: scope });
                        scope = self.doc.decls.len() as u32 - 1;
                    } else {
                        if self.doc.attrs[first_attr..].iter().any(|a| a.name == attr) {
                            return self.fail("duplicate attribute");
                        }
                        self.doc.attrs.push(Attr { name: attr, ns: Ns::None, value });
                    }
                }
                None => return self.fail("unexpected end"),
            }
        };
        let ns = self.resolve(scope, prefix_of(name))?;
        for i in first_attr..self.doc.attrs.len() {
            let attr = self.doc.attrs[i].name;
            if let Some((prefix, _)) = attr.split_once(':') {
                self.doc.attrs[i].ns = self.resolve(scope, prefix)?;
            } else if attr == "Requires" && self.doc.lenient {
                let v = self.doc.attrs[i].value.clone();
                for p in self.src[v.start as usize..v.end as usize].split_ascii_whitespace() {
                    self.resolve(scope, p)?;
                }
            }
        }
        let mut node = self.blank(Kind::Element, start, self.at);
        node.ns = ns;
        node.name = name;
        node.local = local_name(name);
        node.attrs = first_attr as u32..self.doc.attrs.len() as u32;
        node.scope = scope;
        let id = self.push(node);
        if !closed {
            self.stack.push((id, NIL));
        }
        Ok(())
    }

    fn resolve(&mut self, scope: u32, prefix: &'a str) -> Result<Ns, XmlError> {
        if self.memo_scope != scope {
            self.memo_scope = scope;
            self.memo.clear();
        }
        if let Some((_, ns)) = self.memo.iter().find(|(p, _)| *p == prefix) {
            return Ok(*ns);
        }
        let ns = match self.doc.lookup(scope, prefix) {
            Some(d) => self.doc.decls[d as usize].ns,
            None if prefix.is_empty() => Ns::None,
            None if prefix == "xml" => Ns::Xml,
            None if self.doc.lenient => {
                if !self.doc.undeclared.contains(&prefix) {
                    self.doc.undeclared.push(prefix);
                }
                ns::canonical_uri(prefix).map_or(Ns::Other, ns::classify)
            }
            None => return self.fail("undeclared namespace prefix"),
        };
        self.memo.push((prefix, ns));
        Ok(ns)
    }

    fn close(&mut self) -> Result<(), XmlError> {
        let start = self.at;
        self.at += 2;
        let name = self.name()?;
        self.space();
        if self.b.get(self.at) != Some(&b'>') {
            return self.fail("malformed end tag");
        }
        self.at += 1;
        if self.stack.len() == 1 {
            return self.fail("unexpected end tag");
        }
        let (id, _) = self.stack.pop().unwrap_or((0, NIL));
        let node = &mut self.doc.nodes[id as usize];
        if node.name != name {
            self.at = start;
            return self.fail("mismatched end tag");
        }
        node.inner = node.inner.start..start as u32;
        node.end = self.at as u32;
        Ok(())
    }
}

pub fn unescape(s: &str) -> Cow<'_, str> {
    if !s.contains('&') {
        return Cow::Borrowed(s);
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let decoded = rest.find(';').filter(|&e| e <= 12).and_then(|e| {
            let c = match &rest[1..e] {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                name => {
                    let n = name.strip_prefix('#')?;
                    let code = match n.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                        None => n.parse().ok()?,
                    };
                    char::from_u32(code)?
                }
            };
            Some((c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            // Unknown entities stay as literal text; nothing is resolved.
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

fn xml_char(c: char) -> bool {
    !matches!(c, '\0'..='\x08' | '\x0b' | '\x0c' | '\x0e'..='\x1f' | '\u{fffe}' | '\u{ffff}')
}

pub fn escape_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c if xml_char(c) => out.push(c),
            _ => {}
        }
    }
    out
}

pub fn escape_attr(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' => out.push_str("&#9;"),
            '\n' => out.push_str("&#10;"),
            '\r' => out.push_str("&#13;"),
            c if xml_char(c) => out.push(c),
            _ => {}
        }
    }
    out
}

/// Rewrites a part whose prefixes clash with the ones raw fragments rely on
/// (say, `w` bound to something else). `None` when it is fine as it is.
pub fn canonicalize(src: &str) -> Option<String> {
    let doc = Doc::parse(src).ok()?;
    let clash = |d: &Decl| !d.prefix.is_empty() && ns::canonical_uri(d.prefix).is_some() && !ns::is_canonical(d.prefix, &d.uri);
    if !doc.decls.iter().any(clash) {
        return None;
    }
    let mut names: Vec<(String, String)> = Vec::new();
    let mut prefix_for = |uri: &str| -> String {
        if let Some((_, p)) = names.iter().find(|(u, _)| u == uri) {
            return p.clone();
        }
        let p = ns::canonical_prefix(uri).map_or_else(|| format!("ns{}", names.len()), str::to_string);
        names.push((uri.to_string(), p.clone()));
        p
    };
    let mut body = String::with_capacity(src.len() + 256);
    fn walk<'a>(doc: &Doc<'a>, id: Id, out: &mut String, prefix_for: &mut dyn FnMut(&str) -> String) {
        let mut qualify = |scope: u32, name: &str, attr: bool| -> String {
            let (prefix, local) = name.split_once(':').unwrap_or(("", name));
            if prefix == "xml" || (attr && prefix.is_empty()) {
                return name.to_string();
            }
            match doc.lookup(scope, prefix).map(|d| doc.decls[d as usize].uri.as_ref()).filter(|u| !u.is_empty()) {
                Some(uri) => format!("{}:{local}", prefix_for(uri)),
                None => name.to_string(),
            }
        };
        let n = doc.node(id);
        let name = qualify(n.scope, n.name, false);
        out.push_str(&format!("<{name}"));
        for a in doc.attrs(id) {
            let mut value = doc.attr_value(a).into_owned();
            if matches!(local_name(a.name), "Requires" | "Ignorable") {
                value = value
                    .split_whitespace()
                    .map(|p| qualify(n.scope, &format!("{p}:x"), false).trim_end_matches(":x").to_string())
                    .collect::<Vec<_>>()
                    .join(" ");
            }
            out.push_str(&format!(" {}=\"{}\"", qualify(n.scope, a.name, true), escape_attr(&value)));
        }
        out.push('>');
        for c in doc.children(id) {
            match doc.text(c) {
                Some(t) => out.push_str(&escape_text(&t)),
                None => walk(doc, c, out, prefix_for),
            }
        }
        out.push_str(&format!("</{name}>"));
    }
    walk(&doc, doc.root()?, &mut body, &mut prefix_for);
    let at = body.find([' ', '>'])?;
    let decls: String = names.iter().map(|(u, p)| format!(" xmlns:{p}=\"{}\"", escape_attr(u))).collect();
    body.insert_str(at, &decls);
    Some(format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n{body}"))
}

/// Checks a generated part and declares on its root the canonical prefixes it
/// uses but does not declare yet.
pub fn seal(xml: String, strict: bool) -> Result<String, XmlError> {
    let doc = Doc::fragment(&xml)?;
    let Some(root) = doc.root() else { return Err(XmlError { message: "no root element", offset: 0 }) };
    let mut missing = doc.undeclared.clone();
    if missing.is_empty() {
        drop(doc);
        return Ok(xml);
    }
    let ignorable: Vec<&str> = missing.iter().copied().filter(|p| ns::is_ignorable(p)).collect();
    let declared = doc.root_decls().iter().any(|(p, _)| *p == "mc");
    if !ignorable.is_empty() && !declared && !missing.contains(&"mc") {
        missing.push("mc");
    }
    let mut patch = Patch::new(&doc);
    let mut decls = String::new();
    for p in missing {
        let uri = if strict { ns::strict_uri(p) } else { None }.or_else(|| ns::canonical_uri(p));
        let Some(uri) = uri else { return Err(XmlError { message: "undeclared namespace prefix", offset: 0 }) };
        decls.push_str(&format!(" xmlns:{p}=\"{uri}\""));
    }
    let at = doc.span(root).start + 1 + doc.node(root).name.len();
    patch.replace(at..at, decls);
    if !ignorable.is_empty() {
        let before = doc.attr(root, Ns::Mc, "Ignorable").unwrap_or_default();
        patch.set_attr(root, "mc:Ignorable", format!("{before} {}", ignorable.join(" ")).trim());
    }
    Ok(patch.finish())
}

/// Splices over a parsed document. Everything not mentioned stays verbatim.
pub struct Patch<'d, 'a> {
    doc: &'d Doc<'a>,
    edits: Vec<(Range<usize>, String)>,
}

impl<'d, 'a> Patch<'d, 'a> {
    pub fn new(doc: &'d Doc<'a>) -> Self {
        Patch { doc, edits: Vec::new() }
    }

    pub fn replace(&mut self, range: Range<usize>, with: impl Into<String>) {
        self.edits.push((range, with.into()));
    }

    pub fn remove(&mut self, id: Id) {
        self.replace(self.doc.span(id), "");
    }

    /// Sets an attribute given its qualified name; matching ignores the prefix.
    pub fn set_attr(&mut self, id: Id, name: &str, value: &str) {
        let local = local_name(name);
        let prefixed = name.contains(':');
        let value = escape_attr(value);
        let found = self.doc.attrs(id).iter().find(|a| local_name(a.name) == local && (a.ns != Ns::None) == prefixed);
        if let Some(a) = found {
            self.replace(a.value.start as usize..a.value.end as usize, value);
        } else {
            let at = self.doc.span(id).start + 1 + self.doc.node(id).name.len();
            self.replace(at..at, format!(" {name}=\"{value}\""));
        }
    }

    /// Replaces the content of an element, expanding `<x/>` when needed.
    pub fn set_inner(&mut self, id: Id, content: &str) {
        if self.doc.self_closed(id) {
            let end = self.doc.span(id).end;
            self.replace(end - 2..end, format!(">{content}</{}>", self.doc.node(id).name));
        } else {
            self.replace(self.doc.inner(id), content);
        }
    }

    /// Inserts before the end tag.
    pub fn append(&mut self, id: Id, content: &str) {
        if self.doc.self_closed(id) {
            self.set_inner(id, content);
        } else {
            let at = self.doc.inner(id).end;
            self.replace(at..at, content);
        }
    }

    pub fn is_empty(&self) -> bool {
        self.edits.is_empty()
    }

    /// Removes and returns the edits that fall inside `range`.
    pub fn take_within(&mut self, range: Range<usize>) -> Vec<(Range<usize>, String)> {
        let (inside, outside) =
            std::mem::take(&mut self.edits).into_iter().partition(|(r, _)| r.start >= range.start && r.end <= range.end);
        self.edits = outside;
        inside
    }

    pub fn finish(mut self) -> String {
        // Stable, so insertions at one point keep their order.
        self.edits.sort_by_key(|(r, _)| (r.start, r.end));
        let src = self.doc.src;
        let mut out = String::with_capacity(src.len() + self.edits.iter().map(|(_, s)| s.len()).sum::<usize>());
        let mut at = 0;
        for (range, with) in &self.edits {
            // An edit inside an already replaced range is moot.
            if range.start < at {
                continue;
            }
            out.push_str(&src[at..range.start]);
            out.push_str(with);
            at = range.end;
        }
        out.push_str(&src[at..]);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_any_prefix_and_both_namespace_families() {
        for uri in ["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"] {
            let src = format!("<?xml version='1.0'?><!-- c --><q:document xmlns:q='{uri}'><q:p q:id='1&amp;2'/>t</q:document>");
            let doc = Doc::parse(&src).unwrap();
            let root = doc.root().unwrap();
            assert_eq!(doc.w(root), Some("document"));
            let p = doc.wchild(root, "p").unwrap();
            assert_eq!(doc.wattr(p, "id").unwrap(), "1&2");
            assert!(doc.raw(p).starts_with(&format!("<q:p xmlns:q=\"{uri}\"")), "{}", doc.raw(p));
        }
    }

    #[test]
    fn rejects_malformed_and_dtd() {
        for bad in [
            "",
            "x",
            "<a>",
            "<a></b>",
            "<a b></a>",
            "<a b='1' b='2'/>",
            "<a/><b/>",
            "<a b='<'/>",
            "<!DOCTYPE a [<!ENTITY x SYSTEM 'file:///c:/x'>]><a>&x;</a>",
            "<",
            "<a",
            "<a b",
            "<a b=",
            "<a b='",
            "</a>",
            "<x:a/>",
            "<!--",
            "<a><![CDATA[</a>",
        ] {
            assert!(Doc::parse(bad).is_err(), "{bad}");
        }
        let deep = "<a>".repeat(5000);
        assert!(Doc::parse(&deep).is_err());
    }

    #[test]
    fn patches_leave_the_rest_verbatim() {
        let doc = Doc::parse("<a  x='1'><b/><c>t</c></a>").unwrap();
        let root = doc.root().unwrap();
        let mut p = Patch::new(&doc);
        p.set_attr(root, "x", "\"2");
        p.set_attr(root, "y", "3");
        p.append(doc.elements(root).next().unwrap(), "<d/>");
        p.append(root, "<e/>");
        assert_eq!(p.finish(), "<a y=\"3\"  x='&quot;2'><b><d/></b><c>t</c><e/></a>");
    }

    #[test]
    fn canonical_prefixes_stay_implicit() {
        let src = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:z="urn:z"><w:p z:k="1"/><w:p/></w:document>"#;
        let doc = Doc::parse(src).unwrap();
        let ps: Vec<_> = doc.elements(doc.root().unwrap()).map(|p| doc.raw(p)).collect();
        assert_eq!(ps, [r#"<w:p xmlns:z="urn:z" z:k="1"/>"#, "<w:p/>"]);
        let f = Doc::fragment("<w:p><q:r/></w:p><w:p/>").unwrap();
        assert_eq!(f.undeclared, ["w", "q"]);
    }

    #[test]
    fn unescapes_without_resolving_entities() {
        assert_eq!(unescape("a&#x41;&#66;&lt;&foo;&"), "aAB<&foo;&");
        assert_eq!(unescape("&#xD800;"), "&#xD800;");
    }
}
