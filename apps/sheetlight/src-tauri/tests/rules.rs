//! Data validations: what the cell says, and what it accepts.

mod common;

use common::actor::Actor;
use common::book::book;
use sheetlight_lib::engine::types::*;

/// The validations of a sheet, inside `dataValidations`.
struct Book {
    actor: Actor,
    doc: DocumentId,
    sheet: SheetId,
}

impl Book {
    fn with(rows: &str, validations: &str) -> Book {
        let path = book("rules", &format!("<sheetData>{rows}</sheetData><dataValidations count=\"1\">{validations}</dataValidations>"));
        let actor = Actor::start();
        let info = actor.open(&path).unwrap();
        Book { doc: info.doc, sheet: info.sheets[0].id, actor }
    }

    fn rule(&self, row: u32, col: u32) -> Option<CellRule> {
        let (doc, sheet) = (self.doc, self.sheet);
        self.actor.call(move |s| s.cell_rule(doc, sheet, CellAddress { row, col })).unwrap()
    }

    fn check(&self, row: u32, col: u32, input: &str) -> Option<RuleBreach> {
        let (doc, sheet, input) = (self.doc, self.sheet, input.to_string());
        self.actor.call(move |s| s.check_rule(doc, sheet, CellAddress { row, col }, &input)).unwrap()
    }

    fn apply(&self, op: EngineOp) {
        self.actor.apply(self.doc, vec![op]).unwrap();
    }
}

#[test]
fn a_list_and_what_it_says() {
    let book = Book::with(
        "",
        "<dataValidation type=\"list\" allowBlank=\"1\" showInputMessage=\"1\" showErrorMessage=\"1\" errorStyle=\"warning\" errorTitle=\"No\" error=\"Uno_x000a_u otro\" promptTitle=\"Estado\" prompt=\"Elige &quot;uno&quot;\" sqref=\"B2:B4 D1\"><formula1>\"Alta, Baja,2\"</formula1></dataValidation>\
         <dataValidation type=\"list\" showDropDown=\"1\" sqref=\"E1\"><formula1>\"x\"</formula1></dataValidation>\
         <dataValidation type=\"whole\" operator=\"greaterThan\" showErrorMessage=\"1\" sqref=\"F1\"><formula1>3</formula1></dataValidation>",
    );
    assert_eq!(book.rule(0, 1), None);
    let rule = book.rule(1, 1).unwrap();
    assert_eq!((rule.kind, rule.arrow), (RuleKind::List, true));
    assert_eq!(rule.entries.iter().map(|e| (e.shown.as_str(), e.input.as_str())).collect::<Vec<_>>(), [("Alta", "Alta"), ("Baja", "Baja"), ("2", "2")]);
    assert_eq!(rule.prompt, Some(RulePrompt { title: "Estado".into(), text: "Elige \"uno\"".into() }));
    assert_eq!(book.rule(0, 3).unwrap().entries.len(), 3);
    assert_eq!(book.check(1, 1, "Alta"), None);
    assert_eq!(book.check(1, 1, "Otra"), Some(RuleBreach { level: RuleLevel::Warning, title: Some("No".into()), text: Some("Uno\nu otro".into()) }));
    assert!(!book.rule(0, 4).unwrap().arrow);
    let whole = book.rule(0, 5).unwrap();
    assert_eq!((whole.kind, whole.arrow, whole.prompt), (RuleKind::Whole, false, None));
}

#[test]
fn a_rule_goes_with_its_cells() {
    let book = Book::with("", "<dataValidation type=\"list\" sqref=\"B2:B4\"><formula1>\"a,b\"</formula1></dataValidation>");
    book.apply(EngineOp::InsertRows { sheet: book.sheet, index: 0, count: 2 });
    assert!(book.rule(1, 1).is_none() && book.rule(3, 1).is_some() && book.rule(5, 1).is_some());
    book.actor.undo(book.doc);
    assert!(book.rule(1, 1).is_some() && book.rule(4, 1).is_none());
    book.apply(EngineOp::DeleteCols { sheet: book.sheet, index: 1, count: 1 });
    assert!(book.rule(1, 1).is_none() && book.rule(1, 0).is_none());
}
