//! `http://doclight-media.localhost`: images go to the page as bytes, never as base64.
//!
//! `/part/<document>/<media id>` is an image of a `.docx`, `/near/<document>/<relative path>` one next
//! to a Markdown file, and `/font/office/<id>` a font that Office downloaded (see `office_fonts.rs`).

use tauri::http::{header, Request, Response, StatusCode};

use crate::documents::Store;
use crate::error::{Code, Error, Result};
use crate::office_fonts::OfficeFonts;

pub const SCHEME: &str = "doclight-media";

pub fn respond(store: &Store, fonts: &OfficeFonts, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let builder = Response::builder().header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    let response = match find(store, fonts, request.uri().path()) {
        Ok((bytes, mime)) => builder
            .header(header::CONTENT_TYPE, mime)
            // An SVG opened on its own could run scripts. As an image it never does.
            .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
            .header(header::CACHE_CONTROL, "private, max-age=3600")
            .body(bytes),
        Err(e) => {
            let status = if e.code == Code::Unknown { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::NOT_FOUND };
            builder.status(status).body(Vec::new())
        }
    };
    response.unwrap_or_default()
}

fn find(store: &Store, fonts: &OfficeFonts, path: &str) -> Result<(Vec<u8>, String)> {
    let mut steps = path.trim_start_matches('/').splitn(3, '/');
    let (Some(kind), Some(id), Some(rest)) = (steps.next(), steps.next(), steps.next()) else { return Err(Code::NotFound.into()) };
    let name = percent_decode(rest);
    match kind {
        // Any part of the file could be asked for, but only images are served.
        "part" => store.media(id, &name).and_then(|(bytes, mime)| match mime.starts_with("image/") {
            true => Ok((bytes, mime)),
            false => Err(Error::new(Code::NotFound, mime)),
        }),
        "near" => store.near_image(id, &name),
        "font" => fonts.read(&name),
        _ => Err(Code::NotFound.into()),
    }
}

/// Undoes `encodeURIComponent`.
pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |at: usize| bytes.get(at).and_then(|b| char::from(*b).to_digit(16));
        match (bytes[i], hex(i + 1), hex(i + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                i += 3;
            }
            (b, ..) => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;

    #[test]
    fn decodes_paths() {
        assert_eq!(percent_decode("C%3A%5CA%C3%B1o%202026.docx"), "C:\\Año 2026.docx");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%+1é%zz"), "%+1é%zz");
    }

    #[test]
    fn serves_images_and_nothing_else() {
        let dir = Folder::new();
        let store = Store::new(dir.0.clone());
        let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/docx-corpus/files/51-proposal-en.docx");
        let id = store.open(&source, false).unwrap().id;
        let get = |path: &str| {
            let request = Request::builder().uri(format!("http://doclight-media.localhost{path}")).body(Vec::new()).unwrap();
            respond(&store, &OfficeFonts::new(Vec::new()), &request)
        };
        let image = get(&format!("/part/{id}/word%2Fmedia%2Fimage1.png"));
        assert_eq!((image.status().as_u16(), image.headers()["content-type"].to_str().unwrap()), (200, "image/png"));
        assert!(image.body().starts_with(b"\x89PNG"));
        let bad = ["part/ID/word%2Fdocument.xml", "part/ID/none.png", "near/ID/..%2F..%2FREADME.md", "part/x/y", "other/ID/x", "font/office/x", "font/office/..%2Fx", ""];
        for path in bad.map(|p| format!("/{}", p.replace("ID", &id))) {
            assert_eq!(get(&path).status().as_u16(), 404, "{path}");
        }
    }
}
