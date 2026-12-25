"""The day of work of `day.mjs`, done by Excel.

    python day.py               makes day.xlsx and prices.xlsx, and writes in day.json what Excel has at the end
    python day.py check FILE    opens in Excel what the app saved and says what is different

Needs Windows with Excel in Spanish and the region of the United States, xlsxwriter and pywin32. The Excel is its own,
hidden, and the clipboard is not used.
"""
import json
import sys
from datetime import datetime
from pathlib import Path

import xlsxwriter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[5] / "tools" / "excel-qa"))
from excelqa.excelapp import Excel  # noqa: E402

ORDERS = [
    (datetime(2026, 12, 1), "Norte", 10, 12.5), (datetime(2026, 12, 3), "Sur", 4, 99.95), (datetime(2026, 12, 9), "Este", 7, 3.2),
    (datetime(2026, 12, 14), "Norte", 2, 250), (datetime(2026, 12, 20), "Oeste", 15, 7.75), (datetime(2026, 12, 21), "Sur", 1, 1200),
]
STOCK = [
    ("Tomate", "Fresco", 120, 0.8), ("Arroz", "Seco", 300, 1.1), ("Merluza", "Fresco", 18, 9.5), ("Harina", "Seco", 90, 0.6), ("Guisantes", "Congelado", 75, 1.9),
    ("Lechuga", "Fresco", 60, 0.7), ("Lentejas", "Seco", 140, 1.4), ("Pan", "Fresco", 45, 1.2), ("Helado", "Congelado", 33, 3.5), ("Pasta", "Seco", 210, 0.9),
]

# What is typed, as somebody with Excel in Spanish and the region of the United States types it.
TYPED = {
    "Pedidos": [["A8", "12/28/2026"], ["B8", "Norte"], ["C8", "12"], ["D8", "9.99"], ["A9", "12/30/2026"], ["B9", "Sur"], ["C9", "5"], ["D9", "20.5"]],
    "Resumen": [
        ["A1", "=SUMA(Pedidos[Importe])"], ["A2", '=BUSCARV("Sur",Pedidos[[Cliente]:[Importe]],4,FALSO)'], ["A3", '=SI(A1>500,"alto","bajo")'],
        ["A4", '=SUMAR.SI(Pedidos[Cliente],"Norte",Pedidos[Importe])'], ["A5", '=CONTAR.SI(Pedidos[Cliente],"Norte")'], ["A6", "=PROMEDIO(Pedidos[Unidades])"],
        ["A7", "=1/3"], ["A8", '=SI.ERROR(BUSCARV("Nadie",Pedidos[[Cliente]:[Importe]],4,FALSO),"no está")'], ["A9", "=SUMA(1.5,2)"],
        ["A10", "1,234.56"], ["A11", "12.5%"], ["A12", "3/4/2026"], ["A13", "verdadero"], ["A14", "=FILAS(Pedidos)"], ["A15", "=SI(A13,A12+1,0)"], ["A16", '=BUSCARV("x",B1:C2,2,FALSO)'],
        ["C1", "1/31/2026"], ["C2", "2/28/2026"], ["D1", "1"], ["D2", "3"], ["E1", "=D1*2.5"], ["F1", "Paso 1"],
    ],
    "Stock": [["F1", "=SUBTOTALES(9,C2:C11)"], ["G1", "=SUBTOTALES(109,C2:C11)"], ["H1", "=SUMA(C2:C11)"]],
}
FILLED = [["C1:C2", "C6"], ["D1:D2", "D6"], ["E1", "E6"], ["F1", "F6"]]


def make() -> None:
    book = xlsxwriter.Workbook(HERE / "day.xlsx")
    book.set_properties({"created": datetime(2026, 1, 1)})
    date = book.add_format({"num_format": 14})
    orders = book.add_worksheet("Pedidos")
    orders.set_column(0, 7, 12)
    for row, (when, *rest) in enumerate(ORDERS, 1):
        orders.write_datetime(row, 0, when, date)
        orders.write_row(row, 1, rest)
        orders.write(row, 4, None)
    columns = [{"header": h} for h in ("Fecha", "Cliente", "Unidades", "Precio")] + [{"header": "Importe", "formula": "=[@Unidades]*[@Precio]"}]
    orders.add_table(0, 0, len(ORDERS), 4, {"name": "Pedidos", "columns": columns})
    for row, (_, _, units, price) in enumerate(ORDERS, 1):
        orders.write_formula(row, 4, "=Pedidos[[#This Row],[Unidades]]*Pedidos[[#This Row],[Precio]]", None, units * price)
    stock = book.add_worksheet("Stock")
    stock.set_column(0, 7, 12)
    stock.write_row(0, 0, ["Artículo", "Familia", "Cantidad", "Coste"])
    for row, line in enumerate(STOCK, 1):
        stock.write_row(row, 0, line)
    stock.autofilter(0, 0, len(STOCK), 3)
    book.add_worksheet("Resumen").set_column(0, 8, 12)
    book.close()
    book = xlsxwriter.Workbook(HERE / "prices.xlsx")
    book.set_properties({"created": datetime(2026, 1, 1)})
    sheet = book.add_worksheet("Precios")
    sheet.write_row(0, 0, ["Artículo", "Sin IVA", "Con IVA"])
    for row, (name, price) in enumerate([("Caja", 10), ("Saco", 25.5), ("Palé", 180)], 1):
        sheet.write_row(row, 0, [name, price])
        sheet.write_formula(row, 2, f"=B{row + 1}*1.21", None, price * 1.21)
    book.close()


def cells(book) -> dict:
    out = {}
    for sheet in book.Worksheets:
        found = out[sheet.Name] = {}
        for row in range(1, 25):
            for col in range(1, 10):
                cell = sheet.Cells(row, col)
                if cell.Formula != "":
                    found[cell.GetAddress(False, False) if hasattr(cell, "GetAddress") else cell.Address.replace("$", "")] = [cell.Formula, cell.FormulaLocal, cell.Text]
    return out


def work(excel) -> dict:
    book = excel.open(HERE / "day.xlsx")
    prices = excel.open(HERE / "prices.xlsx")
    orders, stock, summary = (book.Worksheets(name) for name in ("Pedidos", "Stock", "Resumen"))
    # Typed under a table it grows; done by a program it has to be asked.
    orders.ListObjects(1).Resize(orders.Range("A1:E9"))
    for name, typed in TYPED.items():
        for cell, text in typed:
            book.Worksheets(name).Range(cell).FormulaLocal = text
    for source, last in FILLED:
        summary.Range(source).AutoFill(summary.Range(f"{source.split(':')[0]}:{last}"), 0)
    prices.Worksheets(1).Range("A1:C4").Copy(summary.Range("A20"))
    summary.Range("D1:E6").Copy(summary.Range("H1"))
    sort = stock.AutoFilter.Sort
    sort.SortFields.Clear()
    sort.SortFields.Add(stock.Range("C1:C11"), 0, 2)
    sort.Header = 1
    sort.Apply()
    stock.Range("A1:D11").AutoFilter(2, "Fresco")
    excel.app.Calculate()
    hidden = [row for row in range(1, 12) if stock.Rows(row).Hidden]
    return {"cells": cells(book), "hidden": hidden, "table": orders.ListObjects(1).Range.Address.replace("$", "")}


if len(sys.argv) > 2 and sys.argv[1] == "check":
    expected = json.loads((HERE / "day.json").read_text("utf-8"))["excel"]
    with Excel() as excel, excel.limit(90):
        book = excel.open(Path(sys.argv[2]).resolve())
        excel.app.CalculateFull()
        now = {"cells": cells(book), "table": book.Worksheets("Pedidos").ListObjects(1).Range.Address.replace("$", ""), "hidden": [row for row in range(1, 12) if book.Worksheets("Stock").Rows(row).Hidden]}
        book.Close(False)
    wrong = [f"{key}: {now[key]} instead of {expected[key]}" for key in ("table", "hidden") if now[key] != expected[key]]
    for sheet, found in expected["cells"].items():
        for cell in sorted(found.keys() | now["cells"][sheet].keys()):
            here, there = now["cells"][sheet].get(cell), found.get(cell)
            if here != there:
                wrong.append(f"{sheet}!{cell}: {here} instead of {there}")
    print("\n".join(wrong) or "the same")
    sys.exit(bool(wrong))

make()
with Excel() as excel, excel.limit(90):
    done = work(excel)
    for index in range(excel.app.Workbooks.Count, 0, -1):
        excel.app.Workbooks(index).Close(False)
(HERE / "day.json").write_text(json.dumps({"typed": TYPED, "filled": FILLED, "excel": done}, ensure_ascii=False, indent=1) + "\n", "utf-8", newline="\n")
