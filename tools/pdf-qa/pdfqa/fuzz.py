"""Damages small files of the corpus at random and runs the spike on them. It may refuse; it may not fall.

    python -m pdfqa.fuzz [how many] [seed]

An exit code that is not 0, 1, 3 or 4 is a fall: 101 is a panic of Rust, the rest are from Windows.
"""
import collections
import random
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from .paths import ENGINES, OUT, SPIKE, WORK, corpus

OPS = {
    "text": lambda a, b: ("text", a, "1"), "draw": lambda a, b: ("draw", a, "1", "0.5", b), "join": lambda a, b: ("join", b, a, a),
    "split": lambda a, b: ("split", a, b.with_suffix(""), "1"), "turn": lambda a, b: ("turn", a, b, "1", "90"), "reduce": lambda a, b: ("reduce", a, b, "medium"),
    "protect": lambda a, b: ("protect", a, b, "x"), "info": lambda a, b: ("info", a),
}
NASTY = [b"0", b"-1", b"99999999999", b"4294967295", b"/Kids", b"/Parent", b"1 0 R", b"<<", b">>", b"[", b"(", b"null", b"stream", b"endobj"]


def spoil(data, rng):
    data = bytearray(data)
    for _ in range(rng.randint(1, 12)):
        at = rng.randrange(len(data))
        kind = rng.random()
        if kind < 0.35:
            data[at] = rng.randrange(256)
        elif kind < 0.55:
            data[at:at + rng.randint(1, 40)] = b""
        elif kind < 0.7:
            data[at:at] = data[at:at + rng.randint(1, 200)]
        else:
            # A number or a reference changes for something nasty: this reaches further than a loose byte.
            found = [m for m in re.finditer(rb"\d+ 0 R|\b\d+\b|/[A-Z][a-z]+", bytes(data[at:at + 400]))]
            if found:
                m = rng.choice(found)
                data[at + m.start():at + m.end()] = rng.choice(NASTY)
        if len(data) < 50:
            break
    return bytes(data)


def main():
    count, seed = (int(v) for v in (sys.argv[1:] + ["500", "1"][len(sys.argv) - 1:])[:2])
    small = [e["path"] for e in corpus() if e["path"].stat().st_size < 150_000 and e["category"] != "bomb"]
    folder = OUT / "fuzz"
    folder.mkdir(parents=True, exist_ok=True)
    env = {"PDFIUM_DLL": str(ENGINES / "pdfium" / "bin" / "pdfium.dll"), "SystemRoot": "C:\\Windows", "TEMP": str(WORK), "TMP": str(WORK)}

    def one(n):
        rng = random.Random(seed * 1_000_003 + n)
        source, op = rng.choice(small), rng.choice(list(OPS))
        a, b = folder / f"{seed}-{n}.pdf", folder / f"{seed}-{n}-out.pdf"
        a.write_bytes(spoil(source.read_bytes(), rng))
        try:
            done = subprocess.run([str(SPIKE), *map(str, OPS[op](a, b))], capture_output=True, timeout=20, env=env)
            code, said = done.returncode, done.stderr.decode("utf-8", "replace").strip()
        except subprocess.TimeoutExpired:
            code, said = "TOO SLOW", ""
        b.unlink(missing_ok=True)
        fell = code not in (0, 1, 3, 4)
        if not fell:
            a.unlink()
        return op, code, f"{a.name} from {source.name}: {said[:200]}" if fell else ""

    table, falls = collections.Counter(), []
    with ThreadPoolExecutor(6) as pool:
        for op, code, detail in pool.map(one, range(count)):
            table[op, "done" if code == 0 else "refused" if code in (1, 3, 4) else "FELL"] += 1
            if detail:
                falls.append(f"{op}\t{code if isinstance(code, str) else hex(code & 0xFFFFFFFF)}\t{detail}")
    for op in OPS:
        print(f"{op:8} done {table[op, 'done']:5}  refused {table[op, 'refused']:5}  fell {table[op, 'FELL']:3}")
    print("\n".join(falls[:30]) or "Nothing fell.")
    return bool(falls)


if __name__ == "__main__":
    sys.exit(main())
