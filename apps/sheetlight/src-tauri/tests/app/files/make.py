"""Makes the workbook of the tests of this folder: `python make.py` (needs xlsxwriter)."""
from datetime import datetime
from pathlib import Path

import xlsxwriter

book = xlsxwriter.Workbook(Path(__file__).with_name("rules.xlsx"))
book.set_properties({"created": datetime(2026, 1, 1)})
sheet = book.add_worksheet("Reglas")
days = book.add_worksheet("Días")
for row, day in enumerate(["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]):
    days.write(row, 0, day)

sheet.write_row("A1", ["Estado", "Unidades", "Nota", "Día", "Sin flecha"])
sheet.data_validation("A2:A9", {"validate": "list", "source": ["Abierto", "Cerrado", "En pausa"], "input_title": "Estado", "input_message": "Elige uno de los tres."})
sheet.data_validation("B2:B9", {"validate": "integer", "criteria": "between", "minimum": 1, "maximum": 100, "error_title": "Unidades", "error_message": "De 1 a 100."})
sheet.data_validation("C2:C9", {"validate": "length", "criteria": "<=", "value": 5, "error_type": "warning", "error_title": "Nota larga", "error_message": "Mejor hasta 5 letras."})
sheet.data_validation("D2:D9", {"validate": "list", "source": "=Días!$A$1:$A$7", "error_type": "information", "error_title": "Otro día", "error_message": "No es un día de la semana."})
sheet.data_validation("E2:E9", {"validate": "list", "source": ["Sí", "No"], "dropdown": False})
sheet.write("F1", "Prioridad")
sheet.write("H1", "Aviso")
sheet.data_validation("F2:F9", {"validate": "list", "source": ["Alta", "Baja"], "error_type": "warning", "error_title": "Prioridad", "error_message": "Mejor Alta o Baja."})
sheet.data_validation("H2:H9", {"validate": "list", "source": ["Correo", "Carta"], "error_type": "information", "error_title": "Otro aviso", "error_message": "No es de los habituales."})

marks = book.add_worksheet("Dibujos")
for row, value in enumerate([1, 3, 5, 7, 10]):
    for col in range(5):
        marks.write_number(row, col, value - 5 if col == 1 else value)
marks.conditional_format("A1:A5", {"type": "data_bar", "bar_color": "#638EC6", "data_bar_2010": True})
marks.conditional_format("B1:B5", {"type": "data_bar", "bar_color": "#63C384", "data_bar_2010": True, "bar_solid": True})
marks.conditional_format("C1:C5", {"type": "icon_set", "icon_style": "3_traffic_lights"})
marks.conditional_format("D1:D5", {"type": "3_color_scale"})
marks.conditional_format("E1:E5", {"type": "cell", "criteria": ">", "value": 4, "format": book.add_format({"bg_color": "#FFEB9C"})})
marks.write_row("A7", ["amarillo", "azul"])
marks.write("A7", "amarillo", book.add_format({"bg_color": "#FFFF00"}))
marks.write("B7", "azul", book.add_format({"bg_color": "#1F3864"}))
marks.add_table("A9:B12", {"columns": [{"header": "Zona"}, {"header": "Total"}], "data": [["Norte", 1], ["Sur", 2], ["Este", 3]], "style": "Table Style Medium 9"})
book.close()
