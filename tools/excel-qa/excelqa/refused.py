"""What Excel does not open in a conditional format.

A formula that Excel takes in a cell can make it refuse the whole workbook from a rule. Each one of
these is written by hand in a file, in every place of a rule that has formulas, and Excel says
whether it opens it, with the rule in it. Many go in each file, and those of a file that fails are
asked again one by one. The answer is `apps/sheetlight/tests/corpus/refused-rules.json`."""

from __future__ import annotations

import json
import shutil
import zipfile
from xml.sax.saxutils import escape, quoteattr

import pywintypes

from .edits import repair_logs
from .excelapp import REPO_DIR, WORK_DIR, Excel

TARGET = REPO_DIR / "apps/sheetlight/tests/corpus/refused-rules.json"


def nested(times: int, inside: str = "1") -> str:
    return "ABS(" * times + inside + ")" * times


FORMULAS = {
    "union": "SUM((A1,B1))", "union alone": "(A1,B1)", "intersection": "SUM(A1:B2 B1:B3)", "intersection alone": "A1:B2 B1:B3", "intersection of names": "SUM(Limite Limite)",
    "intersection with parentheses": "SUM((A1:B2) (B1:B3))", "intersection of functions": "SUM(OFFSET(A1,0,0,2,2) B1:B3)", "spaces": "SUM( A1 , B1 ) + 1", "space before parenthesis": "(A1) + (B1)",
    "union in areas": "AREAS((A1,B1))", "union in index": "INDEX((A1:A2,B1:B2),1,1,2)", "range of functions": "SUM(A1:INDEX(A1:A5,2))", "range of ranges": "SUM(A1:A2:B3)", "range of parentheses": "SUM((A1):(B2))",
    "text of 255": '"' + "a" * 255 + '"', "text of 256": '"' + "a" * 256 + '"', "text of 255 inside": 'LEN("' + "a" * 255 + '")', "text of 256 inside": 'LEN("' + "a" * 256 + '")',
    "texts joined": '"' + "a" * 255 + '"&"' + "a" * 255 + '"', "255 with quotes": '"' + '""' * 255 + '"', "256 with quotes": '"' + '""' * 256 + '"', "255 of emoji": '"' + "\U0001f600" * 127 + 'a"', "256 of emoji": '"' + "\U0001f600" * 128 + '"',
    "8192 long": "1+" * 4095 + "11", "8193 long": "1+" * 4096 + "1", "8192 of short tokens": "-" * 8191 + "1", "8000 of spaces": "1" + " " * 8000 + "+1", "8192 of texts": '&'.join(['"' + "a" * 253 + '"'] * 32),
    "4000 references": "+".join(["$A$1"] * 1600), "64 levels": nested(64), "65 levels": nested(65), "66 levels": nested(66), "300 parentheses": "(" * 300 + "1" + ")" * 300,
    "255 arguments": "SUM(" + ",".join(["1"] * 255) + ")", "256 arguments": "SUM(" + ",".join(["1"] * 256) + ")", "too many arguments": "ABS(1,2)", "too few arguments": "ABS()", "arguments of if": "IF(1,2,3,4)", "even arguments": "SUMIFS(A1:A2,A1:A2)", "empty arguments": "IF(A1,,1)",
    "unknown function": "FOO(1)", "unknown name": "Nada", "unknown name inside": "SUM(Nada)", "name": "SUM(Limite)", "name of a formula": "Doble+1", "name with a union": "SUM(Union)", "name with an array": "SUM(Matriz)",
    "new without prefix": "IFS(1,2)", "new with prefix": "_xlfn.IFS(1,2)", "lookup without prefix": "XLOOKUP(1,A1:A2,B1:B2)", "lookup with prefix": "_xlfn.XLOOKUP(1,A1:A2,B1:B2)", "filter": "_xlfn._xlws.FILTER(A1:A3,A1:A3>0)", "sort": "SUM(_xlfn._xlws.SORT(A1:A3))",
    "sequence": "SUM(_xlfn.SEQUENCE(3))", "let": "_xlfn.LET(_xlpm.x,1,_xlpm.x+1)", "let without prefix": "_xlfn.LET(x,1,x+1)", "lambda": "_xlfn.LAMBDA(_xlpm.x,_xlpm.x+1)(1)", "newer function": "_xlfn.TEXTSPLIT(\"a b\",\" \")", "vstack": "SUM(_xlfn.VSTACK(A1,B1))",
    "array": "SUM({1,2})", "array alone": "{1,2}", "table column": "SUM(Tabla1[Uno])", "table row": "Tabla1[[#This Row],[Uno]]", "table": "ROWS(Tabla1)", "other workbook": "[1]Hoja!A1",
    "other sheet": "Otra!A1", "other sheet fixed": "Otra!$A$1", "quoted sheet": "'Otra'!$A$1", "own sheet": "Hoja1!$A$1", "sheet that is not": "Nada!$A$1", "several sheets": "SUM(Hoja1:Otra!$A$1)", "name of a sheet": "Otra!Suyo",
    "spill": "SUM(_xlfn.ANCHORARRAY(A1))", "spill sign": "SUM(A1#)", "implicit": "_xlfn.SINGLE(A1:A3)", "implicit sign": "@A1:A3", "broken reference": "#REF!", "broken inside": "SUM(#REF!)", "not available": "#N/A", "not available inside": "ISNA(#N/A)", "error of name": "#NAME?", "spill error": "#SPILL!", "calc error": "#CALC!",
    "whole column": "SUM(A:A)", "whole row": "SUM(1:1)", "last cell": "XFD1048576", "past the last row": "A1048577", "past the last column": "XFE1", "comparison of ranges": "A1:A3=1", "range alone": "$A$1:$A$3", "cell": "$A$1", "relative cell": "A1", "mixed cell": "$A1",
    "empty": "", "space alone": " ", "equals": "=1", "line break": "1+\n1", "tab": "1+\t1", "plus before": "+1", "percent": "50%", "true": "TRUE", "boolean": "TRUE()", "row and column style": "R1C1", "semicolon": "SUM(1;2)", "unfinished": "SUM(1", "decimal comma": "1,5",
    "big number": "1E+300", "too big number": "1E+309", "small number": "1E-300", "smaller number": "1E-320", "many digits": "123456789012345678901234567890", "long decimal": "0.1234567890123456789", "minus": "-5", "minus date": "-1", "day zero": "0", "date text": '"31/12/1899"', "dot before": ".5", "dot after": "5.",
    "volatile": "RAND()>0.5", "indirect": "INDIRECT(\"A1\")", "cell function": "CELL(\"row\",A1)=1", "macro function": "GET.CELL(1,A1)", "web function": "_xlfn.WEBSERVICE(\"a\")", "hyperlink": "HYPERLINK(\"a\")", "cube": "CUBEVALUE(\"a\",\"b\")", "real time": "RTD(\"a\",,\"b\")", "pivot": "GETPIVOTDATA(\"a\",A1)", "subtotal": "SUBTOTAL(9,A1:A3)", "aggregate": "AGGREGATE(9,6,A1:A3)", "dollar": "DOLLAR(1)", "image": "_xlfn.IMAGE(\"a\")",
    "offset": "OFFSET(A1,1,0)", "date function": "DATE(1899,12,31)", "database": "DSUM(A1:B3,1,A1:A2)", "transpose": "SUM(TRANSPOSE(A1:A3))", "matrix": "SUM(MMULT(A1:A2,A1:B1))", "analysis": "EDATE(A1,1)", "analysis two": "NETWORKDAYS(A1,A2)", "control character": '"a\x07b"', "text with line break": '"a\nb"', "text alone": '"a"', "empty text": '""',
}
PLACES = ("formula", "value", "text", "begins", "scale", "bar", "icons", "number", "percent")


def rule(place: str, formula: str, priority: int, cell: str) -> tuple[str, str]:
    """A rule as Sheetlight writes it, and its half of Excel 2010."""
    f, v = escape(formula), quoteattr(formula)
    whole = lambda attrs, text: f'<cfRule type={attrs} dxfId="0" priority="{priority}"><formula>{text}</formula></cfRule>'
    draw = lambda kind, inside: f'<cfRule type="{kind}" priority="{priority}">{inside}</cfRule>'
    said = formula[1:-1].replace('""', '"') if len(formula) > 1 and formula[0] == formula[-1] == '"' and '"' not in formula[1:-1].replace('""', "") else formula
    if place == "formula":
        return whole('"expression"', f), ""
    if place == "value":
        return whole('"cellIs" operator="greaterThan"', f), ""
    if place == "text":
        return whole(f'"containsText" operator="containsText" text={quoteattr(said)}', f"NOT(ISERROR(SEARCH({f},{cell})))"), ""
    if place == "begins":
        return whole(f'"beginsWith" operator="beginsWith" text={quoteattr(said)}', f"LEFT({cell},LEN({f}))={f}"), ""
    if place in ("scale", "number", "percent"):
        kind = {"scale": "formula", "number": "num", "percent": "percent"}[place]
        return draw("colorScale", f'<colorScale><cfvo type="{kind}" val={v}/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF00FF00"/></colorScale>'), ""
    if place == "icons":
        return draw("iconSet", f'<iconSet iconSet="3Arrows"><cfvo type="percent" val="0"/><cfvo type="formula" val={v}/><cfvo type="percent" val="67"/></iconSet>'), ""
    guid = f"{{00000000-0000-4000-8000-{priority:012X}}}"
    old = f'<dataBar><cfvo type="formula" val={v}/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{{B025F937-C7B1-47D3-B67F-A62EFF666E3E}}"><x14:id>{guid}</x14:id></ext></extLst>'
    half = f'<x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="dataBar" id="{guid}"><x14:dataBar minLength="0" maxLength="100"><x14:cfvo type="formula"><xm:f>{f}</xm:f></x14:cfvo><x14:cfvo type="autoMax"/><x14:negativeFillColor rgb="FFFF0000"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule><xm:sqref>%s</xm:sqref></x14:conditionalFormatting>'
    return draw("dataBar", old), half


def seed(path) -> None:
    import xlsxwriter

    with xlsxwriter.Workbook(str(path)) as book:
        sheet, other = book.add_worksheet("Hoja1"), book.add_worksheet("Otra")
        other.write_number(0, 0, 4)
        for name, formula in (("Limite", "=Hoja1!$A$1:$A$5"), ("Doble", "=Hoja1!$A$1*2"), ("Union", "=Hoja1!$A$1,Hoja1!$B$1"), ("Matriz", "={1,2}"), ("Otra!Suyo", "=Otra!$A$1")):
            book.define_name(name, formula)
        for row in range(5):
            sheet.write_row(row, 0, [row + 1, row + 2])
        sheet.add_table(9, 0, 11, 1, {"name": "Tabla1", "columns": [{"header": "Uno"}, {"header": "Dos"}]})
        sheet.conditional_format("H1", {"type": "formula", "criteria": "=1", "format": book.add_format({"bg_color": "#FF0000"})})


def write(seeded, path, rules: list[tuple[str, tuple[str, str]]]) -> None:
    """Rules, each with its cells, in a copy of a workbook."""
    with zipfile.ZipFile(seeded) as src, zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as dst:
        for info in src.infolist():
            data = src.read(info)
            if info.filename == "xl/worksheets/sheet1.xml":
                text = data.decode()
                start, end = text.index("<conditionalFormatting"), text.index("</conditionalFormatting>") + len("</conditionalFormatting>")
                old = "".join(f'<conditionalFormatting sqref="{cells}">{one}</conditionalFormatting>' for cells, (one, _) in rules)
                text = text[:start] + old + text[end:]
                if halves := "".join(half.replace("%s", cells) for cells, (_, half) in rules if half):
                    text = text.replace("</worksheet>", f'<extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{{78C0D931-6437-407d-A8EE-F0AAD7539E65}}"><x14:conditionalFormattings>{halves}</x14:conditionalFormattings></ext></extLst></worksheet>')
                data = text.encode()
            dst.writestr(info, data)


def opens(excel: Excel, path, count: int) -> bool:
    logs = repair_logs()
    try:
        book = excel.open(path)
    except pywintypes.com_error:
        return False
    try:
        return repair_logs() == logs and "epar" not in str(book.Windows(1).Caption) and book.Worksheets("Hoja1").Cells.FormatConditions.Count == count
    finally:
        book.Close(False)


def run(part: int = 1, parts: int = 1) -> int:
    folder = WORK_DIR / "refused" / f"{part}-{parts}"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    first = folder / "seed.xlsx"
    seed(first)
    mine, bad, areas = list(FORMULAS)[part - 1::parts], {}, {}
    with Excel() as excel:
        def takes(rules: list[tuple[str, tuple[str, str]]]) -> bool:
            path = folder / "asked.xlsx"
            write(first, path, rules)
            return opens(excel, path, len(rules))

        def ask(names: list[str]) -> None:
            """In all the places at once, and one by one what fails."""
            asked = [(name, place) for name in names for place in PLACES]
            if takes([(f"D{i + 1}", rule(place, FORMULAS[name], i + 1, f"D{i + 1}")) for i, (name, place) in enumerate(asked)]):
                return
            if len(names) > 1:
                for name in names:
                    ask([name])
                return
            name = names[0]
            bad[name] = [place for place in PLACES if not takes([("D1", rule(place, FORMULAS[name], 1, "D1"))])]
        for at in range(0, len(mine), 3):
            ask(mine[at:at + 3])
        for count in (500, 1000, 1500, 2000, 4000, 8000, 20000)[part - 1::parts]:
            areas[str(count)] = takes([(" ".join(f"J{2 * i + 1}" for i in range(count)), rule("value", "1", 1, "J1"))])
    (folder / "answer.json").write_text(json.dumps([bad, mine, areas]), encoding="utf-8")
    for name in mine:
        print(f"{name:32}", "refused in " + " ".join(bad[name]) if name in bad else "opens")
    print("areas", areas)
    answers = [json.loads(p.read_text(encoding="utf-8")) for p in folder.parent.glob(f"*-{parts}/answer.json")]
    asked = {name for answer in answers for name in answer[1]}
    if asked == set(FORMULAS):
        bad = {name: places for answer in answers for name, places in answer[0].items()}
        areas = {count: good for answer in answers for count, good in answer[2].items()}
        said = {name: {"formula": FORMULAS[name], "refused": bad.get(name, [])} for name in FORMULAS}
        TARGET.write_text(json.dumps({"formulas": said, "areas": dict(sorted(areas.items(), key=lambda one: int(one[0])))}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return 0
