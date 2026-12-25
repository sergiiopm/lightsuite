"""Hand-written parts for content Word can only create by starting other apps.

A chart needs Excel and an embedded object needs its server, so those parts are
written here and Word then opens and saves the file, which makes them its own.
"""

import io
import re
import zipfile

NS = (
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"'
)
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'


def _relate(parts, rel_id, kind, target):
    name = "word/_rels/document.xml.rels"
    entry = f'<Relationship Id="{rel_id}" Type="{REL}/{kind}" Target="{target}"/>'
    parts[name] = parts[name].replace(b"</Relationships>", entry.encode() + b"</Relationships>")


def _content_type(parts, entry):
    name = "[Content_Types].xml"
    if entry.encode() not in parts[name]:
        at = parts[name].index(b">", parts[name].index(b"<Types")) + 1
        parts[name] = parts[name][:at] + entry.encode() + parts[name][at:]


def replace_paragraph(parts, marker: str, xml: str) -> None:
    """Swap the whole paragraph that contains `marker`."""
    document = parts["word/document.xml"].decode()
    for match in re.finditer(r"<w:p[ >](?:(?!</w:p>).)*</w:p>", document, re.S):
        if marker in match.group(0):
            document = document[: match.start()] + xml + document[match.end():]
            parts["word/document.xml"] = document.encode()
            return
    raise LookupError(marker)


def _package(files: dict[str, str]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as package:
        for name, data in files.items():
            package.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), HEAD + data)
    return out.getvalue()


def workbook(categories, series) -> bytes:
    letters = "ABCDEFG"
    rows = [["", *[name for name, _ in series]]]
    rows += [[c, *[values[i] for _, values in series]] for i, c in enumerate(categories)]
    cells = ""
    for r, row in enumerate(rows, 1):
        cells += f'<row r="{r}">'
        for c, value in enumerate(row):
            ref = f"{letters[c]}{r}"
            cells += (f'<c r="{ref}" t="inlineStr"><is><t>{value}</t></is></c>' if isinstance(value, str) else f'<c r="{ref}"><v>{value}</v></c>')
        cells += "</row>"
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    types = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    return _package({
        "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        f'<Override PartName="/xl/workbook.xml" ContentType="{types}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="{types}.worksheet+xml"/></Types>',
        "_rels/.rels": f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/workbook.xml": f'<workbook xmlns="{main}" xmlns:r="{REL}"><sheets><sheet name="Hoja1" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        "xl/worksheets/sheet1.xml": f'<worksheet xmlns="{main}"><sheetData>{cells}</sheetData></worksheet>',
    })


def _chart_xml(kind, title, categories, series) -> str:
    n = len(categories)
    body = ""
    for i, (name, values) in enumerate(series):
        col = "BCDEFG"[i]
        cats = "".join(f'<c:pt idx="{k}"><c:v>{c}</c:v></c:pt>' for k, c in enumerate(categories))
        vals = "".join(f'<c:pt idx="{k}"><c:v>{v}</c:v></c:pt>' for k, v in enumerate(values))
        body += (
            f'<c:ser><c:idx val="{i}"/><c:order val="{i}"/><c:tx><c:strRef><c:f>Hoja1!${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{name}</c:v></c:pt></c:strCache></c:strRef></c:tx>'
            f'<c:cat><c:strRef><c:f>Hoja1!$A$2:$A${n + 1}</c:f><c:strCache><c:ptCount val="{n}"/>{cats}</c:strCache></c:strRef></c:cat>'
            f'<c:val><c:numRef><c:f>Hoja1!${col}$2:${col}${n + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="{n}"/>{vals}</c:numCache></c:numRef></c:val></c:ser>'
        )
    if kind == "pie":
        plot = f'<c:pieChart><c:varyColors val="1"/>{body}<c:firstSliceAng val="0"/></c:pieChart>'
    else:
        plot = (
            f'<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>{body}<c:gapWidth val="120"/><c:axId val="111"/><c:axId val="112"/></c:barChart>'
            '<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="112"/></c:catAx>'
            '<c:valAx><c:axId val="112"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="111"/></c:valAx>'
        )
    return (
        HEAD + f'<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}">'
        f'<c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="es-ES"/><a:t>{title}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>'
        f'<c:plotArea><c:layout/>{plot}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/></c:chart>'
        '<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>'
    )


def chart(parts, marker, index, kind, title, categories, series) -> None:
    name = f"chart{index}"
    parts[f"word/charts/{name}.xml"] = _chart_xml(kind, title, categories, series).encode()
    parts[f"word/embeddings/Sheet{index}.xlsx"] = workbook(categories, series)
    parts[f"word/charts/_rels/{name}.xml.rels"] = (
        HEAD + f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/package" Target="../embeddings/Sheet{index}.xlsx"/></Relationships>'
    ).encode()
    _content_type(parts, '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>')
    _content_type(parts, f'<Override PartName="/word/charts/{name}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>')
    _relate(parts, f"rIdQaChart{index}", "chart", f"charts/{name}.xml")
    replace_paragraph(parts, marker, (
        f'<w:p {NS}><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="5029200" cy="2743200"/><wp:docPr id="{900 + index}" name="Chart {index}" descr="{title}"/><wp:cNvGraphicFramePr/>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" '
        f'r:id="rIdQaChart{index}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    ))


def embedded_document(parts, marker, preview_png: bytes, sentence: str) -> None:
    """An OLE object: a Word document embedded with a picture of itself."""
    types = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    parts["word/embeddings/Embedded1.docx"] = _package({
        "[Content_Types].xml": f'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="{types}.main+xml"/></Types>',
        "_rels/.rels": f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/document.xml": f"<w:document {NS}><w:body><w:p><w:r><w:t>{sentence}</w:t></w:r></w:p></w:body></w:document>",
    })
    parts["word/media/olepreview.png"] = preview_png
    _content_type(parts, f'<Default Extension="docx" ContentType="{types}"/>')
    _content_type(parts, '<Default Extension="png" ContentType="image/png"/>')
    _relate(parts, "rIdQaOle", "package", "embeddings/Embedded1.docx")
    _relate(parts, "rIdQaOlePic", "image", "media/olepreview.png")
    replace_paragraph(parts, marker, (
        f'<w:p {NS}><w:r><w:object w:dxaOrig="4800" w:dyaOrig="3000"><v:shape id="_x0000_i1025" style="width:240pt;height:150pt" o:ole="">'
        '<v:imagedata r:id="rIdQaOlePic" o:title=""/></v:shape>'
        '<o:OLEObject Type="Embed" ProgID="Word.Document.12" ShapeID="_x0000_i1025" DrawAspect="Content" ObjectID="_1700000001" r:id="rIdQaOle"/></w:object></w:r></w:p>'
    ))


def tracked_move(parts, from_marker, to_marker, sentence, author, date) -> None:
    """A real move (w:moveFrom / w:moveTo). COM only makes one through the
    clipboard, which belongs to the user."""
    who = f'w:author="{author}" w:date="{date}"'
    def paragraph(tag, text_tag, base):
        return (
            f'<w:p {NS}><w:pPr><w:rPr><w:{tag} w:id="{base}" {who}/></w:rPr></w:pPr>'
            f'<w:{tag}RangeStart w:id="{base + 1}" {who} w:name="move1"/><w:{tag} w:id="{base + 2}" {who}><w:r><w:{text_tag} xml:space="preserve">{sentence}</w:{text_tag}></w:r></w:{tag}></w:p>'
        )
    # The range ends sit in the paragraph after, as Word writes them.
    replace_paragraph(parts, from_marker, paragraph("moveFrom", "t", 9100) + f'<w:moveFromRangeEnd {NS} w:id="9101"/>')
    replace_paragraph(parts, to_marker, paragraph("moveTo", "t", 9200) + f'<w:moveToRangeEnd {NS} w:id="9201"/>')


def group_shape(parts, marker) -> None:
    """Two shapes in a group. Word refuses to group shapes while hidden."""
    wps = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
    wpg = "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"
    def shape(index, geometry, x, color):
        return (
            f'<wps:wsp><wps:cNvPr id="{index}" name="Miembro {index}"/><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="{x}" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm>'
            f'<a:prstGeom prst="{geometry}"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{color}"/></a:solidFill></wps:spPr><wps:bodyPr/></wps:wsp>'
        )
    replace_paragraph(parts, marker, (
        f'<w:p {NS} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="{wps}" xmlns:wpg="{wpg}"><w:r><mc:AlternateContent><mc:Choice Requires="wpg"><w:drawing>'
        '<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="2286000" cy="914400"/><wp:docPr id="950" name="Grupo"/><wp:cNvGraphicFramePr/>'
        f'<a:graphic><a:graphicData uri="{wpg}"><wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2286000" cy="914400"/><a:chOff x="0" y="0"/><a:chExt cx="2286000" cy="914400"/></a:xfrm></wpg:grpSpPr>'
        + shape(951, "ellipse", 0, "4472C4") + shape(952, "star5", 1371600, "FFC000") +
        '</wpg:wgp></a:graphicData></a:graphic></wp:inline></w:drawing></mc:Choice></mc:AlternateContent></w:r></w:p>'
    ))


def sub(parts, pattern, replacement, name="word/document.xml") -> None:
    text, count = re.subn(pattern, replacement, parts[name].decode(), count=1, flags=re.S)
    if not count:
        raise LookupError(pattern)
    parts[name] = text.encode()
