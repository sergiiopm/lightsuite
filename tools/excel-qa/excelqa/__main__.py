"""`qa.ps1 <command>`: see README.md."""

from __future__ import annotations

import argparse
import sys

from . import corpus, counts, display, edits, highlights, keys, lists, made, marks, names as spanish, refused, roundtrip, selftest, values
from .excelapp import sweep
from .recipes import RECIPES


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="qa.ps1", description="Compares Sheetlight with Excel.")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, text in {
        "corpus": "make the test files again with Excel",
        "roundtrip": "open and save must change nothing",
        "values": "the results of the formulas, worked out by Sheetlight and by Excel",
        "edit": "the same edits in Sheetlight and in Excel",
    }.items():
        command = commands.add_parser(name, help=text)
        command.add_argument("files", nargs="*", help="names, or their start (default: all)")
        command.add_argument("-v", "--verbose", action="store_true")
        if name == "edit":
            command.add_argument("--only", action="append", choices=list(edits.EDITS), help="one kind of edit")
            command.add_argument("--fresh", action="store_true", help="forget what Excel did last time")
            command.add_argument("--shard", default="1/1", help="1/2 and 2/2 share the work between two runs")
    commands.add_parser("display", help="write down what Excel shows with each number format, for the Rust tests")
    commands.add_parser("marks", help="write down where Excel draws data bars and icons, for the Rust tests")
    commands.add_parser("rules", help="write down what Excel does with each kind of conditional format, for the Rust tests")
    command = commands.add_parser("refused", help="write down what Excel does not open in a conditional format, for the Rust tests")
    command.add_argument("--shard", default="1/1", help="1/2 and 2/2 share the work, and the last one to end writes it")
    command = commands.add_parser("made", help="the conditional formats that Sheetlight makes, read by Excel")
    command.add_argument("--shard", default="1/1", help="1/2 and 2/2 share the work between two runs")
    command = commands.add_parser("lists", help="write down what Excel sorts and filters from a cell, for the Rust tests")
    command.add_argument("cases", nargs="*", help="`around`, or names of cases to print without writing")
    commands.add_parser("keys", help="write down what Ctrl+D, Ctrl+R and Alt+= leave in Excel, for the Rust tests")
    commands.add_parser("names", help="ask Excel in Spanish for its names of functions and errors, for the app")
    commands.add_parser("counts", help="ask Excel how many arguments each function takes, for the app")
    commands.add_parser("selftest", help="damaged files must be noticed")
    commands.add_parser("cleanup", help="close the Excel processes that a broken run left")
    options = parser.parse_args()

    if options.command == "cleanup":
        print("\n".join(sweep()) or "nothing to close")
        return 0
    if options.command == "selftest":
        return selftest.run()
    if options.command == "names":
        return spanish.run()
    if options.command == "counts":
        return counts.main()
    if options.command == "display":
        return display.run()
    if options.command == "lists":
        return lists.main(options.cases)
    if options.command == "keys":
        return keys.main()
    if options.command == "rules":
        return highlights.run()
    if options.command == "refused":
        return refused.run(*map(int, options.shard.split("/")))
    if options.command == "made":
        return made.run(*map(int, options.shard.split("/")))
    if options.command == "marks":
        return marks.run()
    everything = sorted(n for n, info in RECIPES.items() if options.command in ("corpus", "values") or not info["generated"])
    names = [n for n in everything if not options.files or any(n.startswith(f) for f in options.files)]
    if options.command == "corpus":
        return corpus.build(names)
    if options.command == "roundtrip":
        return roundtrip.run(names, options.verbose)
    if options.command == "values":
        return values.run([n for n in names if n != "29-many-rows"], options.verbose)
    if options.fresh:
        edits.clear_cache()
    part, parts = map(int, options.shard.split("/"))
    return edits.run(names[part - 1 :: parts], options.only or list(edits.EDITS), options.verbose)


if __name__ == "__main__":
    sys.exit(1 if main() else 0)
