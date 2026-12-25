"""Command line of the QA tools. See README.md."""

import argparse
import sys


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="qa", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    corpus = commands.add_parser("corpus", help="build the .docx corpus with Word")
    corpus.add_argument("names", nargs="*", help="name prefixes, e.g. 01 50 (default: all)")
    corpus.add_argument("--rebuild-base", action="store_true")
    reference = commands.add_parser("reference", help="measure the corpus with Word")
    reference.add_argument("names", nargs="*")
    reference.add_argument("--force", action="store_true", help="measure again even when up to date")
    roundtrip = commands.add_parser("roundtrip", help="docx -> json -> docx, compared by Word and by XML")
    roundtrip.add_argument("names", nargs="*")
    roundtrip.add_argument("--no-word", action="store_true", help="only the checks that need no Word")
    roundtrip.add_argument("--edited", action="store_true", help="type a character in every paragraph first, so nothing is copied")
    roundtrip.add_argument("-v", "--verbose", action="store_true")
    editor = commands.add_parser("editor", help="edit the corpus in the real editor, save, and see that nothing else changed")
    editor.add_argument("names", nargs="*")
    editor.add_argument("--no-word", action="store_true")
    editor.add_argument("--edits", nargs="+", metavar="EDIT", help="edits or groups: basics stories tables objects comments tracking paste (default: basics)")
    editor.add_argument("-v", "--verbose", action="store_true")
    commands.add_parser("fixtures", help="write again the HTML that Word gives when copying")
    equations = commands.add_parser("equations", help="open every kind of equation the editor writes in Word")
    equations.add_argument("-v", "--verbose", action="store_true")
    xml = commands.add_parser("xmldiff", help="structural diff and lint of two .docx files, no Word")
    xml.add_argument("original")
    xml.add_argument("saved")
    layout = commands.add_parser("layout", help="Doclight's page breaks against Word's")
    layout.add_argument("folder", help="folder (or file) with Doclight's layout JSON")
    layout.add_argument("names", nargs="*")
    selftest = commands.add_parser("selftest", help="check the tools themselves")
    selftest.add_argument("--word", action="store_true", help="also the full round trip with a stand-in engine")
    commands.add_parser("cleanup", help="kill Word processes a crashed run left behind")

    args = parser.parse_args()
    if args.command == "corpus":
        from .corpus import run
        return run(args.names, args.rebuild_base)
    if args.command == "reference":
        from .reference import run
        return run(args.names, args.force)
    if args.command == "roundtrip":
        from .roundtrip import run
        return run(args.names, not args.no_word, args.verbose, args.edited)
    if args.command == "editor":
        from .editor import run
        return run(args.names, not args.no_word, args.edits, args.verbose)
    if args.command == "fixtures":
        from .paste import run
        return run()
    if args.command == "equations":
        from .equations import run
        return run(args.verbose)
    if args.command == "xmldiff":
        from pathlib import Path
        from . import structure
        changes = structure.diff(Path(args.original), Path(args.saved))
        lines = structure.summarise(changes, 60) + [f"lint: {x}" for x in structure.lint(Path(args.saved))]
        print("\n".join(lines) or "structurally identical")
        return 1 if lines else 0
    if args.command == "layout":
        from .layout import run
        return run(args.folder, args.names)
    if args.command == "selftest":
        from .selftest import run
        return run(args.word)
    if args.command == "cleanup":
        from .wordapp import sweep
        print("\n".join(sweep(everything=True)) or "nothing to clean")
    return 0
