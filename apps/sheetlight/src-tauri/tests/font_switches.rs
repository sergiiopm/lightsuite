//! `<i val="0"/>` says that there is no italic. Excel writes it in the format of nearly every rule.

mod common;

use common::actor::Actor;
use common::book::book_with_styles;

const STYLES: &str = r#"<fonts count="3"><font><sz val="11"/></font><font><b/><i val="0"/><u val="none"/><strike val="false"/><sz val="11"/></font><font><b/><i/><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf fontId="0"/></cellStyleXfs><cellXfs count="3"><xf fontId="0"/><xf fontId="1" applyFont="1"/><xf fontId="2" applyFont="1"/></cellXfs><dxfs count="2"><dxf><font><b/><i val="0"/></font></dxf><dxf><font><b val="0"/><i val="0"/><strike/></font></dxf></dxfs>"#;

const SHEET: &str = r#"<sheetData><row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>1</v></c><c r="C1"><v>1</v></c><c r="D1" s="2"><v>1</v></c><c r="E1"><v>1</v></c></row></sheetData><conditionalFormatting sqref="C1"><cfRule type="cellIs" dxfId="0" priority="1" operator="equal"><formula>1</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="D1"><cfRule type="cellIs" dxfId="1" priority="2" operator="equal"><formula>1</formula></cfRule></conditionalFormatting><extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="expression" priority="3" id="{00000000-0001-0000-0000-000000000001}"><xm:f>$A$1=1</xm:f><x14:dxf><font><b/><i val="0"/></font></x14:dxf></x14:cfRule><xm:sqref>E1</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>"#;

#[test]
fn a_switch_that_is_off_is_not_on() {
    let actor = Actor::start();
    let info = actor.open(&book_with_styles("switches", SHEET, Some(STYLES))).unwrap();
    let look = |col: u32| {
        let style = actor.drawn(info.doc, info.sheets[0].id, 0, col).0;
        [style.bold, style.italic, style.underline.map(|_| true), style.strike].map(|on| on == Some(true))
    };
    assert_eq!(look(0), [true, false, false, false], "a cell");
    assert_eq!(look(1), [true, true, false, false], "a cell with both");
    assert_eq!(look(2), [true, false, false, false], "a rule");
    assert_eq!(look(3), [false, false, false, true], "a rule that takes them away");
    assert_eq!(look(4), [true, false, false, false], "a rule with its format in the sheet");
}
