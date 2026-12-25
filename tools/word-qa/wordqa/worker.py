"""Child process that owns Word, and the parent-side handle with timeouts.

The parent talks JSON lines over stdin/stdout. When a call takes too long (a
hidden dialog, for example) the parent kills our Word process and the worker,
reports the file as failed and starts a fresh pair for the next one.
"""

from __future__ import annotations

import json
import queue
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path

from .wordapp import TOOL_DIR, forget, kill_own


class WordError(RuntimeError):
    pass


class WordWorker:
    def __init__(self) -> None:
        self.process: subprocess.Popen | None = None
        self.record: dict | None = None
        self.version = ""

    def __enter__(self) -> "WordWorker":
        return self

    def __exit__(self, *_exc) -> None:
        self.close()

    def _start(self) -> None:
        self.process = subprocess.Popen(
            [sys.executable, "-m", "wordqa.worker"],
            cwd=TOOL_DIR,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            encoding="utf-8",
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        self.replies: queue.Queue = queue.Queue()
        threading.Thread(target=self._read, args=(self.process, self.replies), daemon=True).start()
        hello = self._wait(90)
        self.version = hello["version"]

    @staticmethod
    def _read(process: subprocess.Popen, replies: queue.Queue) -> None:
        for line in process.stdout:
            if line.startswith("{"):
                replies.put(json.loads(line))
        replies.put(None)

    def _wait(self, timeout: float) -> dict:
        deadline = time.monotonic() + timeout
        while True:
            try:
                reply = self.replies.get(timeout=max(0.1, deadline - time.monotonic()))
            except queue.Empty:
                self._abort()
                raise WordError(f"Word did not answer in {timeout:.0f} s (hidden dialog?)") from None
            if reply is None:
                self._abort()
                raise WordError("the Word worker died")
            if "record" in reply:
                self.record = reply["record"]
                continue
            return reply

    def call(self, op: str, timeout: float = 90, **args):
        if self.process is None:
            self._start()
        self.process.stdin.write(json.dumps({"op": op, **args}) + "\n")
        self.process.stdin.flush()
        reply = self._wait(timeout)
        if "error" in reply:
            raise WordError(reply["error"])
        return reply["result"]

    def _abort(self) -> None:
        if self.process:
            self.process.kill()
            self.process.wait()
        self.process = None
        if self.record and kill_own(self.record) in ("killed", "gone"):
            forget(self.record)
        self.record = None

    def close(self) -> None:
        if not self.process:
            return
        try:
            self.call("quit", timeout=40)
            self.process.wait(10)
            self.process = None
        except (WordError, OSError, subprocess.TimeoutExpired):
            self._abort()
            return
        # Seen once with several Words closing together: the worker left and its Word did
        # not. Look again. One that shows a document window belongs to the user by now.
        if self.record and kill_own(self.record) in ("killed", "gone"):
            forget(self.record)
        self.record = None


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    out = sys.stdout
    sys.stdout = sys.stderr  # nothing else may write into the protocol

    def send(message: dict) -> None:
        out.write(json.dumps(message, ensure_ascii=False) + "\n")
        out.flush()

    from . import operations
    from .wordapp import Word

    word = Word(on_start=lambda record: send({"record": record}))
    send({"version": word.version})
    for line in sys.stdin:
        request = json.loads(line)
        op = request.pop("op")
        if op == "quit":
            send({"result": word.quit()})
            return
        try:
            send({"result": operations.OPERATIONS[op](word, **request)})
        except Exception as error:  # reported to the parent, never fatal here
            detail = traceback.format_exc(limit=-3)
            send({"error": f"{describe(error)}\n{detail}"})
            word.close_all()
    word.quit()  # the parent went away


def describe(error: Exception) -> str:
    info = getattr(error, "excepinfo", None)
    if info and info[2]:
        return " ".join(str(info[2]).split())
    return f"{type(error).__name__}: {error}"


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    main()
