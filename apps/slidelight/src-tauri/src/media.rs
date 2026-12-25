//! `http://slidelight-media.localhost/<deck>/<part>`: pictures of a deck, as bytes and never as base64.
//! `/font/<id>` there is a font of Office, read where Office keeps it and copied nowhere.

use tauri::http::{header, Request, Response, StatusCode};

use crate::documents::Store;

pub const SCHEME: &str = "slidelight-media";

const FONTS: &str = "/font/";

pub fn font_address(id: &str) -> String {
    format!("http://{SCHEME}.localhost{FONTS}{id}")
}

pub fn respond(store: &Store, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let builder = Response::builder().header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if let Some(id) = request.uri().path().strip_prefix(FONTS) {
        let response = match pptx::office_font(id) {
            // Fonts are always asked for from another origin, unlike pictures. They are of this PC and say nothing of the deck.
            Some(bytes) => builder.header(header::CONTENT_TYPE, "font/ttf").header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").body(bytes),
            None => builder.status(StatusCode::NOT_FOUND).body(Vec::new()),
        };
        return response.unwrap_or_default();
    }
    let found = request.uri().path().trim_start_matches('/').split_once('/').and_then(|(id, part)| store.media(id, &percent_decode(part)));
    let response = match found {
        Some((bytes, mime)) => builder
            .header(header::CONTENT_TYPE, mime)
            // An SVG opened on its own could run scripts. As an image it never does.
            .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
            .header(header::CACHE_CONTROL, "private, max-age=3600")
            .body(bytes),
        None => builder.status(StatusCode::NOT_FOUND).body(Vec::new()),
    };
    response.unwrap_or_default()
}

/// Undoes `encodeURIComponent`.
pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |at: usize| bytes.get(at).and_then(|b| char::from(*b).to_digit(16));
        if let (b'%', Some(high), Some(low)) = (bytes[i], hex(i + 1), hex(i + 2)) {
            out.push((high * 16 + low) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
