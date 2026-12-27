"""Word for the judge of PDF to Word: opens a document as it is, without repairing it, and prints it to PDF.

It is the hidden instance of word-qa (`wordapp.py`), which starts a process of its own and closes only that one. Everything it opens
is under the working folder of these tools, which here takes the place of the repository: a document from anywhere else belongs to
somebody and is left alone.
"""
import subprocess
import sys
import threading
import time
import queue
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .paths import REPO, TOOL, WORK

sys.path.insert(0, str(REPO / "tools" / "word-qa"))
from wordqa import wordapp, worker  # noqa: E402
from wordqa.worker import WordError  # noqa: E402, F401


def to_pdf(word, path, pdf=None, tags=True, few=False):
    """Opens the whole document. With `few`, for books of thousands of pages, it only prints the first four and does not count them."""
    doc = word.open(path)
    try:
        if few:
            doc.ExportAsFixedFormat(pdf, 17, False, 0, Range=3, From=1, To=4, DocStructureTags=tags, UseISO19005_1=False)
            return {"opened": True}
        pages = doc.ComputeStatistics(2)
        if pdf:
            doc.ExportAsFixedFormat(pdf, 17, False, 0, DocStructureTags=tags, UseISO19005_1=False)
        return {"pages": pages}
    finally:
        doc.Close(0)


class Office(worker.WordWorker):
    """The parent's side: the same worker of word-qa, started from here so that it knows `to_pdf`."""

    def _start(self):
        self.process = subprocess.Popen([sys.executable, "-W", "ignore", "-m", "pdfqa.wordoffice"], cwd=TOOL, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW)
        self.replies = queue.Queue()
        threading.Thread(target=self._read, args=(self.process, self.replies), daemon=True).start()
        self.version = self._wait(90)["version"]


def many(tasks, words=4, timeout=90):
    """Runs (path, pdf or None, tags, only a few pages) on some Words side by side. A list with what Word said of each one, or an error."""
    waiting, results = queue.Queue(), [None] * len(tasks)
    for n, task in enumerate(tasks):
        waiting.put((n, task))

    def run(_):
        with Office() as word:
            while True:
                try:
                    n, (path, pdf, tags, few) = waiting.get_nowait()
                except queue.Empty:
                    return
                began = time.time()
                try:
                    results[n] = word.call("to_pdf", timeout=timeout, path=str(path), pdf=str(pdf) if pdf else None, tags=tags, few=few)
                except WordError as error:
                    results[n] = {"error": str(error).splitlines()[0]}
                results[n]["seconds"] = round(time.time() - began, 1)
    if tasks:
        wordapp.sweep()
        with ThreadPoolExecutor(min(words, len(tasks))) as pool:
            list(pool.map(run, range(min(words, len(tasks)))))
    return results


if __name__ == "__main__":
    wordapp.REPO_DIR = Path(WORK)
    from wordqa import operations
    operations.OPERATIONS["to_pdf"] = to_pdf
    worker.main()
