"""Downloads the test files and checks them against the sha256 written in files.json.

A file marked `live` is replaced by its publisher from time to time. A new hash is then said
and kept beside the old one, not treated as damage.
"""
import argparse
import base64
import hashlib
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor

from .paths import FILES, TOOL, manifest

AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"


def fetch(entry):
    path = FILES / entry["name"]
    if not path.exists():
        # curl and not urllib: some of these sites refuse Python by its TLS handshake.
        data = subprocess.run(["curl", "-sfL", "-m", "300", "-A", AGENT, entry["url"]],
                              capture_output=True, check=True).stdout
        if entry.get("base64"):
            data = base64.b64decode(data)
        if b"%PDF-" not in data[:2048] and entry["category"] != "damaged":
            return entry, None, "not a PDF"
        path.write_bytes(data)
    data = path.read_bytes()
    return entry, hashlib.sha256(data).hexdigest(), len(data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--record", action="store_true", help="write the hashes found into files.json")
    args = parser.parse_args()
    FILES.mkdir(parents=True, exist_ok=True)
    entries, bad = manifest(), 0

    def attempt(entry):
        try:
            return fetch(entry)
        except Exception as error:  # noqa: BLE001 the address is part of the report
            return entry, None, str(error)

    with ThreadPoolExecutor(6) as pool:
        for entry, sha, size in pool.map(attempt, entries):
            if sha is None:
                bad += 1
                print("FAIL ", entry["name"], size)
            elif args.record:
                entry["sha256"], entry["bytes"] = sha, size
            elif entry.get("sha256") != sha:
                bad += not entry.get("live")
                print("NEWER" if entry.get("live") else "FAIL ", entry["name"], "has another sha256")
    if args.record:
        (TOOL / "files.json").write_text(
            json.dumps(entries, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(entries)} files, {bad} with problems")
    return bad


if __name__ == "__main__":
    raise SystemExit(1 if main() else 0)
