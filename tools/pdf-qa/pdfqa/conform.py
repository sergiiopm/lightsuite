"""PDF/A and PDF/UA before and after each operation, according to veraPDF. Run the judge first: it leaves the files."""
import subprocess
import sys
import xml.etree.ElementTree as xml
from concurrent.futures import ThreadPoolExecutor

from .paths import OUT, VERAPDF, corpus

OPS = ("save", "turn", "highlight", "sign", "fill", "split", "delete", "reduce-light", "reduce-medium", "reduce-strong", "join")


def ask(files, flavour):
    """{path: broken rules, or None when veraPDF could not say}"""
    done = subprocess.run(["java", "-Xmx1g", "-jar", str(VERAPDF), "--format", "mrr", "--flavour", flavour, *map(str, files)], capture_output=True, timeout=280)
    out = {}
    for job in xml.fromstring(done.stdout).iter("job"):
        report = job.find("validationReport")
        details = report.find("details") if report is not None else None
        out[job.find("item/name").text] = None if details is None else sorted(
            (r.get("clause"), int(r.get("testNumber"))) for r in details.iter("rule") if r.get("status") == "failed")
    return out


def claimed(path, password=""):
    """The flavours that a file claims in its metadata."""
    import pikepdf
    try:
        with pikepdf.open(path, password=password) as pdf, pdf.open_metadata() as meta:
            a = (meta.get("pdfaid:part") or "") + (meta.get("pdfaid:conformance") or "").lower()
            return ([a] if a else []) + ([f"ua{meta['pdfuaid:part']}"] if "pdfuaid:part" in meta else [])
    except (pikepdf.PdfError, pikepdf.PasswordError, ValueError):
        return []


def main():
    groups, wanted = {}, tuple(sys.argv[1:])
    for e in corpus():
        if wanted and not e["name"].startswith(wanted) or e["path"].stat().st_size > 20_000_000:
            continue
        for flavour in claimed(e["path"]):
            folder = OUT / "judge" / e["name"][:-4]
            made = [(op, folder / "split" / "1.pdf" if op == "split" else folder / f"{op}.pdf") for op in OPS]
            groups.setdefault(flavour, []).append((e, [(op, p) for op, p in made if p.exists()]))

    def run(item):
        flavour, files = item
        return flavour, ask([p for e, made in files for p in [e["path"], *(p for _, p in made)]], flavour)

    with ThreadPoolExecutor(3) as pool:
        said = dict(pool.map(run, groups.items()))
    bad = 0
    for flavour, files in groups.items():
        for e, made in files:
            before = said[flavour].get(str(e["path"]))
            if before is None:
                print(f"{e['name']} ({flavour}): veraPDF cannot say")
                continue
            print(f"{e['name']} ({flavour}): " + (f"breaks {len(before)} rules already" if before else "conforms"))
            for op, path in made:
                after = said[flavour].get(str(path))
                new = None if after is None else [r for r in after if r not in before]
                claims = flavour in claimed(path)
                if new or new is None:
                    # A copy that no longer says it conforms does not lie.
                    bad += claims and not before
                    print(f"    {op}: {('LOST, and it still claims it' if not before else 'one more broken rule') if claims else 'claim taken off'} {new and new[:4]}")
    # veraPDF does not open what has a password, and PDF/A does not allow one.
    for e in {e["name"]: e for files in groups.values() for e, _ in files}.values():
        if lies := [f for f in claimed(OUT / "judge" / e["name"][:-4] / "protect.pdf", "páss word") if not f.startswith("ua")]:
            bad += 1
            print(f"{e['name']}: protect claims {lies[0]} with a password")
    print(f"\n{sum(len(m) for f in groups.values() for _, m in f)} results, {bad} that claim a conformance they lost")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
