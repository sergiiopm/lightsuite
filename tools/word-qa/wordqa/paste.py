"""`qa fixtures`: what Word puts on the clipboard for some corpus files, kept as HTML."""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from pathlib import Path

from .corpus import corpus_files
from .paths import TOOL_DIR
from .worker import WordWorker

FIXTURES = TOOL_DIR / "fixtures" / "paste"
SOURCES = ["01", "03", "09", "10", "11", "12", "13", "14", "17", "23", "24", "28", "31", "34", "40", "51"]


def clean(html: str) -> str:
    """Word names its temporary folder, inside the user's profile, and signs changes."""
    html = re.sub(r'(mso-(?:prop|ins|del)-change:)"?[^";>]*"?(?=[ \n])', r'\1"QA"', html)
    html = re.sub(r"file:///[^\"'>\s]*?/msohtmlclip\d*/\d+/", "file:///C:/clip/", html)
    return html.replace("\r\n", "\n")


def run() -> int:
    FIXTURES.mkdir(parents=True, exist_ok=True)
    with WordWorker() as word:
        names = [n for n in word.call("whoami") if len(n) > 2]
        for path in corpus_files(SOURCES):
            html = clean(word.call("clipboard_html", path=str(path)))
            if re.search(r"[A-Za-z]:[\\/]+Users|AppData", html) or any(n.lower() in html.lower() for n in names):
                raise SystemExit(f"{path.stem}: a personal name or path is still inside")
            (FIXTURES / f"{path.stem}.html").write_text(html, encoding="utf-8", newline="\n")
            print(f"{path.stem}: {len(html) // 1024} KB")
    return 0


def losses(source: list[str], pasted: list[str]) -> list[str]:
    """What did not arrive as it was: whole lines, or the words that changed in one."""
    found = []
    for op, i1, i2, j1, j2 in SequenceMatcher(None, source, pasted, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        left, right = source[i1:i2], pasted[j1:j2]
        for a, b in zip(left, right):
            x, y = (re.findall(r"\s+|<[^>]*>|[^\s<]+", line) for line in (a, b))
            pieces = SequenceMatcher(None, x, y, autojunk=False)
            if pieces.ratio() < 0.4:
                found += [f"- {a}", f"+ {b}"]
                continue
            found += [f"{''.join(x[k1:k2])!r} -> {''.join(y[l1:l2])!r} in {a[:30]!r}"
                      for kind, k1, k2, l1, l2 in pieces.get_opcodes() if kind != "equal"]
        found += [f"- {line}" for line in left[len(right):]] + [f"+ {line}" for line in right[len(left):]]
    return found
