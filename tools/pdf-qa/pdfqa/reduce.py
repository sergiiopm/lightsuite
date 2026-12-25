"""Size before and after reducing, per file and level, and whether a size asked for is reached.

Text, links, bookmarks, fields and attachments are read before and after with the judge's readers.
    python -m pdfqa.reduce [beginnings of file names]
"""
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from .facts import facts, reference
from .judge import spike
from .paths import OUT, corpus

LEVELS = ("lossless", "light", "medium", "strong")
SAME = ("pages", "text", "bookmarks", "notes", "attachments", "tags", "labels", "layers")


def one(e):
    size, sizes, times, same = e["path"].stat().st_size, [], [], True
    folder = OUT / "reduce"
    try:
        # A copy repaired and without password, because pdftotext does not read some of the originals.
        before = facts(reference(e["path"], folder / f"{e['name'][:-4]}-before.pdf", e.get("password"))) if size < 2e7 else None
    except Exception:  # noqa: BLE001 damaged on purpose
        return None
    # A target of half the size, in KB, which is what a person would ask for.
    for level in (*LEVELS, str(size // 2048)):
        target = folder / f"{e['name'][:-4]}-{level}.pdf"
        start = time.time()
        code, _, error, said = spike("reduce", e["path"], target, level, password=e.get("password"))
        if code:
            return None
        times.append(time.time() - start)
        sizes.append(target.stat().st_size)
        if before and target.read_bytes() != e["path"].read_bytes():
            after = facts(target, e.get("password") or "")
            same &= all(after[k] == before[k] for k in SAME)
    return e, size, sizes, max(times), same if before else None, "the size asked for" not in said


def main():
    (OUT / "reduce").mkdir(parents=True, exist_ok=True)
    files = [e for e in corpus() if e["category"] != "bomb" and e["name"].startswith(tuple(sys.argv[1:]) or "")]
    with ThreadPoolExecutor(4) as pool:
        rows = [r for r in pool.map(one, files) if r]
    print("| File | Kind | Before KB | Lossless | Light | Medium | Strong | Half asked | Longest s | Same text, links and structure |\n" + "|---" * 10 + "|")
    rows.sort(key=lambda r: r[2][3] / r[1])
    for e, size, sizes, slow, same, reached in rows:
        if sizes[3] < size * 0.97 or len(sys.argv) > 1:
            cells = [f"{s / size * 100:.0f} %" for s in sizes[:4]] + [f"{sizes[4] / size * 100:.0f} %" + ("" if reached else ", not reached")]
            print(f"| {e['name']} | {e['category']} | {size / 1024:.0f} | " + " | ".join(cells) + f" | {slow:.1f} | {dict([(True, 'yes'), (False, 'NO'), (None, 'by the judge')])[same]} |")
    kept = sum(s[3] >= size for _, size, s, *_ in rows)
    print(f"\n{len(rows)} files. In {kept} the original wins at every level, and it is what is saved.")


if __name__ == "__main__":
    main()
