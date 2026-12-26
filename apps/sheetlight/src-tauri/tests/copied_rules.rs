//! Conditional formats and validations of the cells that are copied, filled and cleared. What is
//! expected was measured in Excel 16 with the same steps.

mod common;

use std::collections::BTreeSet;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use common::actor::{scratch_dir, Actor};
use common::book::book_with_styles;
use common::parse_a1;
use sheetlight_lib::engine::types::*;

/// Fills of the formats: red for the first rule, green for the third one.
const STYLES: &str = "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"1\"><fill><patternFill patternType=\"none\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs><cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles><dxfs count=\"2\"><dxf><fill><patternFill><bgColor rgb=\"FFFF0000\"/></patternFill></fill></dxf><dxf><fill><patternFill><bgColor rgb=\"FF00FF00\"/></patternFill></fill></dxf></dxfs>";

/// Every cell with its row by its column. In A1:A5, `=$B1>A1` and a validation of 7; in B1:B5, a bar;
/// in D1:D9, what is a 5, and a validation of 8.
fn rules() -> String {
    let rows: String = (1..=12)
        .map(|r| {
            let cells: String = (1..=12u8).map(|c| format!("<c r=\"{}{r}\"><v>{}</v></c>", char::from(b'A' + c - 1), r * u32::from(c))).collect();
            format!("<row r=\"{r}\">{cells}</row>")
        })
        .collect();
    let x14 = "xmlns:x14=\"http://schemas.microsoft.com/office/spreadsheetml/2009/9/main\"";
    let id = "{DA7ABA51-AAAA-BBBB-0003-000000000001}";
    format!(
        "<sheetData>{rows}</sheetData>\
         <conditionalFormatting sqref=\"A1:A5\"><cfRule type=\"expression\" dxfId=\"0\" priority=\"1\"><formula>$B1&gt;A1</formula></cfRule></conditionalFormatting>\
         <conditionalFormatting sqref=\"B1:B5\"><cfRule type=\"dataBar\" priority=\"2\"><dataBar><cfvo type=\"min\"/><cfvo type=\"max\"/><color rgb=\"FF638EC6\"/></dataBar><extLst><ext {x14} uri=\"{{B025F937-C7B1-47D3-B67F-A62EFF666E3E}}\"><x14:id>{id}</x14:id></ext></extLst></cfRule></conditionalFormatting>\
         <conditionalFormatting sqref=\"D1:D9\"><cfRule type=\"cellIs\" dxfId=\"1\" priority=\"3\" operator=\"equal\"><formula>5</formula></cfRule></conditionalFormatting>\
         <dataValidations count=\"2\"><dataValidation type=\"whole\" operator=\"greaterThan\" showErrorMessage=\"1\" sqref=\"A1:A5\"><formula1>7</formula1></dataValidation><dataValidation type=\"whole\" operator=\"greaterThan\" showErrorMessage=\"1\" sqref=\"D1:D9\"><formula1>8</formula1></dataValidation></dataValidations>\
         <extLst><ext {x14} uri=\"{{78C0D931-6437-407d-A8EE-F0AAD7539E65}}\"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm=\"http://schemas.microsoft.com/office/excel/2006/main\"><x14:cfRule type=\"dataBar\" id=\"{id}\"><x14:dataBar minLength=\"0\" maxLength=\"100\" gradient=\"0\"><x14:cfvo type=\"autoMin\"/><x14:cfvo type=\"autoMax\"/><x14:negativeFillColor rgb=\"FFFF0000\"/><x14:axisColor rgb=\"FF000000\"/></x14:dataBar></x14:cfRule><xm:sqref>B1:B5</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>"
    )
}

fn part(path: &Path, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    std::io::read_to_string(zip.by_name(name).unwrap()).unwrap()
}

fn range(text: &str) -> CellRange {
    let (a, b) = text.split_once(':').unwrap_or((text, text));
    let (a, b) = (parse_a1(a), parse_a1(b));
    CellRange { r0: a.row, c0: a.col, r1: b.row, c1: b.col }
}

/// The cells of `A1:A5 B3`.
fn cells(text: &str) -> BTreeSet<(u32, u32)> {
    text.split_whitespace().map(range).flat_map(|r| (r.r0..=r.r1).flat_map(move |row| (r.c0..=r.c1).map(move |col| (row, col)))).collect()
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let rest = &text[text.find(start)? + start.len()..];
    Some(&rest[..rest.find(end)?])
}

type Rules = Vec<(BTreeSet<(u32, u32)>, String)>;

/// The text of a sheet of a file, by its place, from 1.
fn sheet_text(path: &Path, place: u32) -> String {
    let workbook = part(path, "xl/workbook.xml");
    let id = between(workbook.split("<sheet ").nth(place as usize).unwrap(), "r:id=\"", "\"").unwrap();
    let rels = part(path, "xl/_rels/workbook.xml.rels");
    let rel = rels.split("<Relationship ").find(|rel| rel.contains(&format!("Id=\"{id}\""))).unwrap();
    part(path, &format!("xl/{}", between(rel, "Target=\"", "\"").unwrap().trim_start_matches("/xl/")))
}

/// What a sheet of a file has: its formats, the first that counts first, and its validations. Of a
/// bar, its second half has to be there and say the same cells.
fn written(path: &Path, sheet: u32) -> (Rules, Rules) {
    let text = sheet_text(path, sheet);
    let mut formats = Vec::new();
    for piece in text.split("<conditionalFormatting ").skip(1) {
        let sqref = between(piece, "sqref=\"", "\"").unwrap();
        let priority: u32 = between(piece, "priority=\"", "\"").unwrap().parse().unwrap();
        let what = between(piece, "<formula>", "</formula>").map_or_else(|| "bar".to_string(), |f| f.replace("&gt;", ">"));
        if what == "bar" {
            let id = between(piece, "<x14:id>", "</x14:id>").unwrap();
            let halves: Vec<&str> = text.split("<x14:conditionalFormatting ").skip(1).filter(|half| half.contains(&format!("id=\"{id}\""))).collect();
            assert_eq!(halves.len(), 1, "{id} in {text}");
            assert_eq!(between(halves[0], "<xm:sqref>", "</xm:sqref>"), Some(sqref));
        }
        formats.push((priority, (cells(sqref), what)));
    }
    formats.sort();
    let mut validations: Rules = text.split("<dataValidation ").skip(1).map(|piece| (cells(between(piece, "sqref=\"", "\"").unwrap()), between(piece, "<formula1>", "</formula1>").unwrap().to_string())).collect();
    validations.sort_by(|a, b| a.1.cmp(&b.1));
    // Excel says how many there are, and it is asked here too.
    if let Some(count) = between(&text, "<dataValidations count=\"", "\"") {
        assert_eq!(count.parse::<usize>().unwrap(), validations.len());
    }
    let priorities: BTreeSet<u32> = formats.iter().map(|f| f.0).collect();
    assert_eq!(priorities.len(), formats.len(), "{text}");
    (formats.into_iter().map(|f| f.1).collect(), validations)
}

/// `A1:A5 =$B1>A1 | B1:B5 bar`.
fn said(text: &str) -> Rules {
    text.split(" | ").filter(|t| !t.is_empty()).map(|rule| { let (at, what) = rule.rsplit_once(' ').unwrap(); (cells(at), what.trim_start_matches('=').to_string()) }).collect()
}

/// The validations of the same cells are one or several in Excel: what counts is each cell.
fn by_cell(rules: Rules) -> BTreeSet<((u32, u32), String)> {
    rules.into_iter().flat_map(|(cells, what)| cells.into_iter().map(move |c| (c, what.clone()))).collect()
}

/// The app keeps its last copies, and forgets them if several tests copy at once.
static ONE: Mutex<()> = Mutex::new(());

struct Book {
    _turn: MutexGuard<'static, ()>,
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
    other: SheetId,
}

impl Book {
    fn open() -> Book {
        let turn = ONE.lock().unwrap_or_else(PoisonError::into_inner);
        let path = book_with_styles("copied-rules", &rules(), Some(STYLES));
        let actor = Actor::start();
        let info = actor.open(&path).unwrap();
        let sheet = info.sheets[0].id;
        actor.apply(info.doc, vec![EngineOp::AddSheet { name: Some("Otra".into()), index: None }]).unwrap();
        let other = actor.info(info.doc).sheets.iter().find(|s| s.name == "Otra").unwrap().id;
        Book { _turn: turn, actor, doc: info.doc, sheet, other }
    }

    fn apply(&self, op: EngineOp) {
        self.actor.apply(self.doc, vec![op]).unwrap();
    }

    fn copy(&self, from: &str) -> u32 {
        let (doc, sheet, from) = (self.doc, self.sheet, range(from));
        self.actor.call(move |s| s.copy(doc, sheet, from)).unwrap().clip_id
    }

    fn paste(&self, from: &str, to: (SheetId, &str), mode: PasteMode, cut: bool) {
        let clip_id = self.copy(from);
        self.apply(EngineOp::Paste { sheet: to.0, target: range(to.1), source: PasteSource::Internal { clip_id, cut }, mode });
    }

    fn all(&self, from: &str, to: &str) {
        self.paste(from, (self.sheet, to), PasteMode::All, false);
    }

    fn fill(&self, source: &str, target: &str) {
        self.apply(EngineOp::Fill { sheet: self.sheet, source: range(source), target: range(target), copy: false });
    }

    fn clear(&self, what: ClearWhat) {
        self.apply(EngineOp::Clear { sheet: self.sheet, ranges: vec![range("A2:B3")], what });
    }

    fn saved(&self) -> std::path::PathBuf {
        save(&self.actor, self.doc)
    }

    /// The fills and the bars that are seen in 12 rows and columns.
    fn looks(&self, sheet: SheetId) -> Vec<(Option<String>, Option<CellMark>)> {
        looks(&self.actor, self.doc, sheet)
    }

    fn check(&self, name: &str, formats: &str, validations: &str) {
        self.check_sheet(name, 1, self.sheet, formats, validations);
    }

    /// The file says it, and it looks the same before saving and when it is opened again.
    fn check_sheet(&self, name: &str, number: u32, sheet: SheetId, formats: &str, validations: &str) {
        let path = self.saved();
        let (are, valid) = written(&path, number);
        assert_eq!(are, said(formats), "{name}");
        assert_eq!(by_cell(valid), by_cell(said(validations)), "{name}");
        let again = self.actor.open(&path).unwrap();
        assert_eq!(looks(&self.actor, again.doc, again.sheets[number as usize - 1].id), self.looks(sheet), "{name}");
        self.actor.close(again.doc);
    }
}

fn save(actor: &Actor, doc: DocumentId) -> std::path::PathBuf {
    let path = scratch_dir("copied-rules-saved").join("libro.xlsx");
    actor.save_as(doc, &path, SaveFormat::Xlsx);
    path
}

fn looks(actor: &Actor, doc: DocumentId, sheet: SheetId) -> Vec<(Option<String>, Option<CellMark>)> {
    (0..12).flat_map(|row| (0..12).map(move |col| (row, col))).map(|(row, col)| { let (style, mark) = actor.drawn(doc, sheet, row, col); (style.fill, mark) }).collect()
}

/// What Excel leaves after each step, from the same workbook: how it is done, formats and validations.
type Case = (&'static str, fn(&Book), &'static str, &'static str);

/// Pasting one row over and over next to the last one leaves one rule, not one for each time.
const CASES: &[Case] = &[
    ("copied", |b| b.all("A1:B5", "G1"), "G1:G5 =$B1>G1 | H1:H5 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 G1:G5 7 | D1:D9 8"),
    ("over more cells", |b| b.all("A2:B3", "G1:H4"), "G1:G4 =$B1>G1 | H1:H4 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 G1:G4 7 | D1:D9 8"),
    ("one over several", |b| b.all("A2", "G1:G4"), "G1:G4 =$B1>G1 | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 G1:G4 7 | D1:D9 8"),
    ("cells without rules", |b| b.all("F1:F3", "D2"), "A1:A5 =$B1>A1 | B1:B5 bar | D1 D5:D9 =5", "A1:A5 7 | D1 D5:D9 8"),
    ("over others", |b| b.all("A1:A3", "D2"), "D2:D4 =$B2>D2 | A1:A5 =$B1>A1 | B1:B5 bar | D1 D5:D9 =5", "A1:A5 D2:D4 7 | D1 D5:D9 8"),
    ("only formats", |b| b.paste("A1:B3", (b.sheet, "D2"), PasteMode::Formats, false), "D2:D4 =$B2>D2 | E2:E4 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1 D5:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("formats of cells without rules", |b| b.paste("F1:F3", (b.sheet, "D2"), PasteMode::Formats, false), "A1:A5 =$B1>A1 | B1:B5 bar | D1 D5:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("with the painter", |b| b.apply(EngineOp::CopyFormat { sheet: b.sheet, source: range("A1:B3"), targets: vec![range("D2")] }), "D2:D4 =$B2>D2 | E2:E4 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1 D5:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("only formulas", |b| b.paste("A1:A3", (b.sheet, "D2"), PasteMode::Formulas, false), "A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("only values", |b| b.paste("A1:A3", (b.sheet, "D2"), PasteMode::Values, false), "A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("rows as columns", |b| b.paste("A1:B3", (b.sheet, "G1"), PasteMode::Transpose, false), "G1:I1 =$B1>G1 | G2:I2 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 G1:I1 7 | D1:D9 8"),
    ("over themselves", |b| b.all("A1:B5", "A3"), "A1:A7 =$B1>A1 | B1:B7 bar | D1:D9 =5", "A1:A7 7 | D1:D9 8"),
    ("just under", |b| b.all("A1:B5", "A6"), "A1:A10 =$B1>A1 | B1:B10 bar | D1:D9 =5", "A1:A10 7 | D1:D9 8"),
    ("under, with a gap", |b| b.all("A1:B5", "A7"), "A7:A11 =$B7>A7 | B7:B11 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 A7:A11 7 | D1:D9 8"),
    ("one row after another", |b| [("A5:B5", "A6"), ("A5:B5", "A7"), ("A5:B5", "A8")].iter().for_each(|(from, to)| b.all(from, to)), "A1:A8 =$B1>A1 | B1:B8 bar | D1:D9 =5", "A1:A8 7 | D1:D9 8"),
    ("one row before another", |b| [("A5:B5", "A8"), ("A5:B5", "A7"), ("A5:B5", "A6")].iter().for_each(|(from, to)| b.all(from, to)), "A7 =$B7>A7 | B7 bar | A8 =$B8>A8 | B8 bar | A1:A6 =$B1>A1 | B1:B6 bar | D1:D9 =5", "A1:A8 7 | D1:D9 8"),
    ("beside", |b| b.all("A1:A5", "B1"), "B1:B5 =$B1>B1 | A1:A5 =$B1>A1 | D1:D9 =5", "A1:B5 7 | D1:D9 8"),
    ("a bar beside", |b| b.all("B1:B5", "C1"), "C1:C5 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("three times", |b| [("A1:B5", "G1"), ("A1:B5", "G6"), ("A1:B5", "G12")].iter().for_each(|(from, to)| b.all(from, to)), "G12:G16 =$B12>G12 | H12:H16 bar | G6:G10 =$B6>G6 | H6:H10 bar | G1:G5 =$B1>G1 | H1:H5 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 G1:G10 G12:G16 7 | D1:D9 8"),
    ("twice in a place", |b| [("A1:B5", "G1"), ("A1:B5", "G1")].iter().for_each(|(from, to)| b.all(from, to)), "G1:G5 =$B1>G1 | H1:H5 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 G1:G5 7 | D1:D9 8"),
    ("some of the cells, under", |b| b.all("A2:A3", "A6"), "A1:A7 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A7 7 | D1:D9 8"),
    ("a rule without references", |b| b.all("D1:D3", "C1"), "C1:C3 =5 | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 7 | C1:C3 D1:D9 8"),
    ("filled down", |b| b.fill("A5:B5", "A5:B7"), "A1:A7 =$B1>A1 | B1:B7 bar | D1:D9 =5", "A1:A7 7 | D1:D9 8"),
    ("filled inside", |b| b.fill("A2:B2", "A2:B3"), "A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("filled without rules", |b| b.fill("C1:C3", "C1:D3"), "A1:A5 =$B1>A1 | B1:B5 bar | D4:D9 =5", "A1:A5 7 | D4:D9 8"),
    ("filled to the right", |b| b.fill("B1:B5", "B1:C5"), "A1:A5 =$B1>A1 | B1:C5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("dragged down", |b| b.fill("A4:A5", "A4:A8"), "A1:A8 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A8 7 | D1:D9 8"),
    ("dragged to the right", |b| b.fill("A3", "A3:F3"), "A1:A5 B3:F3 =$B1>A1 | B1:B2 B4:B5 bar | D1:D2 D4:D9 =5", "A1:A5 B3:F3 7 | D1:D2 D4:D9 8"),
    ("one of two", |b| b.fill("D9:D10", "D9:D12"), "A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 D11 =5", "A1:A5 7 | D1:D9 D11 8"),
    ("formats cleared", |b| b.clear(ClearWhat::Formats), "A1 A4:A5 =$B1>A1 | B1 B4:B5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("all cleared", |b| b.clear(ClearWhat::All), "A1 A4:A5 =$B1>A1 | B1 B4:B5 bar | D1:D9 =5", "A1 A4:A5 7 | D1:D9 8"),
    ("contents cleared", |b| b.clear(ClearWhat::Contents), "A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 7 | D1:D9 8"),
    ("inserted copied", |b| {
        let clip_id = b.copy("A2:B3");
        let insert = EngineOp::InsertCells { sheet: b.sheet, range: range("A8:B9"), shift: ShiftDir::Down };
        let paste = EngineOp::Paste { sheet: b.sheet, target: range("A8"), source: PasteSource::Internal { clip_id, cut: false }, mode: PasteMode::All };
        b.actor.apply(b.doc, vec![insert, paste]).unwrap();
    }, "A8:A9 =$B8>A8 | B8:B9 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5", "A1:A5 A8:A9 7 | D1:D9 8"),
];

#[test]
fn copies_have_the_rules_that_excel_gives_them() {
    for (name, act, formats, validations) in CASES {
        let book = Book::open();
        let before = book.looks(book.sheet);
        act(&book);
        book.check(name, formats, validations);
        let after = book.looks(book.sheet);
        while book.actor.info(book.doc).can_undo {
            book.actor.undo(book.doc);
        }
        assert_eq!(book.looks(book.sheet), before, "{name}, undone");
        while book.actor.info(book.doc).can_redo {
            book.actor.redo(book.doc);
        }
        assert_eq!(book.looks(book.sheet), after, "{name}, done again");
        book.check(name, formats, validations);
    }
}

const RULES: &str = "A1:A5 =$B1>A1 | B1:B5 bar | D1:D9 =5";
const VALIDATIONS: &str = "A1:A5 7 | D1:D9 8";

#[test]
fn rules_go_to_other_sheets() {
    let book = Book::open();
    book.paste("A2:B3", (book.other, "G1"), PasteMode::All, false);
    book.paste("A2:B3", (book.other, "G3"), PasteMode::All, false);
    let here = "G3:G4 =$B3>G3 | H3:H4 bar | G1:G2 =$B1>G1 | H1:H2 bar";
    book.check_sheet("other sheet", 2, book.other, here, "G1:G4 7");
    book.check("the first one", RULES, VALIDATIONS);
    // They follow what happens there, and what is copied from there.
    book.apply(EngineOp::InsertRows { sheet: book.other, index: 0, count: 2 });
    let (doc, other) = (book.doc, book.other);
    let clip_id = book.actor.call(move |s| s.copy(doc, other, range("G3:H4"))).unwrap().clip_id;
    book.apply(EngineOp::Paste { sheet: other, target: range("A3"), source: PasteSource::Internal { clip_id, cut: false }, mode: PasteMode::All });
    let all = "A3:A4 =$B3>A3 | B3:B4 bar | G5:G6 =$B5>G5 | H5:H6 bar | G3:G4 =$B3>G3 | H3:H4 bar";
    book.check_sheet("copied again", 2, book.other, all, "A3:A4 G3:G6 7");
    // Without the sheet that they come from.
    book.apply(EngineOp::DeleteSheet { sheet: book.sheet });
    book.check_sheet("alone", 1, book.other, all, "A3:A4 G3:G6 7");
}

#[test]
fn rules_that_are_cut_leave_nothing() {
    let book = Book::open();
    book.paste("A1:B5", (book.other, "G1"), PasteMode::All, true);
    book.check("cut", "D1:D9 =5", "D1:D9 8");
    book.check_sheet("there", 2, book.other, "G1:G5 =$H1>G1 | H1:H5 bar", "G1:G5 7");
    book.actor.undo(book.doc);
    book.check("undone", RULES, VALIDATIONS);
    book.paste("A1:B5", (book.sheet, "G1"), PasteMode::All, true);
    book.check("in the same sheet", "G1:G5 =$H1>G1 | H1:H5 bar | D1:D9 =5", "G1:G5 7 | D1:D9 8");
}

#[test]
fn a_copy_of_a_sheet_has_the_copied_rules() {
    let book = Book::open();
    book.all("A1:B5", "G1");
    book.paste("A2:B3", (book.other, "G1"), PasteMode::All, false);
    book.apply(EngineOp::DuplicateSheet { sheet: book.sheet });
    let copy = book.actor.info(book.doc).sheets[1].id;
    let formats = format!("G1:G5 =$B1>G1 | H1:H5 bar | {RULES}");
    book.all("D1:D9", "J1");
    let path = book.saved();
    assert_eq!(written(&path, 2).0, said(&formats));
    let again = book.actor.open(&path).unwrap();
    assert_eq!(looks(&book.actor, again.doc, again.sheets[1].id), book.looks(copy));
}

#[test]
fn rules_go_to_other_workbooks() {
    let book = Book::open();
    // Another one, with other formats, whose number 0 is not the one of the first.
    let styles = STYLES.replace("FFFF0000", "FF0000FF").replace("FF00FF00", "FF00FFFF");
    let path = book_with_styles("copied-rules-there", &rules(), Some(&styles));
    let there = book.actor.open(&path).unwrap();
    let sheet = there.sheets[0].id;
    let clip_id = book.copy("A1:B5");
    let paste = |doc: DocumentId, sheet: SheetId| {
        book.actor.apply(doc, vec![EngineOp::Paste { sheet, target: range("D2"), source: PasteSource::Internal { clip_id, cut: false }, mode: PasteMode::All }]).unwrap();
    };
    let fill = |doc: DocumentId, sheet: SheetId, cell: &str| book.actor.drawn(doc, sheet, parse_a1(cell).row, parse_a1(cell).col).0.fill;
    let red = fill(book.doc, book.sheet, "A1");
    paste(there.doc, sheet);
    // $B2 > D2 is so with 4 and 3, and its format is the one that it had there.
    assert!(red.is_some());
    assert_eq!(fill(there.doc, sheet, "D2"), red);
    assert_ne!(fill(there.doc, sheet, "A1"), red);
    let before = looks(&book.actor, there.doc, sheet);
    let saved = save(&book.actor, there.doc);
    let (formats, validations) = written(&saved, 1);
    assert_eq!(formats, said("D2:D6 =$B2>D2 | E2:E6 bar | A1:A5 =$B1>A1 | B1:B5 bar | D1 D7:D9 =5"));
    assert_eq!(by_cell(validations), by_cell(said("A1:A5 D2:D6 7 | D1 D7:D9 8")));
    let again = book.actor.open(&saved).unwrap();
    assert_eq!(looks(&book.actor, again.doc, again.sheets[0].id), before);
    assert!(part(&saved, "xl/styles.xml").contains("<dxfs count=\"3\">"));

    // And a new one, which the engine writes whole.
    let new = book.actor.new_document();
    let sheet = new.sheets[0].id;
    paste(new.doc, sheet);
    let before = looks(&book.actor, new.doc, sheet);
    assert!(before.iter().any(|cell| cell.1.as_ref().is_some_and(|m| m.bar.is_some())));
    let saved = save(&book.actor, new.doc);
    let (formats, validations) = written(&saved, 1);
    assert_eq!(formats, said("D2:D6 =$B2>D2 | E2:E6 bar"));
    assert_eq!(by_cell(validations), by_cell(said("D2:D6 7")));
    let again = book.actor.open(&saved).unwrap();
    assert_eq!(looks(&book.actor, again.doc, again.sheets[0].id), before);
}

#[test]
fn whole_columns_take_the_whole_rule() {
    let path = book_with_styles("copied-rules-column", &rules().replace("sqref=\"D1:D9\"", "sqref=\"D1:D1048576\""), Some(STYLES));
    let actor = Actor::start();
    let info = actor.open(&path).unwrap();
    let (doc, sheet) = (info.doc, info.sheets[0].id);
    let clip_id = actor.call(move |s| s.copy(doc, sheet, range("D1:D1048576"))).unwrap().clip_id;
    actor.apply(doc, vec![EngineOp::Paste { sheet, target: range("G1:G1048576"), source: PasteSource::Internal { clip_id, cut: false }, mode: PasteMode::All }]).unwrap();
    let text = part(&save(&actor, doc), "xl/worksheets/sheet1.xml");
    assert!(text.contains("<conditionalFormatting sqref=\"G1:G1048576\">") || text.contains("<conditionalFormatting sqref=\"G:G\">"), "{text}");
}
