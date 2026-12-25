"""`qa selftest`: prove that the checks catch what they should."""

from __future__ import annotations

import copy
import json
import os
import re
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from . import editor, equations, layout, paste, reference, roundtrip, structure
from .corpus import corpus_files, sha256
from .paths import MANIFEST, TOOL_DIR

WITH_WORD = False


def corpus(prefix: str) -> Path:
    return corpus_files([prefix])[0]


class Scratch(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="wordqa-"))
        self.addCleanup(shutil.rmtree, self.folder, True)

    def variant(self, prefix: str, edits: dict) -> tuple[Path, Path]:
        """Copy of a corpus file with bytes replaced: {part: (old, new)}; None drops the part."""
        original, saved = corpus(prefix), self.folder / "saved.docx"
        with zipfile.ZipFile(original) as source, zipfile.ZipFile(saved, "w") as target:
            for name in source.namelist():
                data, edit = source.read(name), edits.get(name, ())
                if edit is None:
                    continue
                if edit:
                    self.assertIn(edit[0], data)
                    data = data.replace(*edit)
                target.writestr(name, data)
        return original, saved

    def kinds(self, prefix: str, edits: dict) -> set:
        return {(c.kind, c.what) for c in structure.diff(*self.variant(prefix, edits))}


class Corpus(unittest.TestCase):
    def test_manifest_matches_files(self):
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))["files"]
        for entry in manifest:
            path = MANIFEST.parent / entry["file"]
            if entry["committed"]:
                self.assertEqual(sha256(path), entry["sha256"], entry["name"])
        self.assertEqual({p.stem for p in corpus_files()}, {e["name"] for e in manifest if e["committed"]} | {p.stem for p in corpus_files() if p.parent.name == "large"})

    def test_references_are_current(self):
        for path in corpus_files():
            known = reference.load(path.stem)
            self.assertIsNotNone(known, path.stem)
            self.assertEqual(known["sha256"], sha256(path), path.stem)
            self.assertEqual(len(known["paragraphs"]), structure.body_paragraph_count(path), path.stem)

    def test_word_files_pass_lint(self):
        for path in corpus_files():
            self.assertEqual(structure.lint(path), [], path.stem)


class Structure(Scratch):
    def test_same_file(self):
        for prefix in ("01", "37", "50"):
            self.assertEqual(structure.diff(corpus(prefix), corpus(prefix)), [])

    def test_equivalent_spellings(self):
        doc = "word/document.xml"
        self.assertEqual(self.kinds("01", {doc: (b"<w:b/>", b'<w:b w:val="true"/>')}), set())
        self.assertEqual(self.kinds("01", {doc: (b"Texto normal", b'Texto </w:t></w:r><w:r><w:t xml:space="preserve">normal')}), set())

    def test_lost_xml_space(self):
        lost = {"word/document.xml": (b'<w:t xml:space="preserve">Texto normal, </w:t>', b"<w:t>Texto normal, </w:t>")}
        self.assertEqual(self.kinds("01", lost), {("text", "w:t")})
        # Nothing to protect, nothing lost.
        same = {"word/document.xml": (b"<w:t>negrita</w:t>", b'<w:t xml:space="preserve">negrita</w:t>')}
        self.assertEqual(self.kinds("01", same), set())

    def test_lost_ids_do_not_shift_the_pairing(self):
        original = corpus("52")
        saved = self.folder / "saved.docx"

        def edit(parts):
            name = "word/document.xml"
            data = re.sub(rb' w14:(?:paraId|textId)="[^"]*"', b"", parts[name])
            first = data.index(b"<w:bookmarkStart")  # an extra sibling early on
            at = data.index(b"<w:p>") if b"<w:p>" in data[:first] else data.index(b"<w:p ")
            parts[name] = data[:at] + b'<w:p><w:r><w:t>extra</w:t></w:r></w:p>' + data[at:]

        shutil.copyfile(original, saved)
        parts = structure.read(saved)
        edit(parts)
        with zipfile.ZipFile(saved, "w") as target:
            for name, data in parts.items():
                target.writestr(name, data)
        changes = structure.diff(original, saved, structure.PARAGRAPH_IDS)
        self.assertEqual([(c.kind, c.what) for c in changes], [("added", "w:p")])

    def test_losses(self):
        doc = "word/document.xml"
        # The bare run then joins its neighbours, so the loss shows as a lost run.
        self.assertIn(("missing", "w:r"), self.kinds("01", {doc: (b"<w:dstrike/>", b"")}))
        self.assertIn(("missing", "part"), self.kinds("29", {"word/comments.xml": None}))
        self.assertIn(("text", "w:t"), self.kinds("01", {doc: (b"Rojo", b"Roja")}))
        self.assertIn(("attribute", "w:gridSpan@w:val"), self.kinds("13", {doc: (b'<w:gridSpan w:val="6"/>', b'<w:gridSpan w:val="5"/>')}))

    def test_lint(self):
        cases = {
            "relationship": ("28", {"word/_rels/document.xml.rels": (b'Id="rId4"', b'Id="rId400"')}, True),
            "no footnote": ("23", {"word/footnotes.xml": (b'<w:footnote w:id="1"', b'<w:footnote w:id="99"')}, True),
            "content type": ("17", {"[Content_Types].xml": (b'Extension="gif"', b'Extension="tif"')}, True),
            "malformed": ("01", {"word/styles.xml": (b"</w:styles>", b"")}, True),
            "deleted field": ("25", {"word/document.xml": (b'<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText', b'<w:del w:id="9"><w:r><w:instrText xml:space="preserve"> X </w:instrText></w:r></w:del><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText')}, True),
            "missing": ("17", {"word/media/image1.png": None}, True),
        }
        for label, (prefix, edits, broken) in cases.items():
            with self.subTest(label):
                self.assertEqual(bool(structure.lint(self.variant(prefix, edits)[1])), broken)


class Layout(unittest.TestCase):
    def setUp(self):
        self.reference = reference.load("08-breaks-en")

    def test_agreement(self):
        result = layout.compare(self.reference, self.reference)
        self.assertTrue(result["agrees"])
        self.assertEqual((result["same_page"], result["same_lines"], result["worst_shift"]), (1, 1, 0))

    def test_break_one_line_late(self):
        wrong = copy.deepcopy(self.reference)
        first = wrong["breaks"][0]
        lines = self.reference["paragraphs"][first["paragraph"]]["lines"]
        first["offset"] = lines[lines.index(first["offset"]) + 1]
        result = layout.compare(self.reference, wrong)
        self.assertFalse(result["agrees"])
        self.assertEqual((result["worst_lines"], result["first_wrong_page"], result["exact"]), (1, 2, 2))

    def test_missing_page(self):
        short = copy.deepcopy(self.reference)
        short["pages"] -= 1
        short["breaks"].pop()
        self.assertFalse(layout.compare(self.reference, short)["agrees"])


class Snapshots(unittest.TestCase):
    def test_compare(self):
        a = {"pages": 2, "paragraphs": [{"text": "x", "format": [1.0]}]}
        self.assertEqual(roundtrip.compare_snapshots(a, copy.deepcopy(a)), [])
        self.assertEqual(len(roundtrip.compare_snapshots(a, {"pages": 3, "paragraphs": [{"text": "x", "format": [2.0]}]})), 2)


class Editor(Scratch):
    def blocks(self, edits: dict) -> tuple[int, int]:
        trees = [structure.normalise(structure.parse(structure.read(p)["word/document.xml"])) for p in self.variant("01", edits)]
        return editor.changed_blocks(*trees)

    def test_edit_stays_in_its_block(self):
        doc = "word/document.xml"
        self.assertEqual(self.blocks({}), (0, 0))
        one = self.blocks({doc: (b"Rojo", b"Roja")})
        self.assertEqual(one, (1, 1))
        self.assertEqual(editor.spread(editor.EDITS["type"], one), [])
        many = self.blocks({doc: (b"</w:p>", b"<w:r><w:t>x</w:t></w:r></w:p>")})
        self.assertGreater(many[0], 1)
        self.assertIn("OUTSIDE", editor.spread(editor.EDITS["type"], many)[0])
        self.assertIn("OUTSIDE", editor.spread(editor.EDITS["bold"], (1, 2))[0])
        self.assertEqual(editor.spread(editor.EDITS["enter"], (1, 2)), [])

    def test_text_is_judged_with_its_formatting(self):
        doc, report = "word/document.xml", {"target": {"text": "abc"}}

        def judge(name: str, edits: dict, prefix: str = "01") -> list[str]:
            trees = [structure.normalise(structure.parse(structure.read(p)[doc])) for p in self.variant(prefix, edits)]
            return editor.text_lost(name, *trees, report) + editor.markers_lost(name, *trees)
        cut = {doc: (b"Rojo", b'Ro</w:t></w:r><w:r><w:t>jo')}
        self.assertEqual(judge("enter", {}), [])
        self.assertTrue(judge("enter", cut))  # the second half lost its color
        self.assertTrue(judge("enter", {doc: (b"Rojo", b"Rjo")}))
        self.assertTrue(judge("row-insert", {doc: (b"Rojo", b"Rjo")}))
        self.assertTrue(judge("bold", {}))  # three letters should have changed
        self.assertIn("LOST w:commentRangeEnd: 5 became 4", judge("enter", {doc: (b'<w:commentRangeEnd w:id="0"/>', b"")}, "29"))

    def test_local_edits_allow_only_what_they_say(self):
        change = lambda part, kind, what: structure.Change(part, kind, "", what)
        expected = change(editor.DOCUMENT, "added", "w:tr")
        lost = [change(editor.DOCUMENT, "missing", "w:tr"), change("word/styles.xml", "missing", "w:style")]
        self.assertEqual(editor.unexpected(editor.EDITS["row-insert"], [expected, *lost]), lost)

    def test_paste_losses(self):
        self.assertEqual(paste.losses(["a", "b c"], ["a", "b c"]), [])
        self.assertEqual(paste.losses(["one <bold>two</> three"], ["one two three"])[0], "'<bold>' -> '' in 'one <bold>two</> three'")
        self.assertEqual(paste.losses(["a", "b"], ["a"]), ["- b"])

    def test_fixtures_name_nobody(self):
        fixtures = list(paste.FIXTURES.glob("*.html"))
        self.assertTrue(fixtures)
        for path in fixtures:
            self.assertNotRegex(path.read_text(encoding="utf-8"), r"[A-Za-z]:[\\/]+Users|AppData", path.stem)

    def test_equations(self):
        def math(inside: str):
            return [structure.parse(f'<m:oMath xmlns:m="{equations.M[1:-1]}">{inside}</m:oMath>'.encode())]
        run = "<m:r>{}<m:t>{}</m:t></m:r>".format
        same = equations.compare(math(run("", "a\u2212b")), math(run("", "a") + run("", "-b")))
        self.assertEqual(same, [])
        bold = '<m:rPr><m:sty m:val="b"/></m:rPr>'
        self.assertTrue(equations.compare(math(run(bold, "ab")), math(run("", "ab"))))
        self.assertTrue(equations.compare(math(run("", "ab")), math(run("", "a"))))
        self.assertTrue(equations.compare(math(run("", "ab")), []))


class WithWord(unittest.TestCase):
    """The whole round trip with a stand-in engine that copies or damages files."""

    def setUp(self):
        if not WITH_WORD:
            self.skipTest("needs Word, run with --word")

    def trip(self, prefix: str, damage: str = "") -> dict:
        with mock.patch.dict(os.environ, {"DOCX_CLI_DIR": str(TOOL_DIR / "tests" / "stub"), "STUB_DAMAGE": damage}):
            roundtrip.run([prefix])
        report = json.loads((roundtrip.output(False) / "report.json").read_text(encoding="utf-8"))
        return report[corpus(prefix).stem]

    def test_copy_is_clean(self):
        r = self.trip("50")
        self.assertEqual((r["error"], r["changes"], r["lint"], r["word"], r["image"]), (None, 0, [], [], []))

    def test_damage_is_refused(self):
        r = self.trip("01", "refuse")
        self.assertTrue(r["lint"])
        self.assertTrue(r["word"][0].startswith("WORD CANNOT OPEN IT"), r["word"])

    def test_lost_bold_is_seen_everywhere(self):
        r = self.trip("01", "bold")
        self.assertTrue(r["changes"] and r["word"] and r["image"], r)


def run(with_word: bool = False) -> int:
    global WITH_WORD
    WITH_WORD = with_word
    suite = unittest.defaultTestLoader.loadTestsFromName("wordqa.selftest")
    return 0 if unittest.TextTestRunner(verbosity=1).run(suite).wasSuccessful() else 1
