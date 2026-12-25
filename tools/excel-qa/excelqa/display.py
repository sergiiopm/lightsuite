"""What a cell shows: number formats as Excel writes them.

Writes `apps/sheetlight/tests/corpus/number-formats.json`, against which the Rust tests check the
formatter (`src-tauri/src/engine/workbook/number_format.rs`). Excel answers with the separators and
the month names of this PC, which are written in the file too."""

from __future__ import annotations

import json

import pythoncom

from .excelapp import APP_DIR, Excel
from .recipes import set_format

TARGET = APP_DIR / "tests/corpus/number-formats.json"

NUMBERS = [0, 1, -1, 5, 0.5, -0.5, 1234.5, -1234.567, 1234567.891, 0.001234, -0.004, 99.995, 1e10]
DATES = [0.25, 0.999988426, 1.75, 59, 61, 45000, 45000.75, 45303.041678]
ACCOUNTING = '_-* #,##0.00 "€"_-;-* #,##0.00 "€"_-;_-* "-"?? "€"_-;_-@_-'

NUMBER_FORMATS = [
    "General", "0", "0.00", "#,##0", "#,##0.00", "0%", "0.00%", "0.0%", "0.00E+00", "##0.0E+0", "# ?/?", "# ??/??", "# ?/4",
    '#,##0.00 "€"', r"#,##0.00\ [$€-C0A]", "#,##0.00 [$€-1]", "[$$-409]#,##0.00", "[$£-809]#,##0.00;[Red]-[$£-809]#,##0.00", "[$USD] #,##0.00",
    r'#,##0\ "€";-#,##0\ "€"', r'#,##0.00\ "€";[Red]\-#,##0.00\ "€"', "#,##0;(#,##0)", "#,##0.00_);(#,##0.00)", "#,##0.00_);[Red](#,##0.00)",
    ACCOUNTING, '_-* #,##0 _€_-;-* #,##0 _€_-;_-* "-" _€_-;_-@_-',
    '#,##0,"k"', '0.0,,"M"', '#,##0;-#,##0;"cero"', "0;-0;;@", ";;;", '"Total "0', "00000", "000 000 000", "0.0#", "#.##", "#", "?.??", "0000-00-00",
    '[>=1000]#,##0.0,"k";0', '[>=5]"alto";[<5]"bajo"', "[Blue]0;[Red]-0", "0.00\\ %", '"("0")"', '0" ud."', "+0;-0;0", '0.00"%"', "[Color10]0.0",
    "$#,##0.00", "0.00;0.00", "#,##0.00;[Red]#,##0.00", '"a";"b"', "#,##0.###", "0,000.0", "# ##0", "#,##0 [$Bs]", "[<1]0.0%;0", "0*-", "[=0]\"-\";0.0", "0.0?", "# ???/???", "#,##0;-#,##0;",
    "[>100]\"mucho\";General", "General\" ud.\"", "\\N\\º 0", "(000) 000-000", "[$-C0A]#,##0.00", "[$€-2] #,##0.00;[$€-2] -#,##0.00",
]
# The formats 14 and 22, which are shown as Windows says. Excel takes them with these codes, and they
# are the ones that a file and the engine have for them.
OF_WINDOWS = {"m/d/yyyy": "mm-dd-yy", "m/d/yyyy h:mm": "m/d/yy h:mm"}
DATE_FORMATS = [
    "dd/mm/yyyy", "m/d/yyyy", "d/m/yy", "d-mmm", "d-mmm-yy", "mmm-yy", "mmmm yyyy", "ddd d", "dddd", "mmmmm", "dd-mm-yyyy hh:mm", "yyyy-mm-dd", 'yyyy"-W"mm',
    "h:mm", "hh:mm:ss", "h:mm AM/PM", "h AM/PM", "[h]:mm", "[h]:mm:ss", "[mm]:ss", "[ss]", "mm:ss.0", "h:mm:ss.000", "m/d/yyyy h:mm",
    "[$-F800]dddd, mmmm dd, yyyy", "[$-F400]h:mm:ss AM/PM", '[$-C0A]d" de "mmmm" de "yyyy;@', "[$-40A]dddd d mmmm", "[$-409]mmmm d, yyyy;@", "dd.mm.yyyy", 'd "de" mmmm "de" yyyy',
    "General", "yy", "yyy", "e", "d/m/yyyy;@", "[hh]:mm", "[h] \"h\" mm \"min\"", "m", "mm", "h", "s", "ss.00", "hh:mm:ss AM/PM", "h:mm A/P", "[$-C0A]mmm-yy", "[$-C0A]mmmmm", "[$-C0A]ddd dd/mmm", "[$-C0A]dddd, d mmmm", "[m]", "dd\\-mm", "hh\"h\"mm",
]
GENERAL = [
    1 / 3, -1 / 3, 2 / 3, 1e-4, 1.234567891e-4, 9.99999e-5, 1.234e-5, 1.23456789e-9, 1e-15, 12345.123456789, -12345.123456789, 99999.999999, 123456789.123, 1234567890.6,
    12345678901.0, 99999999999.0, 99999999999.5, 123456789012.0, 1.5e12, 1e20, 1.23456789e20, -1.23456789e-20, 1e100, 1.5e300, 0.1 + 0.2, 100.0, 1e5 + 0.1, 0.012345678912, 9999999999.95, 123456.7891234, 0.00099999999999,
    1e-5, 1e-6, 1e-7, 1e-8, 1e-9, 1e-10, 1.2e-5, 1.2e-8, 1.2e-9, 1.23e-7, 1.2345e-5, 1.23456e-5, 1.23456789e100, 9.999996e-5, 12345678901.2, 9.9999999e20,
]
CONDITIONS = [
    "[<0]-0;0", '[<0]"neg "0;0', "[Red][<0]0;[Blue][>=0]0", '[<=100]0;[<=200]"x"0;"y"0', '0;[<-5]"muy"0;"z"0', '[>0]0;[<0]-0;"c"', '[>5]"a"0', '[<-1]"a"0;"b"0',
    '[<>0]0.0;"nada"', '[>=1000000]0.0,,"M";[>=1000]0.0,"k";0', '[=1]0" unidad";0" unidades"', "[<0][Red]-0.0;0.0",
]
DAYS = [0, 0.5, 1, 2.9999, 59.5, 60, 60.25, 366, 367, 44927.000694, 45657.99999, 45658, 73050.123456, 45657.999999, 45657.9999999, -1]
PARTS = [0.3, 0.7, 0.45, 0.62, 0.9, 0.05, 0.123, 0.567, 0.891, 0.314159, 0.271828, 1.9, 2.45, 0.07, 0.99, 0.875, 0.0625, 0.96, 0.95, 0.94]
CASES = [("General", GENERAL)] + [(f, PARTS) for f in ["# ?/?", "# ??/??", "# ???/???", "?/?", "# ?/8", "# ??/16", "# ?/10", "# ??/100", "0/0", "# 0/0"]] + [(f, [*NUMBERS, 150, 2000, -10]) for f in CONDITIONS] + [
    (f, DAYS) for f in ["dd/mm/yyyy h:mm:ss", "dddd d", "h:mm:ss.00", "[h]:mm:ss.0", "mmmm", "[mm]", "yyyy", "ss", "h:mm", "dd/mm/yyyy", "dd/mm/yyyy h:mm"]] + [(f, NUMBERS) for f in NUMBER_FORMATS] + [(f, DATES) for f in DATE_FORMATS]


def run() -> int:
    with Excel() as excel:
        book = excel.app.Workbooks.Add()
        sheet = book.Worksheets(1)
        refused = set()
        for row, (code, values) in enumerate(CASES, 1):
            line = sheet.Range(sheet.Cells(row, 1), sheet.Cells(row, len(values)))
            line.Value = [tuple(float(v) for v in values)]
            try:
                set_format(line, code)
            except pythoncom.com_error:
                refused.add(code)
        # Wide enough for everything; what is filled with spaces is compared without them.
        sheet.Columns.ColumnWidth = 60
        shown = [
            {"format": OF_WINDOWS.get(code, code), "cells": [[value, sheet.Cells(row, col).Text] for col, value in enumerate(values, 1)]}
            for row, (code, values) in enumerate(CASES, 1)
            if code not in refused
        ]
        decimal, thousands = excel.app.International[2:4]
        book.Close(False)
    lines = ",\n".join("  " + json.dumps(line, ensure_ascii=False) for line in shown)
    TARGET.write_text(f'{{"decimal": {json.dumps(decimal)}, "thousands": {json.dumps(thousands)}, "formats": [\n{lines}\n]}}\n', encoding="utf-8")
    print(f"{sum(len(line['cells']) for line in shown)} cells written to {TARGET.name}")
    if refused:
        print("Excel does not take", *sorted(refused))
    return 0
