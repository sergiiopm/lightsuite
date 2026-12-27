"""The order of the elements of a .docx against the standard (ECMA-376, wml.xsd), and what `word-qa` looks at in any file.

Word opens some files whose elements are out of order and refuses others, or drops in silence what comes late. A file that is right does
not depend on that.
"""
import re
import sys
import zipfile

from lxml import etree

from .paths import REPO

sys.path.insert(0, str(REPO / "tools" / "word-qa"))
from wordqa.structure import lint  # noqa: E402

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
EDGES = "top left start bottom right end insideH insideV tl2br tr2bl"
ORDER = {
    "pPr": "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct "
        "topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment "
        "textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange",
    "rPr": "ins del moveFrom moveTo rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern "
        "position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange",
    "tblPr": "tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd tblBorders shd tblLayout tblCellMar tblLook tblCaption "
        "tblDescription tblPrChange",
    "tcPr": "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark headers cellIns cellDel cellMerge tcPrChange",
    "sectPr": "headerReference|footerReference footnotePr endnotePr type pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign noEndnote titlePg textDirection bidi "
        "rtlGutter docGrid printerSettings sectPrChange",
    "tblBorders": EDGES, "tcBorders": EDGES, "tcMar": EDGES, "tblCellMar": EDGES, "pBdr": "top left bottom right between bar",
    "numPr": "ilvl numId ins", "tbl": "bookmarkStart|bookmarkEnd tblPr tblGrid tr|sdt|customXml|bookmarkStart|bookmarkEnd",
    "lvl": "start numFmt lvlRestart pStyle isLgl suff lvlText lvlPicBulletId legacy lvlJc pPr rPr", "abstractNum": "nsid multiLevelType tmpl name styleLink numStyleLink lvl",
    "num": "abstractNumId lvlOverride", "numbering": "numPicBullet abstractNum num numIdMacAtCleanup",
    "style": "name aliases basedOn next link autoRedefine hidden uiPriority semiHidden unhideWhenUsed qFormat locked personal personalCompose personalReply rsid pPr rPr tblPr trPr "
        "tcPr tblStylePr", "docDefaults": "rPrDefault pPrDefault", "styles": "docDefaults latentStyles style",
}
RANK = {W + parent: {W + name: n for n, group in enumerate(line.split()) for name in group.split("|")} for parent, line in ORDER.items()}
MANY = {W + n for n in "headerReference footerReference lvl lvlOverride abstractNum num style tblStylePr tr sdt customXml bookmarkStart bookmarkEnd numPicBullet".split()}
FIRST = {W + "p": W + "pPr", W + "r": W + "rPr", W + "tc": W + "tcPr", W + "tr": W + "trPr"}


def disorder(path):
    found = {}
    with zipfile.ZipFile(path) as package:
        for name in package.namelist():
            if not re.fullmatch(r"word/[^/]+\.xml", name):
                continue
            try:
                root = etree.fromstring(package.read(name), etree.XMLParser(resolve_entities=False, huge_tree=True))
            except etree.XMLSyntaxError:
                continue  # lint says it
            for node in root.iter():
                rank, tag = RANK.get(node.tag), node.tag
                if rank:
                    at, seen = -1, set()
                    for child in node:
                        if not isinstance(child.tag, str) or not child.tag.startswith(W):
                            continue
                        own = child.tag[len(W):]
                        if child.tag not in rank:
                            found.setdefault(f"{name}: {own} cannot be in {tag[len(W):]}", 0)
                            found[f"{name}: {own} cannot be in {tag[len(W):]}"] += 1
                            continue
                        if rank[child.tag] < at and tag != W + "tbl":
                            found[f"{name}: {own} comes late in {tag[len(W):]}"] = found.get(f"{name}: {own} comes late in {tag[len(W):]}", 0) + 1
                        if child.tag in seen and child.tag not in MANY:
                            found[f"{name}: {own} twice in {tag[len(W):]}"] = found.get(f"{name}: {own} twice in {tag[len(W):]}", 0) + 1
                        seen.add(child.tag)
                        at = max(at, rank[child.tag])
                lead = FIRST.get(tag)
                if lead and any(c.tag == lead for c in node[1:]) and (tag != W + "tr" or node[0].tag != W + "tblPrEx"):
                    found[f"{name}: {lead[len(W):]} is not the first of {tag[len(W):]}"] = found.get(f"{name}: {lead[len(W):]} is not the first of {tag[len(W):]}", 0) + 1
                if tag == W + "tbl" and node.find(W + "tblGrid") is None:
                    found[f"{name}: a table without tblGrid"] = 1
    return [f"{what} x{times}" for what, times in found.items()]


def faults(path):
    """Everything that is wrong in the file as a file, without Word."""
    try:
        return lint(path) + disorder(path)
    except (zipfile.BadZipFile, KeyError, ValueError, etree.Error) as error:
        return [f"it cannot be read: {type(error).__name__} {error}"]
