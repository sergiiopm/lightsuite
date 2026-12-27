"""The corpus: one function per workbook, run inside our private Excel.

All content is fictional. Constants are written as numbers because late binding has no
type library; the names in the comments are Excel's.
"""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path

import pythoncom
import pywintypes

from . import edges, formulas, highlights

NONE = pythoncom.Missing  # an optional argument left out

RECIPES: dict[str, dict] = {}


def recipe(name: str, features: str, ext: str = "xlsx", generated: bool = False):
    """Registers a recipe. `generated` files are too big for git and are made on demand."""

    def register(function):
        RECIPES[name] = {"build": function, "features": features, "ext": ext, "generated": generated}
        return function

    return register


def part(owner, name: str, *args):
    """A property that takes arguments, which late binding confuses with a method."""
    return owner._get_good_object_(owner._oleobj_.Invoke(owner._oleobj_.GetIDsOfNames(name), 0, pythoncom.DISPATCH_PROPERTYGET, True, *args), name)


def set_format(owner, code: str) -> None:
    """Number formats in US English; an ordinary assignment uses the language of this Excel."""
    owner._oleobj_.Invoke(owner._oleobj_.GetIDsOfNames("NumberFormat"), 1033, pythoncom.DISPATCH_PROPERTYPUT, False, code)


def day(year: int, month: int, number: int) -> int:
    """A date as Excel stores it; pywin32 would shift a datetime to UTC."""
    return (date(year, month, number) - date(1899, 12, 30)).days


def put(ws, address: str, rows) -> None:
    part(ws.Range(address), "Resize", len(rows), len(rows[0])).Value = [tuple(row) for row in rows]


MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio"]


def sales(ws, at: str = "A1") -> None:
    rows = [("Mes", "Norte", "Sur", "Este")]
    rows += [(m, 1200 + 130 * i, 900 + 75 * i * (-1) ** i, 640 + 55 * i) for i, m in enumerate(MONTHS)]
    put(ws, at, rows)


def orders(ws, count: int = 30) -> None:
    regions, products = ["Norte", "Sur", "Este"], ["Mesa", "Silla", "Lámpara", "Estante"]
    rows = [("Fecha", "Región", "Producto", "Unidades", "Precio")]
    for i in range(count):
        when = day(2025, 1 + i % 12, 1 + (i * 7) % 28)
        rows.append((when, regions[i % 3], products[(i * 5) % 4], 3 + (i * 11) % 17, round(12.5 + (i * 37) % 90 + i / 10, 2)))
    put(ws, "A1", rows)
    set_format(ws.Range(f"A2:A{count + 1}"), "dd/mm/yyyy")
    set_format(ws.Range(f"E2:E{count + 1}"), '#,##0.00 "€"')


@recipe("01-numbers-dates", "number, date, time, currency, fraction and custom formats")
def numbers(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Formatos"
    formats = [
        (1234567.891, "#,##0.00"), (-1234.5, "#,##0.00;[Red]-#,##0.00"), (0.12345, "0.00%"), (1234.5, '#,##0.00 "€"'),
        (1234.5, "_-* #,##0.00 €_-;-* #,##0.00 €_-;_-* \"-\"?? €_-;_-@_-"), (0.333333, "# ?/?"), (0.0000123, "0.00E+00"),
        (45000, "dd/mm/yyyy"), (45000.75, "d-mmm-yy h:mm"), (45000.5, "[$-F800]dddd, mmmm dd, yyyy"), (1.75, "[h]:mm:ss"),
        (0.999988426, "mm:ss.0"), (612345678, "000 000 000"), (5, '[>=5]"alto";[<5]"bajo";General'), (28001, "00000"),
        (1e15, "0"), (123456789012, "General"), (0.1 + 0.2, "0.00000000000000000"), (-0.5, "0"), (2.5, "0"),
        (1234567, '#,##0,"k"'), ("texto", '"<"@">"'), (True, "General"), (45000, "[$-409]mmmm d, yyyy;@"),
    ]
    for i, (value, fmt) in enumerate(formats, 1):
        try:
            set_format(ws.Cells(i, 1), fmt)
        except pythoncom.com_error as error:
            raise ValueError(fmt) from error
        ws.Cells(i, 1).Value = value
        ws.Cells(i, 2).Value = "'" + fmt
    ws.Cells(1, 4).Value = "'00123"
    set_format(ws.Cells(2, 4), "@")
    ws.Cells(2, 4).Value = "1/2"
    ws.Cells(3, 4).Formula = "=1/0"
    ws.Cells(4, 4).Formula = "=NA()"
    ws.Cells(5, 4).Value = " espacios  dobles "
    ws.Cells(6, 4).Value = "línea 1\nlínea 2"
    ws.Cells(7, 4).Formula = "=A1*2"
    ws.Columns(1).ColumnWidth = 32


@recipe("02-styles", "fonts, fills, gradients, alignment, named styles, theme colours")
def styles(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Estilos"
    for i in range(1, 25):
        ws.Cells(i, 1).Value = f"Muestra {i}"
    c = lambda i: ws.Cells(i, 1)
    c(1).Font.Bold = True
    c(2).Font.Size = 10.5
    c(3).Font.Underline = -4119  # xlUnderlineStyleDouble
    c(4).Font.Underline = 4  # xlUnderlineStyleSingleAccounting
    c(5).Font.Superscript = True
    c(6).Font.Strikethrough = True
    c(7).Font.Name = "Times New Roman"
    c(8).Font.ThemeColor = 5
    c(8).Font.TintAndShade = 0.4
    c(9).Interior.ThemeColor = 6
    c(9).Interior.TintAndShade = -0.25
    c(10).Interior.Pattern = 9  # xlGray75
    c(10).Interior.PatternColor = 0x3366FF
    c(11).Interior.Pattern = 4000  # xlPatternLinearGradient
    c(11).Interior.Gradient.Degree = 45
    c(12).Orientation = 45
    c(13).IndentLevel = 3
    c(14).ShrinkToFit = True
    c(15).HorizontalAlignment = 7  # centre across selection
    c(16).VerticalAlignment = -4160
    c(16).WrapText = True
    c(17).HorizontalAlignment = -4117  # distributed
    c(18).Style = next(s for s in wb.Styles if s.NameLocal in ("Heading 1", "Título 1", "Encabezado 1"))
    c(19).Style = next(s for s in wb.Styles if s.NameLocal in ("Good", "Bueno"))
    custom = wb.Styles.Add("Corporativo")
    custom.Font.Name = "Georgia"
    custom.Font.Color = 0x804000
    custom.Interior.Color = 0xDDEEFF
    c(20).Style = "Corporativo"
    c(21).ReadingOrder = -5004  # right to left
    c(22).Orientation = -4166  # stacked
    c(23).Locked = False
    c(24).FormulaHidden = True
    ws.Rows(26).Interior.Color = 0xCCFFCC
    ws.Columns(4).Font.Italic = True
    ws.Range("D3").Value = "columna con estilo"
    ws.StandardWidth = 12


@recipe("03-borders-merges", "every border style, diagonals, merged cells")
def borders(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Bordes"
    kinds = [(1, 1), (1, 2), (1, -4138), (1, 4), (-4115, 2), (-4115, -4138), (4, 2), (4, -4138), (5, 2), (5, -4138), (-4118, 2), (-4119, 4), (13, -4138)]
    for i, (line, weight) in enumerate(kinds):
        cell = ws.Cells(2 + 2 * i, 2)
        cell.Value = f"borde {i}"
        for edge in (7, 8, 9, 10):
            cell.Borders(edge).LineStyle = line
            cell.Borders(edge).Weight = weight
            cell.Borders(edge).Color = 0x2040A0 + i * 5
    ws.Range("D2").Borders(5).LineStyle = 1
    ws.Range("D3").Borders(6).LineStyle = -4119
    ws.Range("F2:H2").Merge()
    ws.Range("F2").Value = "Título combinado"
    ws.Range("F2:H2").HorizontalAlignment = -4108
    ws.Range("F4:G8").Merge()
    ws.Range("F4").Value = "Bloque"
    ws.Range("F10:H12").Merge(True)
    ws.Range("F4:G8").BorderAround(1, 4)


@recipe("04-conditional-formats", "scales, data bars, icon sets, formulas, top ten, duplicates, dates, text")
def conditional(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Condicional"
    for col in range(1, 11):
        for row in range(1, 16):
            ws.Cells(row, col).Value = (row * 7 + col * 3) % 23
    column = lambda n: ws.Range(ws.Cells(1, n), ws.Cells(15, n))
    column(1).FormatConditions.AddColorScale(3)
    bar = column(2).FormatConditions.AddDatabar()
    bar.BarFillType = 0
    bar.AxisPosition = 1
    icons = column(3).FormatConditions.AddIconSetCondition()
    icons.IconSet = wb.IconSets(18)  # xl5Boxes
    rule = column(4).FormatConditions.Add(1, 5, "=10")
    rule.Interior.Color = 0xCCCCFF
    rule.Font.Color = 0x0000AA
    rule.StopIfTrue = True
    rule = column(5).FormatConditions.Add(2, 0, "=MOD(ROW(),2)=0")
    rule.Interior.ThemeColor = 7
    top = column(6).FormatConditions.AddTop10()
    top.Rank = 3
    top.Font.Bold = True
    column(7).FormatConditions.AddUniqueValues().DupeUnique = 1
    column(8).FormatConditions.AddAboveAverage().Font.Italic = True
    ws.Range("L1:L5").Value = [("hola",), ("adiós",), ("hola mundo",), ("",), ("x",)]
    rule = ws.Range("L1:L5").FormatConditions.Add(2, 0, '=NOT(ISERROR(SEARCH("hola",L1)))')
    set_format(rule, '"→" @')
    ws2 = wb.Worksheets.Add(NONE, ws)
    ws2.Name = "Otra hoja"
    ws2.Range("A1").Value = 12
    rule = column(9).FormatConditions.Add(1, 5, "='Otra hoja'!$A$1")
    rule.Borders.LineStyle = 1
    ws.Activate()


@recipe("05-validation", "lists, ranges on other sheets, numbers, dates, custom, messages")
def validation(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Entrada"
    lists = wb.Worksheets.Add(NONE, ws)
    lists.Name = "Listas"
    put(lists, "A1", [("Alta",), ("Media",), ("Baja",)])
    ws.Range("A1:E1").Value = ("Prioridad", "Estado", "Cantidad", "Fecha", "Código")
    ws.Range("A2:A20").Validation.Add(3, 1, 1, "=Listas!$A$1:$A$3")
    v = ws.Range("B2:B20").Validation
    v.Add(3, 2, 1, "Abierto,Cerrado,Pausado")
    v.InputTitle, v.InputMessage = "Estado", "Elige un estado"
    v.ErrorTitle, v.ErrorMessage = "Error", "Valor no válido"
    ws.Range("C2:C20").Validation.Add(1, 1, 1, "1", "100")
    ws.Range("D2:D20").Validation.Add(4, 1, 7, "45658")
    ws.Range("E2:E20").Validation.Add(7, 1, 1, "=E2<>$E$1")
    ws.Range("A2:E2").Value = ("Alta", "Abierto", 5, day(2025, 3, 1), "AB123")
    ws.Activate()


@recipe("06-tables", "tables with totals, calculated columns, structured references, filters")
def tables(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Pedidos"
    orders(ws, 20)
    table = ws.ListObjects.Add(1, ws.Range("A1:E21"), NONE, 1)
    table.Name = "Pedidos"
    table.TableStyle = "TableStyleMedium9"
    column = table.ListColumns.Add()
    column.Name = "Importe"
    column.DataBodyRange.Formula = "=[@Unidades]*[@Precio]"
    table.ShowTotals = True
    table.ListColumns(4).TotalsCalculation = 1
    ws.Range("I1").Value = "Total Norte"
    ws.Range("J1").Formula = '=SUMIFS(Pedidos[Importe],Pedidos[Región],"Norte")'
    ws.Range("I2").Value = "Total"
    ws.Range("J2").Formula = "=SUM(Pedidos[Importe])"
    ws.Range("I3").Value = "Cabecera"
    ws.Range("J3").Formula = "=Pedidos[[#Headers],[Precio]]"
    put(ws, "L1", [("Clave", "Valor"), ("a", 1), ("b", 2), ("c", 3)])
    second = ws.ListObjects.Add(1, ws.Range("L1:M4"), NONE, 1)
    second.Name = "Claves"
    second.TableStyle = "TableStyleLight1"
    second.ShowTableStyleRowStripes = False


@recipe("07-names", "global, sheet, constant, formula and hidden names")
def names(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Datos"
    sales(ws)
    other = wb.Worksheets.Add(NONE, ws)
    other.Name = "Hoja con espacios"
    wb.Names.Add("Ventas", "=Datos!$B$2:$D$7")
    wb.Names.Add("IVA", "=0.21")
    wb.Names.Add("Dinamico", "=OFFSET(Datos!$A$1,0,0,COUNTA(Datos!$A:$A),4)")
    wb.Names.Add("Oculto", "=Datos!$A$1", False)
    other.Names.Add("Local", "='Hoja con espacios'!$A$1")
    wb.Names("Ventas").Comment = "Ventas por zona"
    other.Range("A1").Formula = "=SUM(Ventas)*(1+IVA)"
    other.Range("A2").Formula = "=Local*2"
    other.Range("A3").Formula = "=SUM(Datos!B2:B7)+Datos!$D$4"
    other.Range("A4").Formula = "=ROWS(Dinamico)"
    ws.Activate()


@recipe("08-charts", "column, line, pie, scatter, combo, area, doughnut, radar, waterfall, treemap")
def charts(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Ventas"
    sales(ws)
    kinds = [51, 65, 5, -4169, 76, -4120, -4151, 57]
    for i, kind in enumerate(kinds):
        shape = ws.Shapes.AddChart2(-1, kind, 260 + (i % 2) * 380, 10 + (i // 2) * 230, 360, 220)
        shape.Name = f"Grafico {i + 1}"
        chart = shape.Chart
        chart.SetSourceData(ws.Range("A1:B7") if kind in (5, -4120) else ws.Range("A1:D7"))
        chart.HasTitle = True
        chart.ChartTitle.Text = f"Gráfico {i + 1}"
    combo = ws.ChartObjects(1).Chart
    combo.SeriesCollection(3).ChartType = 65
    combo.SeriesCollection(3).AxisGroup = 2
    combo.SeriesCollection(1).HasDataLabels = True
    combo.SeriesCollection(1).Trendlines().Add()
    combo.SeriesCollection(2).Format.Fill.ForeColor.RGB = 0x3399FF
    combo.Axes(2).HasMajorGridlines = False
    set_format(combo.Axes(2).TickLabels, "#,##0")
    for i, kind in enumerate((119, 117)):  # waterfall, treemap
        shape = ws.Shapes.AddChart2(-1, kind, 1040, 10 + i * 230, 360, 220)
        shape.Chart.SetSourceData(ws.Range("A1:B7"))


def picture(tmp: Path) -> str:
    from PIL import Image

    path = tmp / "imagen.png"
    image = Image.new("RGB", (120, 80), (40, 90, 160))
    for x in range(20, 100):
        for y in range(20, 60):
            image.putpixel((x, y), (240, 200, 40))
    image.save(path)
    return str(path)


@recipe("09-images-shapes", "pictures, shapes, text boxes, groups, connectors, form controls")
def shapes(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Dibujos"
    ws.Range("A1").Value = "Objetos"
    image = ws.Shapes.AddPicture(picture(tmp), False, True, 60, 30, 120, 80)
    image.AlternativeText = "Un rectángulo amarillo"
    image.PictureFormat.CropLeft = 10
    ws.Shapes.AddPicture(picture(tmp), False, True, 60, 130, 60, 40).Rotation = 15
    star = ws.Shapes.AddShape(92, 250, 30, 80, 80)
    star.Fill.ForeColor.RGB = 0x33CCFF
    box = ws.Shapes.AddTextbox(1, 250, 130, 160, 50)
    box.TextFrame2.TextRange.Text = "Cuadro de texto con ñ"
    part(box.TextFrame2.TextRange, "Characters", 1, 6).Font.Bold = True
    a = ws.Shapes.AddShape(1, 450, 30, 60, 40)
    b = ws.Shapes.AddShape(9, 560, 90, 60, 40)
    line = ws.Shapes.AddConnector(1, 0, 0, 10, 10)
    line.ConnectorFormat.BeginConnect(a, 1)
    line.ConnectorFormat.EndConnect(b, 1)
    c = ws.Shapes.AddShape(5, 450, 200, 50, 30)
    d = ws.Shapes.AddShape(6, 520, 200, 50, 30)
    ws.Shapes.Range([c.Name, d.Name]).Group().Name = "Grupo"
    linked = ws.Shapes.AddShape(1, 60, 200, 100, 30)
    linked.DrawingObject.Formula = "=$A$1"
    check = ws.Shapes.AddFormControl(1, 60, 260, 100, 20)
    check.ControlFormat.LinkedCell = "$H$1"
    drop = ws.Shapes.AddFormControl(2, 60, 290, 100, 20)
    drop.ControlFormat.ListFillRange = "$A$1:$A$3"


@recipe("10-comments", "notes and threaded comments")
def comments(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Notas"
    sales(ws)
    note = ws.Range("B2").AddComment("Nota de prueba\ncon dos líneas")
    note.Shape.Width = 200
    note.Visible = True
    ws.Range("C4").AddComment("Otra nota")
    ws.Range("C4").Comment.Shape.Fill.ForeColor.RGB = 0xCCFFCC
    thread = ws.Range("D5").AddCommentThreaded("¿Este dato es correcto?")
    thread.AddReply("Sí, está revisado")
    ws.Range("A7").AddCommentThreaded("Falta julio")


@recipe("11-hyperlinks", "web, mail, internal, range links and HYPERLINK()")
def links(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Enlaces"
    other = wb.Worksheets.Add(NONE, ws)
    other.Name = "Destino 2"
    ws.Hyperlinks.Add(ws.Range("A1"), "https://example.com/ruta?a=1&b=2", "", "Abrir la web", "Web")
    ws.Hyperlinks.Add(ws.Range("A2"), "mailto:info@example.com?subject=Hola", "", "", "Correo")
    ws.Hyperlinks.Add(ws.Range("A3"), "", "'Destino 2'!B5", "Ir al destino", "Interno")
    ws.Hyperlinks.Add(ws.Range("A4:B5"), "https://example.com/#seccion")
    ws.Range("A7").Formula = '=HYPERLINK("https://example.com","Fórmula")'
    ws.Range("A8").Formula = "=HYPERLINK(\"#'Destino 2'!A1\",\"Hoja\")"
    ws.Activate()


def pivot(wb, source, name: str = "Resumen"):
    cache = wb.PivotCaches().Create(1, source)
    ws = wb.Worksheets.Add(NONE, wb.Worksheets(wb.Worksheets.Count))
    ws.Name = name
    table = cache.CreatePivotTable(ws.Range("A3"), "Dinamica" + str(wb.Worksheets.Count))
    table.PivotFields("Región").Orientation = 1
    table.PivotFields("Producto").Orientation = 2
    field = table.AddDataField(table.PivotFields("Unidades"), "Suma de unidades", -4157)
    set_format(field, "#,##0")
    return ws, table


@recipe("12-pivot", "pivot table, pivot chart, GETPIVOTDATA")
def pivots(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Datos"
    orders(ws)
    sheet, table = pivot(wb, ws.Range("A1:E31"))
    table.PivotFields("Fecha").Orientation = 3
    sheet.Range("I3").Formula = '=GETPIVOTDATA("Unidades",$A$3,"Región","Norte")'
    sheet.Shapes.AddChart2(201, 51, 300, 150, 360, 220).Chart.SetSourceData(table.TableRange1)


@recipe("13-slicers", "table slicer, pivot slicer and timeline")
def slicers(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Datos"
    orders(ws)
    table = ws.ListObjects.Add(1, ws.Range("A1:E31"), NONE, 1)
    table.Name = "Pedidos"
    wb.SlicerCaches.Add2(table, "Región").Slicers.Add(ws, NONE, "Zona", "Zona", 10, 420, 140, 120)
    sheet, dynamic = pivot(wb, "Pedidos")
    wb.SlicerCaches.Add2(dynamic, "Producto").Slicers.Add(sheet, NONE, "Prod", "Producto", 150, 20, 140, 140)
    wb.SlicerCaches.Add2(dynamic, "Fecha", NONE, 2).Slicers.Add(sheet, NONE, "Tiempo", "Fechas", 150, 200, 260, 130)


@recipe("14-sparklines", "line, column and win/loss sparklines")
def sparklines(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Minigráficos"
    sales(ws)
    ws.Range("F2:F4").SparklineGroups.Add(1, "B2:D4").Points.Highpoint.Visible = True
    ws.Range("B9:D9").SparklineGroups.Add(2, "B2:D7")
    ws.Range("F5").SparklineGroups.Add(3, "B5:D5")


@recipe("15-filter-views", "autofilter with criteria, sort state, frozen panes, zoom, hidden gridlines, split")
def views(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Filtro"
    orders(ws)
    ws.Range("A1:E31").AutoFilter(2, ["Norte", "Este"], 7)
    ws.Range("A1:E31").AutoFilter(4, ">5")
    ws.AutoFilter.Sort.SortFields.Add(ws.Range("E1:E31"), 0, 2)
    ws.AutoFilter.Sort.Header = 1
    ws.AutoFilter.Sort.Apply()
    window = wb.Windows(1)
    window.SplitColumn, window.SplitRow = 1, 1
    window.FreezePanes = True
    window.Zoom = 85
    second = wb.Worksheets.Add(NONE, ws)
    second.Name = "Vista"
    sales(second)
    window.DisplayGridlines = False
    window.DisplayHeadings = False
    window.SplitRow = 4
    window.TabRatio = 0.7
    third = wb.Worksheets.Add(NONE, second)
    third.Name = "Páginas"
    window.View = 2  # page break preview
    third.DisplayRightToLeft = True
    ws.Activate()


@recipe("16-print", "print areas and titles, headers, breaks, margins, scaling, paper")
def printing(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Impresión"
    for row in range(1, 121):
        ws.Cells(row, 1).Value = row
        ws.Cells(row, 5).Formula = f"=A{row}*2"
    setup = ws.PageSetup
    setup.PrintArea = "$A$1:$F$120"
    setup.PrintTitleRows = "$1:$2"
    setup.PrintTitleColumns = "$A:$A"
    setup.Orientation = 2
    setup.PaperSize = 9
    setup.Zoom = False
    setup.FitToPagesWide, setup.FitToPagesTall = 1, False
    setup.LeftMargin, setup.TopMargin = 30, 60
    setup.CenterHeader, setup.RightFooter = "&\"Arial,Negrita\"&14Informe &A", "Página &P de &N"
    setup.DifferentFirstPageHeaderFooter = True
    setup.FirstPage.CenterHeader.Text = "Portada"
    setup.OddAndEvenPagesHeaderFooter = True
    setup.EvenPage.LeftFooter.Text = "Par &D"
    setup.CenterHorizontally = setup.PrintGridlines = True
    setup.PrintComments = 1
    setup.LeftHeaderPicture.Filename = picture(tmp)
    setup.LeftHeader = "&G"
    ws.HPageBreaks.Add(ws.Range("A40"))
    ws.VPageBreaks.Add(ws.Range("D1"))


@recipe("17-protection", "protected sheet and workbook, unlocked cells, editable ranges")
def protection(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Protegida"
    sales(ws)
    ws.Range("B2:B7").Locked = False
    ws.Range("E2").Formula = "=SUM(B2:D2)"
    ws.Range("E2").FormulaHidden = True
    ws.Protection.AllowEditRanges.Add("Zona", ws.Range("C2:C7"))
    ws.Protect("prueba", True, True, True, False, True, True)
    ws.EnableSelection = 0
    second = wb.Worksheets.Add(NONE, ws)
    second.Name = "Libre"
    second.Range("A1").Value = "sin proteger"
    wb.Protect("prueba", True)


@recipe("18-outline", "grouped, collapsed and hidden rows and columns, subtotals")
def outline(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Esquema"
    put(ws, "A1", [("Zona", "Mes", "Importe")] + [(z, m, 100 * (i + 1) + j) for i, z in enumerate(("Norte", "Sur")) for j, m in enumerate(MONTHS)])
    ws.Range("A1:C13").Subtotal(1, -4157, [3], True, False, 1)
    ws.Columns("E:G").Group()
    ws.Columns("F:F").Group()
    ws.Outline.ShowLevels(2, 1)
    ws.Rows(20).Hidden = True
    ws.Columns(9).Hidden = True
    ws.Rows(22).RowHeight = 33
    ws.Outline.SummaryColumn = -4131
    ws.Range("A22").Value = "alta"


@recipe("19-sheets", "many sheets, hidden, very hidden, tab colours, chart sheet, cross references")
def sheets(app, wb, tmp):
    names = ["Uno", "Dos & más", "It's tres", "Oculta", "Muy oculta", "2026"]
    while wb.Worksheets.Count < len(names):
        wb.Worksheets.Add(NONE, wb.Worksheets(wb.Worksheets.Count))
    for i, name in enumerate(names, 1):
        ws = wb.Worksheets(i)
        ws.Name = name
        ws.Range("A1").Value = i * 10
        ws.Tab.Color = 0x2222AA * i % 0xFFFFFF
    wb.Worksheets(1).Range("B1").Formula = "=SUM(Uno:Oculta!A1)"
    wb.Worksheets(1).Range("B2").Formula = "='It''s tres'!A1+'Dos & más'!A1+'2026'!A1"
    wb.Worksheets("Oculta").Visible = 0
    wb.Worksheets("Muy oculta").Visible = 2
    sales(wb.Worksheets(2), "C1")
    chart = wb.Charts.Add(NONE, wb.Sheets(2))
    chart.SetSourceData(wb.Worksheets(2).Range("C1:F7"))
    chart.Name = "Hoja de gráfico"
    wb.Worksheets(1).Activate()


@recipe("20-dynamic-arrays", "FILTER, SORT, UNIQUE, XLOOKUP, LET, SEQUENCE and friends")
def dynamic(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Matrices"
    orders(ws, 20)
    formulas = {
        "G1": '=FILTER(A1:E21,(B1:B21="Norte")+(ROW(A1:A21)=1))', "M1": "=SORT(UNIQUE(C2:C21))", "N1": "=SORTBY(C2:C5,D2:D5,-1)",
        "O1": "=SEQUENCE(4,3,10,5)", "S1": '=XLOOKUP("Silla",C2:C21,E2:E21,"no está")', "S2": "=LET(x,SUM(D2:D21),y,2,x*y)",
        "S4": "=XMATCH(\"Sur\",B2:B21)", "S5": "=COUNTA(M1#)",
        "S6": '=TEXTJOIN("-",TRUE,M1#)', 
        
        "S8": "=@D2:D21", "S9": '=IFS(D2>100,"a",TRUE,"b")', "S10": '=SWITCH(2,1,"uno",2,"dos")',
        "AA1": "=UNIQUE(B2:B21)", "AB1": "=TRANSPOSE(M1#)",
    }
    for address, formula in formulas.items():
        ws.Range(address).Formula2 = formula


@recipe("21-array-formulas", "Ctrl+Shift+Enter arrays, one cell and many cells")
def arrays(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Matriciales"
    sales(ws)
    ws.Range("F2:F7").FormulaArray = "=B2:B7*C2:C7"
    ws.Range("G2").FormulaArray = "=SUM(IF(B2:B7>1300,C2:C7))"
    ws.Range("H2:J4").FormulaArray = "=TRANSPOSE(B2:D4)"
    ws.Range("F9").Formula = "=SUMPRODUCT(B2:B7,C2:C7)"
    ws.Range("B10:C10").Value = (1, 2)
    ws.Range("D10").Value = 5
    ws.Range("A11").Formula = "=D10*2"
    ws.Range("A10:C11").Table(ws.Range("D10"))


@recipe("22-external-links", "formulas and names pointing at another workbook")
def external(app, wb, tmp):
    source = app.Workbooks.Add()
    source.Worksheets(1).Name = "Origen"
    sales(source.Worksheets(1))
    path = tmp / "origen.xlsx"
    path.unlink(missing_ok=True)
    source.SaveAs(str(path), 51)
    ws = wb.Worksheets(1)
    ws.Name = "Vínculos"
    ws.Range("A1").Formula = "=[origen.xlsx]Origen!$B$2"
    ws.Range("A2").Formula = "=SUM([origen.xlsx]Origen!$B$2:$B$7)"
    ws.Range("A3").Formula = "=A1+A2"
    wb.Names.Add("Externo", "=[origen.xlsx]Origen!$C$2:$C$7")
    source.Close(False)


@recipe("24-1904-dates", "1904 date system")
def dates_1904(app, wb, tmp):
    wb.Date1904 = True
    ws = wb.Worksheets(1)
    ws.Name = "Fechas 1904"
    set_format(ws.Range("A1:A3"), "dd/mm/yyyy")
    ws.Range("A1").Formula = "=DATE(2025,3,15)"
    ws.Range("A2").Value2 = 44269
    ws.Range("A3").Formula = "=A2+30"
    ws.Range("B1").Formula = "=YEAR(A2)"
    ws.Range("B2").Formula = '=TEXT(A2,"yyyy-mm-dd")'
    ws.Range("B3").Formula = "=WEEKDAY(A2)"


@recipe("25-rich-text", "rich text in cells, Arabic, Hebrew, Chinese, emoji, long and special strings")
def rich(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Texto 📊"
    ws.Range("A1").Value = "Negrita, rojo y grande"
    part(ws.Range("A1"), "Characters", 1, 7).Font.Bold = True
    part(ws.Range("A1"), "Characters", 10, 4).Font.Color = 0x0000FF
    part(ws.Range("A1"), "Characters", 17, 6).Font.Size = 18
    ws.Range("A2").Value = "H2O y m2"
    part(ws.Range("A2"), "Characters", 2, 1).Font.Subscript = True
    part(ws.Range("A2"), "Characters", 8, 1).Font.Superscript = True
    texts = ["مرحبا بالعالم", "שלום עולם", "你好，世界", "👩‍👩‍👧‍👦 familia 🇪🇸", "ñandú àéîõü ß", "a\tb\nc", "'comilla", "<b>&amp;</b>", "_x000D_ literal", "x" * 3000]
    for i, text in enumerate(texts, 3):
        ws.Cells(i, 1).Value = text
    ws.Cells(3, 1).ReadingOrder = -5004
    ws.Range("B1").Value = "Orden"
    put(ws, "C1", [("Nombre", "Nº"), ("Zoe", 3), ("Ana", 1), ("Luis", 2)])
    part(ws.Range("C2"), "Characters", 1, 1).Font.Bold = True
    ws.Range("B4").Formula = "=LEN(A6)&A3"
    ws.Range("B5").Formula = '=UPPER("straße")&"é"'


@recipe("26-report", "a realistic monthly report: two sheets, formulas, styles, chart, print setup")
def report(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Detalle"
    orders(ws, 120)
    ws.Range("F1").Value = "Importe"
    ws.Range("F2:F121").Formula = "=ROUND(D2*E2,2)"
    set_format(ws.Range("F2:F121"), '#,##0.00 "€"')
    ws.Range("A1:F1").Font.Bold = True
    ws.Range("A1:F1").Interior.Color = 0x5B3A1E
    ws.Range("A1:F1").Font.Color = 0xFFFFFF
    ws.Range("A1:F121").AutoFilter()
    ws.Columns("A:F").AutoFit()
    top = wb.Worksheets.Add(ws)
    top.Name = "Resumen"
    top.Range("A1").Value = "Informe mensual"
    top.Range("A1:D1").Merge()
    top.Range("A1").Font.Size = 16
    put(top, "A3", [("Zona", "Unidades", "Importe", "Peso")])
    for i, zone in enumerate(("Norte", "Sur", "Este"), 4):
        top.Cells(i, 1).Value = zone
        top.Cells(i, 2).Formula = f"=SUMIF(Detalle!$B$2:$B$121,A{i},Detalle!$D$2:$D$121)"
        top.Cells(i, 3).Formula = f"=SUMIF(Detalle!$B$2:$B$121,A{i},Detalle!$F$2:$F$121)"
        top.Cells(i, 4).Formula = f"=C{i}/$C$7"
    top.Range("A7").Value = "Total"
    top.Range("B7:C7").Formula = "=SUM(B4:B6)"
    set_format(top.Range("D4:D6"), "0.0%")
    set_format(top.Range("C4:C7"), '#,##0.00 "€"')
    top.Range("A7:D7").Borders(8).LineStyle = -4119
    chart = top.Shapes.AddChart2(201, 51, 10, 160, 380, 220).Chart
    chart.SetSourceData(top.Range("A3:B6"))
    top.Range("C4:C6").FormatConditions.AddDatabar()
    top.PageSetup.PrintArea = "$A$1:$H$30"
    top.Activate()


@recipe("28-scenarios", "scenarios and ignored errors")
def scenarios(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Escenarios"
    ws.Range("A1").Value, ws.Range("A2").Value = 100, 0.05
    ws.Range("A3").Formula = "=A1*A2"
    ws.Scenarios().Add("Optimista", ws.Range("A1:A2"), [150, 0.08], "Mejor caso")
    ws.Scenarios().Add("Pesimista", ws.Range("A1:A2"), [80, 0.02], "Peor caso")
    set_format(ws.Range("D1"), "@")
    ws.Range("D1").Value = "123"
    ws.Range("D1").Errors(3).Ignore = True


@recipe("31-table-totals", "a table below a title, with totals of every kind and a calculated column")
def table_totals(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Ventas"
    orders(ws, 30)
    ws.Rows("1:2").Insert()
    ws.Range("A1").Value = "Ventas del año"
    table = ws.ListObjects.Add(1, ws.Range("A3:E33"), NONE, 1)
    table.Name = "Ventas"
    column = table.ListColumns.Add()
    column.Name = "Importe [€]"
    column.DataBodyRange.Formula = "=[@Unidades]*[@Precio]"
    plain = table.ListColumns.Add()
    plain.Name = "Doble"
    plain.DataBodyRange.Formula = "=D4*2"
    table.ShowTotals = True
    for index, kind in {2: 3, 4: 1, 5: 2, 6: 1, 7: 0}.items():  # count, sum, average, sum, none
        table.ListColumns(index).TotalsCalculation = kind
    ws.Range("C34").Formula = "=MAX(Ventas[Unidades])-MIN(Ventas[Unidades])"
    ws.Range("A36").Value = "Comprobación"
    ws.Range("B36").Formula = "=Ventas[[#Totals],[Unidades]]-SUM(Ventas[Unidades])"
    ws.Range("B37").Formula = "=SUM(D4:D33)"
    ws.Range("D4:D33").FormatConditions.Add(1, 5, "=12").Font.Bold = True
    ws.Range("B4:B33").Validation.Add(3, 1, 1, "Norte;Sur;Este")
    wb.Names.Add("Uds", "=Ventas!$D$4:$D$33")
    chart = ws.Shapes.AddChart2(201, 51, 520, 20, 360, 200).Chart
    chart.SetSourceData(ws.Range("D3:D33"))
    other = wb.Worksheets.Add(NONE, ws)
    other.Name = "Resumen"
    ws.Move(wb.Worksheets(1))
    other.Range("A1").Formula = "=SUM(Ventas[Importe '[€']])"
    other.Range("A2").Formula = '=SUMIFS(Ventas[Unidades],Ventas[Región],"Norte")'
    ws.Activate()


TABLE_COLUMNS = ["Clave", "Uno dos", "a[b]", "a'b", "n#", "x@y", "p,q", "r:s", "(t)", "$u", "ñu", "v\nw", '"q"', "1er", "Doble"]
# As they are typed. In the cell beside, what Excel makes of it.
TABLE_FORMULAS = [
    "=ROWS(Tabla1)", "=COLUMNS(Tabla1)", '=VLOOKUP("b",Tabla1,2,FALSE)', "=SUM(Tabla1)", "=SUM(tabla1)", "=ROWS(Tabla1[])", "=ROWS(Tabla1[#All])", "=ROWS(Tabla1[#Data])",
    "=COUNTA(Tabla1[#Headers])", "=COUNTA(Tabla1[#Totals])", "=SUM(Tabla1[Uno dos])", "=SUM(Tabla1[[Uno dos]])", "=SUM(Tabla1[uno DOS])",
    "=SUM(Tabla1[[Uno dos]:[n'#]])", "=SUM(Tabla1[[#All],[Uno dos]])", "=SUM(Tabla1[[#Data],[Uno dos]])", "=Tabla1[[#Headers],[Uno dos]]", "=Tabla1[[#Totals],[Uno dos]]",
    "=SUM(Tabla1[[#All],[Uno dos]:[n'#]])", "=COUNTA(Tabla1[[#Headers],[#Data],[Uno dos]])", "=SUM(Tabla1[[#Data],[#Totals],[Uno dos]])", "=COUNTA(Tabla1[[#Headers],[#Data]])", "=COUNTA(Tabla1[[#Data],[#Totals]])",
    "=COUNTA(Tabla1[[#Headers],[#Data],[Uno dos]:[n'#]])", "=SUM(Tabla1[a'[b']])", "=SUM(Tabla1[a''b])", "=SUM(Tabla1[n'#])", "=SUM(Tabla1[x'@y])", "=SUM(Tabla1[[p,q]])", "=SUM(Tabla1[[r:s]])", "=SUM(Tabla1[[(t)]])",
    "=SUM(Tabla1[[$u]])", "=SUM(Tabla1[ñu])", '=SUM(Tabla1[["q"]])', "=SUM(Tabla1[1er])", "=SUM(Tabla1[v\nw])", "=SUM(Tabla1[[p,q]:[(t)]])", "=Tabla1[[#Headers],[a'[b']]]",
    "=SUM(Tabla1[Uno dos],Tabla1[1er])", "=SUM(Tabla1[Uno dos]*Tabla1[1er])", "=INDEX(Tabla1[Clave],2)", "=INDEX(Tabla1,3,2)", '=SUMIFS(Tabla1[Uno dos],Tabla1[Clave],"b")', "=MATCH(\"c\",Tabla1[Clave],0)",
    "=SUM(Tabla1[Uno dos]:Tabla1[n'#])", "=SUM(Tabla1[Uno dos] Tabla1[#Data])", "=SUM(INDIRECT(\"Tabla1[Uno dos]\"))", "=SUM(Tabla1[ [#All] , [Uno dos] ])", "=SUM(TodaLaTabla)", "=SUM(UnaColumna)", "=SUM(Tabla1[Doble])", "=ROWS(Otra)", "=SUM(Otra[Valor])",
    "=SUM(Tabla1[[#Totals],[Uno dos]:[n'#]])", "=OFFSET(Tabla1[[#Headers],[Uno dos]],2,0)", "=ROWS((Tabla1[Uno dos]))", "=Tabla1[[#Totals],[Doble]]+1",
]


@recipe("32-table-references", "every form of a reference to a table, and columns with marks in their name")
def table_references(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Datos"
    rows = [tuple(TABLE_COLUMNS[:-1])] + [tuple(["abcd"[r]] + [(r + 1) * 10 + c for c in range(1, 14)]) for r in range(4)]
    put(ws, "A3", rows)
    table = ws.ListObjects.Add(1, ws.Range("A3:N7"), NONE, 1)
    table.Name = "Tabla1"
    column = table.ListColumns.Add()
    column.Name = "Doble"
    column.DataBodyRange.Formula = "=[@[Uno dos]]*2+[@[a'[b']]]+[@1er]"
    table.ShowTotals = True
    table.ListColumns(2).TotalsCalculation = 1
    put(ws, "Q3", [("Valor",), (1,), (2,)])
    ws.ListObjects.Add(1, ws.Range("Q3:Q5"), NONE, 1).Name = "Otra"
    ws.Range("S4").Formula2 = "=Tabla1[@[Uno dos]]"
    ws.Range("S5").Formula2 = "=SUM(Tabla1[@])"
    ws.Range("S6").Formula2 = "=SUM(Tabla1[@[Uno dos]:[n'#]])"
    ws.Range("S7").Formula2 = "=Tabla1[[#This Row],[Clave]]"
    ws.Range("S9").Formula2 = "=IFERROR(Tabla1[@Clave],\"fuera\")"
    wb.Names.Add("TodaLaTabla", "=Tabla1")
    wb.Names.Add("UnaColumna", "=Tabla1[Uno dos]")
    other = wb.Worksheets.Add(NONE, ws)
    other.Name = "Formas"
    for row, formula in enumerate(TABLE_FORMULAS, 1):
        other.Cells(row, 1).Value = "'" + formula
        try:
            other.Cells(row, 2).Formula2 = formula
        except pywintypes.com_error:
            other.Cells(row, 1).Value = f"'rechazada {formula}"


@recipe("33-growing-table", "a table with cells free around it, and what refers to all its rows")
def growing_table(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Datos"
    put(ws, "B3", [("Clave", "Uds", "Precio", "Total")] + [(f"k{i}", i, i * 1.5, None) for i in (1, 2, 3)])
    table = ws.ListObjects.Add(1, ws.Range("B3:E6"), NONE, 1)
    table.Name = "Tabla"
    ws.Range("E4:E6").Formula = "=[@Uds]*[@Precio]"
    ws.Range("D4:D6").NumberFormat = "0.00"
    ws.Range("E4:E6").Interior.Color = 0x99FFFF
    ws.Range("D4:D6").FormatConditions.Add(1, 5, "=2").Font.Bold = True
    ws.Range("C4:C6").Validation.Add(1, 1, 1, "0", "1000")
    put(ws, "J20", [(f,) for f in ("=SUM(C4:C6)", "=SUM(C3:C6)", "=SUM(C2:C6)", "=SUM(C5:C6)", "=SUM(B4:E6)", "=SUM($C$4:$C$6)", "=C6", "=SUM(Tabla[Uds])")])
    put(ws, "K1", [("=ROWS(Tabla)",), ("=COLUMNS(Tabla)",)])
    wb.Names.Add("Unidades", "=Datos!$C$4:$C$6")


# What is typed in the cell of each rule of `34-validations`.
RULE_INPUTS = [
    "5", "5.5", "0", "-3", "1", "10", "11", "'5", "'10", "'abc", "'Sí", "'sí", "'Sí ", "'No", "'x", "'", "'  ", "'a;b",
    "TRUE", "FALSE", "'VERDADERO", "#N/A", "45000", "45000.5", "45001", "0.5", "0.75", "=5", "=NA()", "=1=1", "", "1E+20", "0.1", "1.25", "'12345", "'Abierto",
]
# Type, operator, formulas, and whether blanks are allowed. The formulas are in the language of Excel.
RULES = [
    *[(1, op, "1", "10" if op < 3 else "", True) for op in range(1, 9)],
    *[(2, op, "1.25", "10" if op < 3 else "", True) for op in range(1, 9)],
    *[(4, op, "45000", "45001" if op < 3 else "", True) for op in range(1, 9)],
    *[(5, op, "0.5", "0.75" if op < 3 else "", True) for op in range(1, 9)],
    *[(6, op, "1", "3" if op < 3 else "", True) for op in range(1, 9)],
    *[(kind, 1, "1", "10", False) for kind in (1, 2, 6)],
    # The limits in cells: one that is relative, an empty one, a text, an error, a number as text.
    (1, 1, "=$AA1", "=$AB1", True), (1, 1, "=Listas!$F$2", "=Listas!$F$1", True),
    *[(kind, 5, limit, "", blank) for kind in (1, 2) for limit in ("=Listas!$C$1", "=Listas!$D$1", "=Listas!$E$1", "=Listas!$F$3") for blank in (True, False)],
    (2, 1, "10", "=1", True), (2, 3, "=0.1", "", True), (2, 6, "=SUMA(Listas!$F$1:$F$2)", "", True), (1, 5, "=Listas!$F$1:$F$2", "", True),
    # Lists.
    *[(3, 1, "Sí, No,10,1.25,VERDADERO", "", blank) for blank in (True, False)],
    *[(3, 1, source, "", blank) for source in ("=Listas!$A$1:$A$6", "=Listas!$B$1:$B$4", "=ConHuecos", "=Estados") for blank in (True, False)],
    (3, 1, "=INDIRECTO(\"Tabla[Estado]\")", "", False), (3, 1, "=INDIRECTO(\"Listas!A1:A2\")", "", False), (3, 1, "=DESREF(Listas!$A$1,0,0,2)", "", False),
    (3, 1, "=SI(Listas!$F$1=5,Listas!$A$1:$A$2,Listas!$B$1:$B$1)", "", False), (3, 1, "=Listas!$F$1", "", False), (3, 1, "=Listas!$A$1:$C$1", "", False),
    (3, 1, "=Listas!$E$1", "", False), (3, 1, "=INDIRECTO(\"Nada\")", "", False), (3, 1, "=INDIRECTO(\"Nada\")", "", True),
    # Formulas.
    *[(7, 1, formula, "", blank) for formula in ("=ESNUMERO(B1)", "=B1", "=Listas!$C$1", "=B1>5", "=Listas!$C$1=1", "=\"VERDADERO\"", "=NOD()", "=LARGO(B1)=1") for blank in (True, False)],
    (7, 1, "=CONTAR.SI($B$1:$B$200,B1)=1", "", False), (7, 1, "=SUMA($B$1:$B$200)<=10", "", False), (7, 1, "=Y(ESTEXTO(B1),IGUAL(B1,MAYUSC(B1)))", "", False), (7, 1, "={1,0}", "", False),
]


@recipe("34-validations", "what each kind of data validation accepts")
def validations(app, wb, tmp):
    lists = wb.Worksheets(1)
    lists.Name = "Listas"
    put(lists, "A1", [("Sí",), ("No",), (10,), (45000,), (True,), ("'5",)])
    lists.Range("A4").NumberFormat = "dd/mm/yyyy"
    put(lists, "B1", [("x",), (None,), ("y",), (3,)])
    put(lists, "D1", [("texto",)])
    put(lists, "E1", [("=NA()",)])
    put(lists, "F1", [(5,), (1,), ("'3",)])
    put(lists, "H1", [("Estado",), ("Abierto",), ("Cerrado",), (5,)])
    lists.ListObjects.Add(1, lists.Range("H1:H4"), None, 1).Name = "Tabla"
    wb.Names.Add("Estados", "=Tabla[Estado]")
    wb.Names.Add("ConHuecos", "=Listas!$B$1:$B$4")
    ws = wb.Worksheets.Add(NONE, lists)
    ws.Name = "Reglas"
    ws.Activate()
    ws.Range("A1").Resize(1, 3).Value = [("Regla", "Celda", "Se acepta")]
    for i, typed in enumerate(RULE_INPUTS):
        ws.Cells(1, 4 + i).Value = "'" + typed
    for row, (kind, operator, first, second, blank) in enumerate(RULES, 2):
        cell = ws.Cells(row, 2)
        cell.Select()
        # Relative references are said from the first row, and are those of this one.
        first = re.sub(r"(?<=[( ,=])B1\b", f"B{row}", first).replace("$AA1", f"$BA{row}").replace("$AB1", f"$BB{row}")
        second = second.replace("$AB1", f"$BB{row}")
        ws.Range(f"BA{row}:BB{row}").Value = [(1, 10)]
        ws.Cells(row, 1).Value = f"'{kind} {operator} {first} {second} {blank}"
        try:
            cell.Validation.Add(kind, 1, operator, first, second or NONE)
        except pywintypes.com_error:
            ws.Cells(row, 1).Value = f"'rechazada {first}"
            continue
        cell.Validation.IgnoreBlank = blank
        cell.Validation.ErrorTitle = f"Fila {row}"
        accepted = []
        for typed in RULE_INPUTS:
            # `1E+20` leaves a format behind.
            cell.NumberFormat = "General"
            cell.Formula = typed
            accepted.append(bool(cell.Validation.Value))
        cell.ClearContents()
        cell.NumberFormat = "General"
        ws.Range(ws.Cells(row, 4), ws.Cells(row, 3 + len(RULE_INPUTS))).Value = [tuple(accepted)]


# Values, limits (type and value) and options of the data bars of `35-bars-icons`. The types: 0 number,
# 1 lowest, 2 highest, 3 percent, 4 formula, 5 percentile, 6 and 7 automatic.
BAR_VALUES = {
    "positive": [0, 1, 2.5, 5, 10], "mixed": [-5, -1, 0, 4, 10], "negative": [-10, -5, -2, -1, -0.5], "high": [100, 101, 103, 106, 110],
    "same": [4, 4, 4, 4, 4], "below": [-4, -4, -4, -4, -4], "zeros": [0, 0, 0, 0, 0], "odd": [1, None, "x", True, 9], "error": [1, "=NA()", 9, 5, 3],
}
AUTO, WHOLE = ((6, None), (7, None)), ((1, None), (2, None))
BARS = [
    ("positive", *AUTO, {}),  # its full bar tells where the cell is in the page
    *[(values, *AUTO, {}) for values in ("mixed", "negative", "high", "same", "below", "zeros", "odd", "error")],
    *[(values, *WHOLE, {}) for values in ("positive", "mixed", "negative", "high", "same", "below", "zeros")],
    *[(values, *limits, {"axis": axis}) for axis in (1, 2) for values, limits in (("mixed", AUTO), ("positive", AUTO), ("negative", AUTO), ("mixed", WHOLE), ("high", WHOLE), ("same", WHOLE), ("below", WHOLE))],
    ("positive", (0, 2), (0, 8), {}), ("mixed", (0, -2), (0, 8), {}), ("mixed", (0, 2), (0, 8), {}), ("positive", (3, 20), (3, 80), {}), ("positive", (5, 20), (5, 80), {}),
    ("positive", (4, "=1+1"), (4, "=5"), {}), ("positive", (4, "=$B$5"), (4, "=$B$6-1"), {}), ("high", (3, 10), (3, 90), {}), ("positive", (0, 8), (0, 2), {}),
    ("negative", (0, -8), (0, -1), {}), ("mixed", (0, -20), (0, 5), {}), ("positive", (6, None), (0, 5), {}), ("high", (1, None), (7, None), {}),
    *[(values, *AUTO, {"leftwards": True}) for values in ("positive", "mixed", "negative")],
    ("mixed", *AUTO, {"leftwards": True, "axis": 1}),
    ("positive", *AUTO, {"lengths": (10, 90)}), ("mixed", *AUTO, {"lengths": (10, 90)}), ("negative", *AUTO, {"lengths": (10, 90)}), ("high", *WHOLE, {"lengths": (20, 60)}),
    ("same", *WHOLE, {"lengths": (10, 90)}), ("mixed", *WHOLE, {"lengths": (0, 50), "axis": 1}),
]
# Values, set, the limits after the first (type, value and whether it is not reached by the same value), and
# options: turned round, or the icon of each step (its number, and its set and place) or nothing.
ICON_VALUES = {"some": [0, 1, 2.5, 5, 10], "edges": [3.3, 6.7, 6.6, 10, 0], "same": [4, 4, 4], "odd": [1, None, "x", True, 9, 5], "error": [1, "=NA()", 9, 5], "negative": [-9, -6, -3, 0, -1]}
ICONS = [
    *[("some", which, None, {}) for which in range(1, 21)], *[(values, 1, None, {}) for values in ("edges", "same", "odd", "error", "negative")],
    ("negative", 14, None, {}), ("some", 1, None, {"turned": True}), ("some", 14, None, {"turned": True}), ("some", 18, None, {"turned": True}),
    ("some", 1, [(0, 2.5, False), (0, 5, False)], {}), ("some", 1, [(0, 2.5, True), (0, 5, True)], {}), ("some", 1, [(3, 20, False), (3, 80, False)], {}),
    ("some", 1, [(5, 50, True), (5, 100, True)], {}), ("some", 1, [(5, 20, False), (5, 80, False)], {}), ("some", 1, [(4, "=1+1", False), (4, "=$B$5", False)], {}),
    ("some", 1, [(0, 8, False), (0, 2, False)], {}), ("some", 1, [(0, 2, False), (3, 60, True)], {}),
    ("some", 1, None, {"icons": [(1, 1, 3), None, (5, 2, 2)]}), ("some", 18, None, {"icons": [None, (7, 3, 3), (9, 3, 1)]}),
]


@recipe("35-bars-icons", "data bars and icon sets with every kind of limit; `marks` writes down where Excel draws them")
def bars_icons(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Barras"
    for i, (values, low, high, options) in enumerate(BARS):
        top = 2 + 6 * i
        for k, value in enumerate(BAR_VALUES[values]):
            ws.Cells(top + k, 2).Value = value
        bar = ws.Range(ws.Cells(top, 2), ws.Cells(top + 4, 2)).FormatConditions.AddDatabar()
        bar.BarFillType = 0
        bar.BarColor.Color, bar.AxisColor.Color = 0x0000FF, 0xFF0000
        bar.NegativeBarFormat.ColorType = 0
        bar.NegativeBarFormat.Color.Color = 0x00FF00
        bar.AxisPosition = options.get("axis", 0)
        for point, (kind, value) in ((bar.MinPoint, low), (bar.MaxPoint, high)):
            point.Modify(kind) if value is None else point.Modify(kind, value)
        if options.get("leftwards"):
            bar.Direction = -5004
        if "lengths" in options:
            bar.PercentMin, bar.PercentMax = options["lengths"]
    ws.Columns(1).ColumnWidth = 2
    ws.Columns(2).ColumnWidth = 40

    ws = wb.Worksheets.Add(NONE, ws)
    ws.Name = "Iconos"
    row = 1
    for values, which, limits, options in ICONS:
        numbers = ICON_VALUES[values]
        ws.Cells(row, 2).Value = "h"
        for k, value in enumerate(numbers, 1):
            ws.Cells(row + k, 2).Value = value
        rule = ws.Range(ws.Cells(row + 1, 2), ws.Cells(row + len(numbers), 2)).FormatConditions.AddIconSetCondition()
        rule.IconSet = wb.IconSets(which)
        rule.ReverseOrder = options.get("turned", False)
        for step, (kind, value, over) in enumerate(limits or [], 2):
            limit = rule.IconCriteria(step)
            limit.Type, limit.Value, limit.Operator = kind, value, 5 if over else 7
        for step, icon in enumerate(options.get("icons", []), 1):
            rule.IconCriteria(step).Icon = icon[0] if icon else -1
        row += len(numbers) + 2

    # Several rules in the same cells.
    ws = wb.Worksheets.Add(NONE, ws)
    ws.Name = "Juntas"
    for col in range(1, 8):
        for k in range(5):
            ws.Cells(2 + k, col).Value = 10 + k
    column = lambda col: ws.Range(ws.Cells(2, col), ws.Cells(6, col))

    def above_12(col, stop, fill=None):
        ws.Activate()
        ws.Cells(2, col).Select()
        rule = column(col).FormatConditions.Add(2, 0, f"={'ABCDEFG'[col - 1]}2>12")
        rule.StopIfTrue = stop
        if fill:
            rule.Interior.Color = fill
        rule.SetLastPriority()

    def bar_of(col, color):
        bar = column(col).FormatConditions.AddDatabar()
        bar.BarFillType, bar.BarColor.Color = 0, color
        bar.SetLastPriority()

    above_12(1, True)
    column(1).FormatConditions.AddIconSetCondition().SetLastPriority()
    above_12(2, True)
    bar_of(2, 0x0000FF)
    above_12(3, False, 0xFF0000)
    bar_of(3, 0x0000FF)
    bar_of(4, 0x0000FF)
    bar_of(4, 0x00FF00)
    bar_of(5, 0x0000FF)
    column(5).FormatConditions(1).ShowValue = False
    icons = column(6).FormatConditions.AddIconSetCondition()
    icons.ShowIconOnly = True
    icons.SetLastPriority()
    # The look that Excel gives by itself, and one with everything changed.
    column(7).FormatConditions.AddDatabar()


@recipe("30-functions", "one formula for almost every function", generated=True)
def functions(app, wb, tmp):
    formulas.data(wb.Worksheets(1))
    ws = wb.Worksheets.Add(NONE, wb.Worksheets(1))
    ws.Name = "Funciones"
    for i, formula in enumerate(formulas.cases(), 1):
        try:
            ws.Cells(i, 1).Formula2 = formula
        except pywintypes.com_error:
            ws.Cells(i, 1).Value = f"'rechazada {formula}"


@recipe("31-edge-cases", "the most used functions with empty cells, texts, errors, dates and arrays", generated=True)
def edge_cases(app, wb, tmp):
    edges.data(wb.Worksheets(1))
    ws = wb.Worksheets.Add(NONE, wb.Worksheets(1))
    ws.Name = "Casos"
    before = app.Calculation
    app.Calculation = -4135  # manual, until every formula is in place
    try:
        for i, formula in enumerate(edges.cases(), 1):
            try:
                ws.Cells(i, 1).Formula2 = formula
            except pywintypes.com_error:
                ws.Cells(i, 1).Value = f"'rechazada {formula}"
        old = wb.Worksheets.Add(NONE, wb.Worksheets(2))
        old.Name = "Antiguas"
        for i, formula in enumerate(edges.legacy(), 20):  # no row of the data beside them
            old.Cells(i, 30).Formula = formula
    finally:
        app.Calculation = before


@recipe("29-many-rows", "100,000 rows by 20 columns with formulas", generated=True)
def many(app, wb, tmp):
    ws = wb.Worksheets(1)
    ws.Name = "Grande"
    rows, step = 100_000, 20_000
    ws.Range("A1:T1").Value = tuple(f"Campo {i + 1}" for i in range(20))
    for start in range(0, rows, step):
        block = [
            tuple([r + 1, f"Cliente {r % 5000}", 45000 + r % 900] + [round((r * (c + 7)) % 9973 / 7, 2) for c in range(16)])
            for r in range(start, start + step)
        ]
        part(ws.Range(f"A{start + 2}"), "Resize", step, 19).Value = block
    ws.Range(f"T2:T{rows + 1}").Formula = "=D2*E2+S2"
    set_format(ws.Range(f"C2:C{rows + 1}"), "dd/mm/yyyy")
    set_format(ws.Range(f"D2:S{rows + 1}"), "#,##0.00")


@recipe("36-rules", "a conditional format of each kind, over all sorts of values")
def each_rule(app, wb, tmp):
    _, _, refused = highlights.build(app, wb)
    for name, error in refused:
        print(f"  Excel refused {name}: {error}")


RECIPES["36-rules"]["seed"] = highlights.seed
