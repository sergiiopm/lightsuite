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
    commands.add_parser("cleanup", help="kill Word processes a crashed run left behind")

    args = parser.parse_args()
    if args.command == "corpus":
        from .corpus import run
        return run(args.names, args.rebuild_base)
    if args.command == "cleanup":
        from .wordapp import sweep
        print("\n".join(sweep(everything=True)) or "nothing to clean")
    return 0
