"""Makes the PDFs that people pass to Word and that the public files lack, with the programs that people use: a page printed from Chrome,
which is also how Google Docs writes its PDFs, and LibreOffice. All the content is fictional. python -m pdfqa.make_word"""
import subprocess
import sys
from pathlib import Path

from .paths import WORK, headless

BASE = WORK / "word"
OFFICE = Path("C:/Program Files/LibreOffice/program/soffice.exe")
CSS = "@page{size:A4;margin:22mm 20mm} body{font:11pt/1.35 Calibri,Carlito,sans-serif;color:#111} h1{font-size:20pt} h2{font-size:14pt;color:#1f4e79} table{border-collapse:collapse;width:100%} td,th{border:1px solid #555;padding:4px 6px;text-align:left} .n{text-align:right}"
SENTENCE = ["El arrendador entrega la vivienda en buen estado y el arrendatario declara conocerlo y aceptarlo. ", "La renta se pagará dentro de los siete primeros días de cada mes mediante transferencia. ",
            "Cualquier obra necesita el permiso por escrito de la propiedad, que no podrá negarlo sin motivo. ", "Las partes se someten a los juzgados de Valdoria para resolver sus diferencias. "]


def prose(n, start=0):
    return "".join(SENTENCE[(start + i) % 4] for i in range(n))


def rows(count, kinds):
    return "".join("<tr>" + "".join(f"<td class={c}>{f(i)}</td>" for c, f in kinds) + "</tr>" for i in range(count))


PAGES = {
    "contract": "<h1 style='text-align:center'>CONTRATO DE ARRENDAMIENTO</h1><p style='text-align:right'>Valdoria, 3 de marzo de 2026</p>"
        + "".join(f"<h2>{n}. {t}</h2><p style='text-align:justify'><b>{n}.1.</b> {prose(3, n)}</p><p style='text-align:justify'><b>{n}.2.</b> {prose(4, n + 1)}</p>" for n, t in enumerate(["Objeto", "Duración", "Renta", "Gastos", "Obras", "Fianza", "Fuero"], 1))
        + "<p>Firmado por duplicado:</p><p>_____________________ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; _____________________</p><p>El arrendador &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; El arrendatario</p>",
    "invoice": "<style>.p td,.p th{border:0;border-bottom:1px solid #ccc}.p th{background:#222;color:#fff}</style><table class=x><tr><td style='border:0'><h1>Taller Marisma</h1>Calle del Puerto, 4<br>46000 Valdoria<br>B00000000"
        "</td><td style='border:0;text-align:right'><b>FACTURA 2026-0147</b><br>Fecha: 14/02/2026<br>Vence: 16/03/2026</td></tr></table><p><b>Cliente</b><br>Cooperativa Eastwick<br>Muelle Norte, 12</p><table class=p><tr><th>Concepto<th>Cantidad<th>Precio<th>Importe</tr>"
        + rows(7, [("l", lambda i: ["Reparación de casco", "Pintura antiincrustante", "Mano de obra", "Tornillería inoxidable", "Transporte", "Grúa", "Revisión eléctrica"][i]), ("n", lambda i: i + 1), ("n", lambda i: f"{85 + i * 7},50 €"), ("n", lambda i: f"{(85.5 + i * 7) * (i + 1):.2f} €".replace(".", ","))])
        + "</table><table style='width:45%;margin-left:55%'><tr><td style='border:0'>Base imponible<td class=n style='border:0'>3.297,00 €<tr><td style='border:0'>IVA 21 %<td class=n style='border:0'>692,37 €<tr><td style='border:0'><b>Total</b><td class=n style='border:0'><b>3.989,37 €</b></table>"
        "<p style='font-size:8pt;color:#666'>Pago por transferencia. Pasado el vencimiento se aplicará el interés legal.</p>",
    "curriculum": "<style>.c{display:grid;grid-template-columns:32% 1fr;gap:18px}.s{background:#eef2f5;padding:12px;font-size:9.5pt}h2{border-bottom:1px solid #999}</style><div class=c><div class=s><h1>Lucía Ferrer Prat</h1><p>Diseñadora de producto</p><h2>Contacto</h2><p>lucia@example.com<br>600 000 000<br>Valdoria</p>"
        "<h2>Idiomas</h2><ul><li>Español, nativo<li>Inglés, C1<li>Francés, B1</ul><h2>Herramientas</h2><ul><li>Figma<li>Blender<li>HTML y CSS</ul></div><div><h2>Experiencia</h2>"
        + "".join(f"<p><b>{r}</b><br><i>{e}, {y}</i></p><ul><li>{prose(1, k)}<li>{prose(1, k + 1)}<li>{prose(1, k + 2)}</ul>" for k, (r, e, y) in enumerate([("Diseñadora jefe", "Northmere Studio", "2022 a hoy"), ("Diseñadora", "Taller Marisma", "2018 a 2022"), ("Becaria", "Cooperativa Eastwick", "2016 a 2018")]))
        + "<h2>Formación</h2><p><b>Grado en Diseño Industrial</b><br>Universidad de Valdoria, 2012 a 2016</p></div></div>",
    "minutes": "<h1>Acta de la reunión</h1><p><b>Fecha:</b> 9 de abril de 2026<br><b>Asistentes:</b> Marc Vidal, Lucía Ferrer, Ana Soto</p><h2>Orden del día</h2><ol><li>Lectura del acta anterior<li>Presupuesto<ol type=a><li>Obras<li>Personal</ol><li>Ruegos y preguntas</ol><h2>Acuerdos</h2>"
        "<ul><li>Se aprueba el acta anterior por unanimidad.<li>Se aprueba el presupuesto con <b>dos cambios</b>:<ul><li>Obras baja a <i>12.000 €</i>.<li>Personal sube a <u>31.500 €</u>.</ul><li>La próxima reunión será el <a href='https://example.com/calendario'>7 de mayo</a>.</ul>"
        f"<h2>Notas</h2><p>{prose(5)}</p><p>{prose(4, 2)}</p><p>Texto <s>retirado</s>, H<sub>2</sub>O, 25 m<sup>2</sup>, <span style='color:#c00000'>urgente</span> y <span style='background:#ff0'>resaltado</span>.</p>",
    "report": f"<h1>Informe de actividad</h1><p>{prose(6)}</p><h2>Ventas por zona</h2><table><tr><th rowspan=2>Zona<th colspan=2>2025<th colspan=2>2026</tr><tr><th>Uds.<th>Importe<th>Uds.<th>Importe</tr>"
        + rows(6, [("l", lambda i: ["Norte", "Sur", "Este", "Oeste", "Centro", "Islas"][i]), *[("n", lambda i, k=k: f"{(i + 3) * 37 * (k + 1):,}".replace(",", ".")) for k in range(4)]])
        + f"</table><p>{prose(5, 1)}</p><h2>Existencias</h2><table><thead><tr><th>Código<th>Artículo<th>Estado</thead>" + rows(60, [("l", lambda i: f"A-{100 + i}"), ("l", lambda i: f"Pieza de recambio número {i + 1}"), ("l", lambda i: "Disponible" if i % 3 else "Agotada, llega en la semana siguiente")]) + f"</table><h2>Conclusión</h2><p>{prose(7, 2)}</p>",
    "paper": f"<style>.t{{column-count:2;column-gap:8mm;font:9.5pt/1.25 'Times New Roman';text-align:justify}}h2{{font-size:11pt;color:#000}}</style><h1 style='text-align:center;font-family:Times New Roman'>On the drift of moored buoys</h1><p style='text-align:center'>Ana Soto and Marc Vidal<br><i>University of Valdoria</i></p><div class=t><p><b>Abstract.</b> "
        + "We study how buoys drift when the tide turns. " * 6 + "</p>" + "".join(f"<h2>{n}. {t}</h2>" + "".join(f"<p>{(f'Paragraph {n}.{p} measures the mooring line at slack water and compares it with the model of the harbour. ') * 5}</p>" for p in range(1, 5)) for n, t in enumerate(["Introduction", "Method", "Results", "Discussion"], 1)) + "</div>",
    "form": "<h1>Solicitud de inscripción</h1><form><p>Nombre: <input type=text name=nombre value='Lucía Ferrer Prat' size=40></p><p>Correo: <input type=text name=correo value='lucia@example.com' size=40></p><p><input type=checkbox name=socio checked> Soy socia de la cooperativa</p><p><input type=checkbox name=aviso> Quiero recibir avisos</p>"
        "<p>Turno: <select name=turno><option>Mañana<option selected>Tarde</select></p><p>Observaciones:<br><textarea name=obs rows=4 cols=60>Llegaré diez minutos tarde el primer día.</textarea></p></form>",
    "notes": "<style>body{font-family:Arial;font-size:12pt}</style><p>cosas para el lunes</p><p>- llamar a Ana<br>- pedir las llaves<br>- mirar lo del seguro (¿cuánto era?)</p><p><b>IMPORTANTE</b> no olvidar el recibo</p><p>1) banco<br>2) correos<br>3) ferretería: tornillos del 8, tacos, cinta</p><p style='margin-left:40px'>el de la ferretería cierra a las 13:30</p>",
}


def main():
    pages, out = BASE / "pages", BASE / "world"
    pages.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    for name, body in PAGES.items():
        (pages / f"{name}.html").write_text(f"<!doctype html><html lang=es><meta charset=utf-8><title>{name}</title><style>{CSS}</style><body>{body}</body></html>", encoding="utf-8")
    failed = []
    # With the header and footer that Chrome puts when a person prints, in one of them, and without them, as Google Docs does.
    for name in PAGES:
        target = out / f"chrome-{name}.pdf"
        command = [headless(), "--headless", f"--user-data-dir={BASE / 'chrome-profile'}", f"--print-to-pdf={target}", *([] if name == "report" else ["--no-pdf-header-footer"]), (pages / f"{name}.html").as_uri()]
        subprocess.run(command, capture_output=True, timeout=60)
        failed += [] if target.exists() else [target.name]
    if OFFICE.exists():
        made = BASE / "office"
        subprocess.run([OFFICE, f"-env:UserInstallation={(BASE / 'office-profile').as_uri()}", "--headless", "--norestore", "--convert-to", "pdf:writer_web_pdf_Export", "--outdir", made, *(pages / f"{n}.html" for n in PAGES)], capture_output=True, timeout=120)
        # And documents of Word printed by LibreOffice, which is what those who do not have Word do.
        corpus = [BASE / "docx" / f"{n}.docx" for n in ("50-contract-es", "51-proposal-en", "13-tables-merged-es", "10-lists-multilevel-en")]
        subprocess.run([OFFICE, f"-env:UserInstallation={(BASE / 'office-profile').as_uri()}", "--headless", "--norestore", "--convert-to", "pdf", "--outdir", made, *corpus], capture_output=True, timeout=120)
        for one in made.glob("*.pdf"):
            one.replace(out / f"office-{one.name}")
    else:
        failed.append("LibreOffice is not here")
    print(f"{len(list(out.glob('*.pdf')))} files in {out}" + (f"; failed: {', '.join(failed)}" if failed else ""))
    return bool(failed)


if __name__ == "__main__":
    sys.exit(main())
