//! Export: CSV writing (delimiter, encoding incl. BOM, decimal separator) and
//! the canonical cell/format walk used to promote the store to a workbook.

use std::io::Write;

use super::data::Data;
use super::parse::Enc;
use super::value::{self, Fmt, Src, Val};
use super::Resolved;
use crate::engine::types::{CellRange, CsvOptions, EngineError, EngineErrorCode, EngineResult};

/// Visits every non-empty cell in row-major order with its canonical input.
pub fn export_cells(data: &Data, visit: &mut dyn FnMut(u32, u32, &str)) {
    let rows = data.row_bound();
    let mut buf = String::new();
    for row in 0..rows {
        for (c, col) in data.cols.iter().enumerate() {
            let val = col.get(row);
            if val.is_empty() {
                continue;
            }
            buf.clear();
            data.write_input(val, &mut buf);
            visit(row, c as u32, &buf);
        }
    }
}

/// Visits maximal vertical runs of cells with a non-General number format
/// (dates, percentages), column by column.
pub fn export_number_formats(data: &Data, visit: &mut dyn FnMut(CellRange, &str)) {
    for (c, col) in data.cols.iter().enumerate() {
        let c = c as u32;
        let mut run: Option<(u32, u32, Fmt)> = None;
        let extent = col.extent();
        for row in 0..=extent {
            let fmt = if row < extent {
                match col.get(row) {
                    Val::Num(_, f, _) if f != Fmt::General => Some(f),
                    _ => None,
                }
            } else {
                None
            };
            let same = matches!((run, fmt), (Some((_, _, rf)), Some(f)) if rf.code() == f.code());
            if same {
                if let Some(r) = run.as_mut() {
                    r.1 = row;
                }
                continue;
            }
            if let Some((r0, r1, f)) = run.take() {
                visit(CellRange { r0, c0: c, r1, c1: c }, f.code());
            }
            if let Some(f) = fmt {
                run = Some((row, row, f));
            }
        }
    }
}

/// Fully resolved CSV output settings.
#[derive(Debug, Clone, Copy)]
pub struct CsvTarget {
    pub enc: Enc,
    pub delim: u8,
    pub decimal: char,
    pub newline: &'static str,
}

impl CsvTarget {
    /// Explicit options win; missing ones fall back to what was detected on open. When the decimal
    /// mark is also the delimiter, those numbers go in quotes.
    pub fn resolve(options: &CsvOptions, detected: Resolved) -> EngineResult<Self> {
        let enc = match options.encoding.as_deref() {
            Some(name) => Enc::from_name(name).ok_or_else(|| EngineError::new(EngineErrorCode::InvalidOp, format!("Codificación no admitida: {name}.")))?,
            None => detected.enc,
        };
        let delim = match options.delimiter.as_deref() {
            Some(",") => b',',
            Some(";") => b';',
            Some("\t") | Some("\\t") | Some("tab") => b'\t',
            Some("|") => b'|',
            Some(other) => return Err(EngineError::new(EngineErrorCode::InvalidOp, format!("Separador no admitido: {other}."))),
            None => detected.delim,
        };
        let decimal = match options.decimal.as_deref() {
            Some(".") => '.',
            Some(",") => ',',
            Some(other) => return Err(EngineError::new(EngineErrorCode::InvalidOp, format!("Separador decimal no admitido: {other}."))),
            None => char::from(detected.decimal),
        };
        Ok(Self { enc, delim, decimal, newline: detected.newline })
    }

    /// Default target for workbooks saved as CSV (Spanish Excel: `;` + `,`, and the mark that tells
    /// Excel it is UTF-8).
    pub fn for_workbook(options: &CsvOptions) -> EngineResult<Self> {
        Self::resolve(options, Resolved::default())
    }
}

/// Encodes UTF-8 text into the target encoding as it is written. A character that the encoding
/// does not have is an `InvalidData` error.
pub struct EncodedWriter<'a> {
    out: std::io::BufWriter<&'a mut dyn Write>,
    enc: Enc,
    scratch: Vec<u8>,
}

impl<'a> EncodedWriter<'a> {
    pub fn new(out: &'a mut dyn Write, enc: Enc) -> std::io::Result<Self> {
        let mut out = std::io::BufWriter::with_capacity(1 << 16, out);
        match enc {
            Enc::Utf8Bom => out.write_all(&[0xEF, 0xBB, 0xBF])?,
            Enc::Utf16Le => out.write_all(&[0xFF, 0xFE])?,
            Enc::Utf16Be => out.write_all(&[0xFE, 0xFF])?,
            Enc::Utf8 | Enc::Windows1252 => {}
        }
        Ok(Self { out, enc, scratch: Vec::new() })
    }

    pub fn write_str(&mut self, text: &str) -> std::io::Result<()> {
        match self.enc {
            Enc::Utf8 | Enc::Utf8Bom => self.out.write_all(text.as_bytes()),
            Enc::Utf16Le => {
                self.scratch.clear();
                for unit in text.encode_utf16() {
                    self.scratch.extend_from_slice(&unit.to_le_bytes());
                }
                self.out.write_all(&self.scratch)
            }
            Enc::Utf16Be => {
                self.scratch.clear();
                for unit in text.encode_utf16() {
                    self.scratch.extend_from_slice(&unit.to_be_bytes());
                }
                self.out.write_all(&self.scratch)
            }
            Enc::Windows1252 => {
                if text.is_ascii() {
                    return self.out.write_all(text.as_bytes());
                }
                self.scratch.clear();
                let mut buf = [0u8; 4];
                for ch in text.chars() {
                    let s = ch.encode_utf8(&mut buf);
                    let (bytes, _, unmappable) = encoding_rs::WINDOWS_1252.encode(s);
                    if unmappable {
                        return Err(std::io::ErrorKind::InvalidData.into());
                    }
                    self.scratch.extend_from_slice(&bytes);
                }
                self.out.write_all(&self.scratch)
            }
        }
    }

    pub fn finish(mut self) -> std::io::Result<()> {
        self.out.flush()
    }
}

pub(crate) fn io(e: std::io::Error) -> EngineError {
    if e.kind() == std::io::ErrorKind::InvalidData {
        return EngineError::new(EngineErrorCode::Unsupported, "Hay caracteres que no existen en la codificación elegida.");
    }
    EngineError::io(format!("No se pudo escribir el CSV: {e}"))
}

/// Appends `field` to `line`, quoting when needed (RFC 4180, and as Excel does).
pub fn push_field(line: &mut String, field: &str, delim: char) {
    let needs = field.contains([delim, '"', '\n', '\r']);
    if needs {
        line.push('"');
        for ch in field.chars() {
            if ch == '"' {
                line.push('"');
            }
            line.push(ch);
        }
        line.push('"');
    } else {
        line.push_str(field);
    }
}

/// CSV text of a value: the one of the file while nobody edits it, and else in full precision with
/// the target decimal separator.
pub(super) fn write_value(data: &Data, val: Val, target: &CsvTarget, out: &mut String) {
    let same_mark = target.decimal == char::from(data.format.decimal);
    match val {
        Val::Empty => {}
        Val::Num(v, fmt, src) => match src.text_id() {
            Some(id) if same_mark || fmt.is_date() => out.push_str(data.strings.get(id)),
            Some(_) => value::write_number_source(v, fmt, Src::PLAIN, target.decimal, false, out),
            None => value::write_number_source(v, fmt, src, target.decimal, same_mark, out),
        },
        Val::Bool(b, src) => out.push_str(match src.text_id() {
            Some(id) => data.strings.get(id),
            None if b => "TRUE",
            None => "FALSE",
        }),
        Val::Text(id) => out.push_str(data.strings.get(id)),
    }
}

/// A number with all its digits and the decimal separator of the target.
pub(crate) fn write_plain(value: f64, target: &CsvTarget, out: &mut String) {
    value::write_number_source(value, Fmt::General, Src::PLAIN, target.decimal, false, out);
}

/// Writes the store as CSV. Rows are padded to the width of the file (like Excel), except the ones
/// that were shorter in it; the line breaks are those of the file.
pub fn write_csv(data: &Data, out: &mut dyn Write, target: CsvTarget) -> EngineResult<()> {
    let mut writer = EncodedWriter::new(out, target.enc).map_err(io)?;
    let delim = char::from(target.delim);
    if let Some(used) = data.used_range() {
        let mut line = String::new();
        let mut field = String::new();
        for row in 0..=used.r1 {
            line.clear();
            let (fields, mut end) = (data.view.least_fields(row), 0);
            for col in 0..(used.c1 + 1).max(data.view.width) {
                if col > 0 {
                    line.push(delim);
                }
                field.clear();
                write_value(data, data.get(row, col), &target, &mut field);
                push_field(&mut line, &field, delim);
                if col < fields || !field.is_empty() {
                    end = line.len();
                }
            }
            line.truncate(end);
            if row < used.r1 || !data.open_end {
                line.push_str(target.newline);
            }
            writer.write_str(&line).map_err(io)?;
        }
    }
    writer.finish().map_err(io)
}
