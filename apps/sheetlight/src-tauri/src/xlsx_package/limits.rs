//! What no workbook of Excel has, and would bring the engine down: it reads formulas with
//! recursion, and goes through merged cells one by one.

use memchr::{memchr, memmem, memrchr};

use super::a1;
use super::package::{parse_error, Package};
use crate::engine::types::{EngineError, EngineErrorCode, EngineResult};

/// Of Excel, for what is typed.
const MAX_FORMULA_CHARS: usize = 8192;
const MAX_FUNCTIONS: usize = 65;
const MAX_NESTING: usize = 256;

/// For files, far from what brings the engine down, and more than any program writes.
const MAX_FILE_FORMULA: usize = 32 << 10;
const MAX_FILE_NESTING: usize = 1024;
/// Cells under merged ones, in all the workbook: twenty whole columns.
pub(crate) const MAX_MERGED: u64 = 20 << 20;

/// The endings of the elements that hold formulas.
const FORMULAS: [&[u8]; 7] = [b"</f>", b":f>", b"</formula>", b"</formula1>", b"</formula2>", b"</definedName>", b"olumnFormula>"];

/// How deep the parentheses of a formula go, and how many of them are of functions, outside
/// texts and names of sheets.
fn depth(formula: &str) -> (usize, usize) {
    let (mut open, mut functions) = (Vec::new(), 0);
    let (mut deepest, mut most) = (0, 0);
    let mut quote = None;
    let mut before = b' ';
    for &c in formula.as_bytes() {
        match (quote, c) {
            (Some(q), _) if q == c => quote = None,
            (Some(_), _) => {}
            (None, b'"' | b'\'') => quote = Some(c),
            (None, b'(' | b'{') => {
                let function = c == b'(' && (before.is_ascii_alphanumeric() || before == b'.' || before == b'_');
                open.push(function);
                functions += usize::from(function);
                deepest = deepest.max(open.len());
                most = most.max(functions);
            }
            (None, b')' | b'}') => functions -= usize::from(open.pop() == Some(true)),
            _ => {}
        }
        before = c;
    }
    (deepest, most)
}

/// The limits of Excel for a formula that is typed: over them, it could not open the file.
pub(crate) fn check_typed(formula: &str) -> EngineResult<()> {
    let refuse = |message: &str| Err(EngineError::new(EngineErrorCode::InvalidFormula, message));
    if formula.len() > MAX_FORMULA_CHARS && formula.encode_utf16().count() > MAX_FORMULA_CHARS {
        return refuse("La fórmula es demasiado larga. El máximo son 8192 caracteres, como en Excel.");
    }
    let (nesting, functions) = depth(formula);
    if functions > MAX_FUNCTIONS || nesting > MAX_NESTING {
        return refuse("La fórmula tiene demasiados niveles, unos dentro de otros. El máximo son 64, como en Excel.");
    }
    Ok(())
}

/// Refuses a package that the engine could not read without ending the app.
pub(crate) fn check(package: &Package) -> EngineResult<()> {
    let mut merged = 0;
    for name in package.names().filter(|n| n.ends_with(".xml")) {
        let Some(data) = package.get(name) else { continue };
        for ending in FORMULAS {
            for at in memmem::find_iter(data, ending) {
                formula(data, at)?;
            }
        }
        for at in memmem::find_iter(data, b"mergeCell ") {
            let tag = &data[at..memchr(b'>', &data[at..]).map_or(data.len(), |end| at + end)];
            let range = std::str::from_utf8(tag).ok().and_then(|tag| super::xml::attr(tag.split_once(' ')?.1.trim_end_matches('/'), "ref")).and_then(|r| a1::parse_range(&r));
            merged += range.map_or(0, |r| u64::from(r.r1 - r.r0 + 1) * u64::from(r.c1 - r.c0 + 1));
        }
    }
    if merged > MAX_MERGED {
        return Err(EngineError::new(EngineErrorCode::TooLarge, "El archivo combina más celdas de las que se pueden abrir."));
    }
    Ok(())
}

/// `end` is around the end of the text of a formula.
fn formula(data: &[u8], end: usize) -> EngineResult<()> {
    let end = if data[end..].starts_with(b"</") { end } else { memrchr(b'<', &data[..end]).unwrap_or(0) };
    let Some(open) = memrchr(b'<', &data[..end]) else { return Ok(()) };
    // A comment in a formula would hide part of it. Nobody writes them.
    if data[open..].starts_with(b"<!") {
        return Err(parse_error());
    }
    let text = &data[open..end];
    if text.len() <= MAX_FILE_NESTING {
        return Ok(());
    }
    let coded = memmem::find_iter(text, b"&#").count();
    if text.len() > MAX_FILE_FORMULA || depth(&String::from_utf8_lossy(text)).0 + coded > MAX_FILE_NESTING {
        return Err(EngineError::new(EngineErrorCode::Parse, "El archivo tiene una fórmula más larga o con más niveles de los que admite Excel."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nested(open: &str, close: &str, times: usize) -> String {
        format!("={}1{}", open.repeat(times), close.repeat(times))
    }

    /// Where Excel stops, asked to Excel.
    #[test]
    fn typed_formulas_have_the_limits_of_excel() {
        assert!(check_typed(&nested("ABS(", ")", 65)).is_ok());
        assert!(check_typed(&nested("ABS(", ")", 66)).is_err());
        assert!(check_typed(&nested("(", ")", 256)).is_ok());
        assert!(check_typed(&nested("(", ")", 300)).is_err());
        assert!(check_typed(&format!("=1{}", "+1".repeat(4095))).is_ok());
        assert!(check_typed(&format!("=10{}", "+1".repeat(4095))).is_err());
        assert!(check_typed(&format!("=\"{}\"", "(".repeat(400))).is_ok());
        assert!(check_typed(&format!("=1{}", "+(1)".repeat(400))).is_ok());
    }

    fn package(sheet: &str) -> Package {
        let mut package = Package::default();
        package.set("xl/worksheets/sheet1.xml", sheet.as_bytes().to_vec());
        package
    }

    #[test]
    fn files_with_impossible_formulas_are_refused() {
        let deep = &nested("(", ")", 20_000)[1..];
        for sheet in [
            format!("<c><f>{deep}</f></c>"),
            format!("<c><f t=\"shared\">{deep}</f></c>"),
            format!("<c><f>{}1</f></c>", "&#40;".repeat(2000)),
            format!("<c><f>{}<!-- -->{}</f></c>", "(".repeat(900), "(".repeat(900)),
            format!("<c><f><![CDATA[{deep}]]></f></c>"),
            format!("<cfRule><formula>{deep}</formula></cfRule>"),
            format!("<x14:cfRule><xm:f>{deep}</xm:f></x14:cfRule>"),
            format!("<c><f>1{}</f></c>", "+1".repeat(40_000)),
        ] {
            assert!(check(&package(&sheet)).is_err(), "{}", &sheet[..40]);
        }
        assert!(check(&package("<c><f>SUM(A1:A5)</f></c><c><t>((((</t></c>")).is_ok());
        assert!(check(&package(&format!("<c><is><t>{}</t></is></c>", "(".repeat(20_000)))).is_ok());
    }

    #[test]
    fn huge_merges_are_refused() {
        assert!(check(&package("<mergeCells count=\"1\"><mergeCell ref=\"A20:XFD1048576\"/></mergeCells>")).is_err());
        assert!(check(&package("<mergeCells count=\"2\"><mergeCell ref=\"A:C\"/><mergeCell ref=\"E1:F9\"/></mergeCells>")).is_ok());
    }
}
