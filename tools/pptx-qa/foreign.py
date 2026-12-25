"""Writes 12-foreign.pptx, what decks made by others bring: charts, tables, tabs, fonts that are not here.

    python foreign.py

Everything in it is fictional. It is written by hand on the slides of 01-text.pptx, without PowerPoint, because its
charts carry no workbook and its table names a style that the file does not hold.
"""

import re
import zipfile
from pathlib import Path

FIXTURES = Path(__file__).parents[2] / "crates/pptx/tests/fixtures"
NS = "http://schemas.openxmlformats.org"
CHART = f'xmlns:c="{NS}/drawingml/2006/chart" xmlns:a="{NS}/drawingml/2006/main" xmlns:r="{NS}/officeDocument/2006/relationships"'
PT = 12_700
QUARTERS = ["First", "Second", "Third", "Fourth"]
SERIES = [("Alpha", [4.3, 2.5, 3.5, 4.5]), ("Beta", [2.4, 4.4, 1.8, 2.8]), ("Gamma", [2, None, 3, 5])]


def reference(tag, values, kind):
    points = "".join(f'<c:pt idx="{i}"><c:v>{v}</c:v></c:pt>' for i, v in enumerate(values) if v is not None)
    return f'<c:{tag}><c:{kind}Ref><c:f>Sheet1!$A$1</c:f><c:{kind}Cache><c:ptCount val="{len(values)}"/>{points}</c:{kind}Cache></c:{kind}Ref></c:{tag}>'


def series(index, name, values, over=None, labels=""):
    flags = "".join(f'<c:{f} val="{int(f == labels)}"/>' for f in ("showLegendKey", "showVal", "showCatName", "showSerName", "showPercent", "showBubbleSize"))
    across = reference("xVal", over, "num") if over else reference("cat", QUARTERS, "str")
    return (f'<c:ser><c:idx val="{index}"/><c:order val="{index}"/>{reference("tx", [name], "str")}'
            + (f'<c:dLbls><c:dLblPos val="outEnd"/>{flags}</c:dLbls>' if labels else "")
            + across + reference("yVal" if over else "val", values, "num") + "</c:ser>")


def axes(first="catAx", flat=False):
    grid = '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>'

    def axis(kind, me, other, place, more, end):
        return (f'<c:{kind}><c:axId val="{me}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="{place}"/>{more}'
                f'<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>'
                f'<c:crossAx val="{other}"/><c:crosses val="autoZero"/>{end}</c:{kind}>')

    between = '<c:crossBetween val="between"/>'
    return axis(first, 1, 2, "l" if flat else "b", "", between if first == "valAx" else "") + axis("valAx", 2, 1, "b" if flat else "l", grid, between)


def plot(kind, before, body, after="", ends=None):
    ends = axes() if ends is None else ends
    return f'<c:{kind}Chart>{before}{body}{after}{"<c:axId val=%s1%s/><c:axId val=%s2%s/>" % (("\"",) * 4) if ends else ""}</c:{kind}Chart>{ends}'


def chart(what, title=""):
    text = lambda size: f'<a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="{size}" b="0"/></a:pPr>'
    head = f'<c:title><c:tx><c:rich>{text(1600)}<a:r><a:rPr lang="en-US" sz="1600" b="0"/><a:t>{title}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>' if title else ""
    return (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace {CHART}><c:roundedCorners val="0"/><c:chart>{head}<c:autoTitleDeleted val="{int(not title)}"/>'
            f'<c:plotArea><c:layout/>{what}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>'
            f'<c:txPr>{text(1200)}<a:endParaRPr lang="en-US"/></a:p></c:txPr></c:chartSpace>')


def charts():
    all_of = lambda **k: "".join(series(i, n, v, **k) for i, (n, v) in enumerate(SERIES))
    vary = lambda on: f'<c:varyColors val="{on}"/>'
    group = lambda g: f'<c:grouping val="{g}"/>{vary(0)}'
    one = [8.2, 3.2, 1.4, 1.2]
    dots = series(0, "Alpha", [2.7, 3.2, 0.8], [0.7, 1.8, 2.6])
    return [
        [chart(plot("bar", f'<c:barDir val="col"/>{group("clustered")}', all_of(labels="showVal"), '<c:gapWidth val="150"/>'), "Sales by quarter"),
         chart(plot("bar", f'<c:barDir val="bar"/>{group("percentStacked")}', all_of(), '<c:gapWidth val="50"/><c:overlap val="100"/>', axes(flat=True))),
         chart(plot("line", group("standard"), all_of(), '<c:marker val="1"/>')),
         chart(plot("area", group("stacked"), all_of()))],
        [chart(plot("pie", vary(1), series(0, "Alpha", one, labels="showPercent"), '<c:firstSliceAng val="0"/>', "")),
         chart(plot("doughnut", vary(1), series(0, "Alpha", one), '<c:firstSliceAng val="0"/><c:holeSize val="60"/>', "")),
         chart(plot("scatter", f'<c:scatterStyle val="lineMarker"/>{vary(0)}', dots, ends=axes("valAx"))),
         chart(plot("radar", f'<c:radarStyle val="marker"/>{vary(0)}', all_of()))],
    ]


def frame(number, name, x, y, w, h, uri, what):
    return (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{number}" name="{name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
            f'<p:xfrm><a:off x="{x * PT}" y="{y * PT}"/><a:ext cx="{w * PT}" cy="{h * PT}"/></p:xfrm><a:graphic><a:graphicData uri="{NS}/drawingml/2006/{uri}">{what}</a:graphicData></a:graphic></p:graphicFrame>')


def table(style):
    cell = lambda t: f'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400"/><a:t>{t}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>'
    rows = [["Region", "Alpha", "Beta"], ["North", "12", "40"], ["South", "31", "8"], ["Total", "43", "48"]]
    return (f'<a:tbl><a:tblPr firstRow="1" lastRow="1" bandRow="1"><a:tableStyleId>{style}</a:tableStyleId></a:tblPr><a:tblGrid>{f"<a:gridCol w=%s{130 * PT}%s/>" % (("\"",) * 2) * 3}</a:tblGrid>'
            + "".join(f'<a:tr h="{28 * PT}">{"".join(map(cell, r))}</a:tr>' for r in rows) + "</a:tbl>")


def box(number, name, x, y, w, h, paragraphs, look=""):
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{number}" name="{name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x * PT}" y="{y * PT}"/><a:ext cx="{w * PT}" cy="{h * PT}"/></a:xfrm>'
            f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{look}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>{paragraphs}</p:txBody></p:sp>')


def said(text, more="", face="", paragraph=""):
    latin = f'<a:latin typeface="{face}"/>' if face else ""
    return f'<a:p>{paragraph}<a:r><a:rPr lang="en-US" sz="1800" {more}>{latin}</a:rPr><a:t>{text}</a:t></a:r></a:p>'


def texts():
    tabs = f'<a:pPr><a:tabLst><a:tab pos="{150 * PT}" algn="l"/><a:tab pos="{360 * PT}" algn="r"/></a:tabLst></a:pPr>'
    soft = '<a:solidFill><a:srgbClr val="4472C4"/></a:solidFill><a:effectLst><a:softEdge rad="127000"/></a:effectLst>'
    return (frame(10, "Table", 40, 40, 390, 112, "table", table("{69012ECD-51FC-41F1-AA8D-1B2483CD663E}"))
            + box(11, "Tabs", 480, 40, 440, 70, said("Start\tMiddle\tEnd", paragraph=tabs) + said("A\tB\t1,234", paragraph=tabs))
            + box(12, "Missing", 480, 130, 440, 40, said("A font that nobody has", face="Slidelight Unknown"))
            + box(13, "Office", 480, 190, 440, 40, said("A font that only Office has", face="Aptos Display"))
            + box(14, "Underlined", 40, 220, 390, 40, said("Only this", 'u="sng"').replace("</a:p>", "") + said(" and not this").replace("<a:p>", ""))
            + box(15, "Soft", 480, 260, 200, 120, "<a:p><a:endParaRPr lang=\"en-US\"/></a:p>", soft))


def main():
    source = zipfile.ZipFile(FIXTURES / "01-text.pptx")
    parts = {n: source.read(n) for n in source.namelist()}
    slides, kinds, count = charts(), "", 0
    for index in range(1, 5):
        name, links = f"ppt/slides/slide{index}.xml", f"ppt/slides/_rels/slide{index}.xml.rels"
        body = texts() if index == 3 else ""
        for nth, xml in enumerate(slides[index - 1] if index < 3 else []):
            count += 1
            parts[f"ppt/charts/chart{count}.xml"] = xml.encode()
            kinds += f'<Override PartName="/ppt/charts/chart{count}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
            link = f'<Relationship Id="rC{count}" Type="{NS}/officeDocument/2006/relationships/chart" Target="../charts/chart{count}.xml"/></Relationships>'
            parts[links] = parts[links].replace(b"</Relationships>", link.encode())
            body += frame(10 + nth, f"Chart {count}", 20 + nth % 2 * 480, 10 + nth // 2 * 265, 440, 250, "chart", f'<c:chart {CHART} r:id="rC{count}"/>')
        xml = re.sub(r"<p:timing.*?</p:timing>|<p:transition.*?</p:transition>", "", parts[name].decode(), flags=re.S)
        parts[name] = re.sub(r"(<p:spTree>.*?(?:</p:grpSpPr>|<p:grpSpPr/>)).*</p:spTree>", lambda m: f"{m[1]}{body}</p:spTree>", xml, flags=re.S).encode()
    parts["[Content_Types].xml"] = parts["[Content_Types].xml"].replace(b"</Types>", kinds.encode() + b"</Types>")
    with zipfile.ZipFile(FIXTURES / "12-foreign.pptx", "w", zipfile.ZIP_DEFLATED) as out:
        for name, data in parts.items():
            out.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


if __name__ == "__main__":
    main()
