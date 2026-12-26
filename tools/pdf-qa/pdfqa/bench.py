"""How fast PDFium, pdf.js and hayro are on the same files and pages, on this PC and this moment.

    python -m pdfqa.bench [runs] [beginnings of file names]

Medians. PDFium runs in the spike, alone and through its separate process. pdf.js runs in headless
Chromium with its worker, as it would in WebView2. The memory of pdf.js is the one of its page only.
"""
import json
import subprocess
import sys

from .fidelity import HAYRO
from .judge import spike
from .paths import NODE, OUT, TOOL, corpus, headless

FILES = [("made-alpha.pdf", "alpha"), ("boe-sumario.pdf", "ministerio"), ("irs-w9.pdf", "taxpayer"), ("22060_A1_01_Plans.pdf", "scale"),
         ("irs-p596-zh.pdf", "eic"), ("govinfo-bill.pdf", "secretary"), ("pdf32000.pdf", "dictionary"), ("intel-sdm.pdf", "register"),
         ("nasa-scan.pdf", "apollo")]


def main():
    runs = sys.argv[1] if len(sys.argv) > 1 else "5"
    known = {e["name"]: e for e in corpus()}
    chosen = [(known[n], w) for n, w in FILES if n in known and (not sys.argv[2:] or n.startswith(tuple(sys.argv[2:])))]
    rows = {}
    for e, words in chosen:
        said = dict(l.split("\t") for l in spike("bench", e["path"], words, runs)[3].splitlines() if l.count("\t") == 1)
        apart = dict(l.split("\t") for l in spike("bench-child", e["path"], runs)[3].splitlines() if l.count("\t") == 1)
        search = next(k for k in said if k.startswith("search"))
        rows[e["name"], "PDFium"] = [said["open"], said["open and first page"], said["page at 1x"], said["page at 2x"], said[search], said["hits"], said["peak MB"]]
        rows[e["name"], "PDFium apart"] = [apart["start, open"], apart["start, open and first page"], "", "", "", "", ""]
        n = int(search.split()[1])
        pages = [p for p in range(0, n, max(1, n // 10))][:10]
        times = {}
        for scale in ("1", "2"):
            done = subprocess.run([str(HAYRO), str(e["path"]), str(OUT / "bench"), scale, ",".join(map(str, pages))], capture_output=True, text=True)
            lines = [l.split("\t") for l in done.stdout.splitlines()]
            times[scale] = sorted(float(t) for k, t in lines[1:])
            times["open"] = lines[0][1] if lines else ""
        mid = lambda t: f"{t[len(t) // 2]:.1f}" if t else ""  # noqa: E731
        rows[e["name"], "hayro"] = [times["open"], "", mid(times["1"]), mid(times["2"]), "", "", ""]
    (OUT / "bench").mkdir(exist_ok=True)
    jobs = OUT / "bench" / "jobs.json"
    jobs.write_text(json.dumps([dict(name=e["name"], path=str(e["path"]), words=w) for e, w in chosen]), encoding="utf-8")
    done = subprocess.run(["node", str(TOOL / "js" / "browser.mjs"), str(NODE), headless(), "bench", runs, str(jobs)], capture_output=True, text=True, encoding="utf-8")
    for line in done.stdout.splitlines():
        r = json.loads(line)
        rows[r["name"], "pdf.js"] = [r["error"]] if "error" in r else [f"{r[k]:.1f}" for k in ("open", "first", "page1", "page2", "search")] + [str(r["hits"]), f"{r['peak']:.0f}"]
    print("| File | Engine | Open ms | Open and first page | Page 1x | Page 2x | Search all | Hits | Peak MB |\n|---|---|---|---|---|---|---|---|---|")
    for e, _ in chosen:
        for engine in ("PDFium", "PDFium apart", "pdf.js", "hayro"):
            print(f"| {e['name']} | {engine} | " + " | ".join(rows.get((e["name"], engine), ["no result"])) + " |")
    print(done.stderr[-500:])


if __name__ == "__main__":
    main()
