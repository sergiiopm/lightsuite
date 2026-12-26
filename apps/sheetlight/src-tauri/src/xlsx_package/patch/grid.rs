//! Rows and cells of a `<sheetData>`, read as slices of the original text so
//! that what does not change is copied byte for byte.

use crate::engine::types::MAX_COLS;
use crate::xlsx_package::xml;

use super::refs::Corner;

/// An element of the grid: `<row …>…</row>` or `<c …>…</c>`.
#[derive(Debug, Clone, Copy)]
pub struct Piece<'a> {
    /// All of it.
    pub text: &'a str,
    /// Its start tag.
    pub tag: &'a str,
    /// What is between its tags.
    pub inner: &'a str,
}

impl<'a> Piece<'a> {
    pub fn attrs(&self) -> &'a str {
        let body = self.tag.trim_end_matches('>').trim_end_matches('/');
        body.find(|c: char| c.is_ascii_whitespace()).map_or("", |at| &body[at..])
    }

    pub fn attr(&self, name: &str) -> Option<&'a str> {
        xml::attr_iter(self.attrs()).find(|(k, _)| *k == name).map(|(_, v)| v)
    }

    pub fn name(&self) -> &'a str {
        let body = &self.tag[1..];
        body.find(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/').map_or(body, |at| &body[..at])
    }
}

/// The elements of `text` one after another (none of them nests in itself).
pub struct Pieces<'a> {
    rest: &'a str,
}

impl<'a> Pieces<'a> {
    pub fn of(text: &'a str) -> Self {
        Pieces { rest: text }
    }
}

impl<'a> Iterator for Pieces<'a> {
    type Item = Piece<'a>;

    fn next(&mut self) -> Option<Piece<'a>> {
        loop {
            let start = memchr::memchr(b'<', self.rest.as_bytes())?;
            let text = &self.rest[start..];
            if text.starts_with("<!--") {
                self.rest = text.find("-->").map_or("", |at| &text[at + 3..]);
                continue;
            }
            let gt = xml::tag_end(text.as_bytes(), 1)?;
            let tag = &text[..gt + 1];
            if tag.ends_with("/>") {
                self.rest = &text[gt + 1..];
                return Some(Piece { text: tag, tag, inner: "" });
            }
            let mut piece = Piece { text, tag, inner: "" };
            let name = piece.name();
            // `</name>`, looked for from the start tag on.
            let mut from = gt + 1;
            // A row has thousands of other end tags inside, so its own is looked for.
            let end_tag = if name.len() < 3 { "</".to_string() } else { format!("</{name}") };
            loop {
                let Some(at) = memchr::memmem::find(&text.as_bytes()[from..], end_tag.as_bytes()).map(|p| p + from) else {
                    self.rest = "";
                    piece.inner = &text[gt + 1..];
                    return Some(piece);
                };
                let after = &text[at + 2..];
                if after.starts_with(name) && after[name.len()..].trim_start().starts_with('>') {
                    let end = at + 2 + after.find('>').unwrap_or(0) + 1;
                    piece.text = &text[..end];
                    piece.inner = &text[gt + 1..at];
                    self.rest = &text[end..];
                    return Some(piece);
                }
                from = at + 2;
            }
        }
    }
}

/// Rows with their 0-based number.
pub fn rows(data: &str) -> impl Iterator<Item = (u32, Piece<'_>)> {
    let mut next = 0;
    Pieces::of(data).map(move |row| {
        let number = row.attr("r").and_then(|r| r.trim().parse::<u32>().ok()).and_then(|r| r.checked_sub(1)).unwrap_or(next);
        next = number + 1;
        (number, row)
    })
}

/// Cells of a row with their 0-based column.
pub fn cells<'a>(row: &Piece<'a>) -> impl Iterator<Item = (u32, Piece<'a>)> {
    let mut next = 0;
    Pieces::of(row.inner).map(move |cell| {
        let col = cell.attr("r").and_then(Corner::parse).and_then(|c| c.col).map_or(next, |(c, _)| c).min(MAX_COLS - 1);
        next = col + 1;
        (col, cell)
    })
}

/// The `<f>` of a cell.
pub fn formula<'a>(cell: &Piece<'a>) -> Option<Piece<'a>> {
    if cell.inner.is_empty() {
        return None;
    }
    Pieces::of(cell.inner).find(|p| xml::local(p.name()) == "f")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_rows_and_cells_as_slices() {
        let data = r#" <row r="2" spans="1:3"><c r="A2" t="s"><v>0</v></c><c r="C2"/></row><!-- <row> --><row/><x:row r="9"><x:c><x:f>A1&gt;1</x:f><x:v>1</x:v></x:c><x:c r="D9" s='2'></x:c></x:row >"#;
        let found: Vec<(u32, Vec<(u32, &str)>)> = rows(data).map(|(n, row)| (n, cells(&row).map(|(c, cell)| (c, cell.inner)).collect())).collect();
        assert_eq!(found, vec![(1, vec![(0, "<v>0</v>"), (2, "")]), (2, vec![]), (8, vec![(0, "<x:f>A1&gt;1</x:f><x:v>1</x:v>"), (3, "")])]);
        let (_, last) = rows(data).last().unwrap();
        let (_, first) = cells(&last).next().unwrap();
        assert_eq!(formula(&first).unwrap().inner, "A1&gt;1");
        assert_eq!(cells(&last).nth(1).unwrap().1.attr("s"), Some("2"));
    }

    #[test]
    fn damaged_text_does_not_panic() {
        for text in ["<row", "<row>", "<row r=\"1\"><c", "<row r=\"x\"><c r=\"\"/></row>", "</row>", "<c></d>"] {
            for (_, row) in rows(text) {
                let _ = cells(&row).count();
            }
        }
    }
}
