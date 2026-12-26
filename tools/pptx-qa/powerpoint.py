"""A PowerPoint of our own, or none.

PowerPoint is single instance: automation attaches to the one the user has open.
So a session only starts when no POWERPNT.EXE exists, remembers the process it
started, and leaves it alone if a presentation it did not open appears in it.
"""

import subprocess
import threading
import time

import pythoncom
import win32com.client
import win32con
import win32gui
import win32process


class Busy(RuntimeError):
    pass


def pids() -> set[int]:
    out = subprocess.run(
        ["tasklist", "/fi", "imagename eq POWERPNT.EXE", "/fo", "csv", "/nh"], capture_output=True, text=True
    ).stdout
    return {int(line.split('","')[1]) for line in out.splitlines() if line.startswith('"POWERPNT')}


def has_window(pid: int) -> bool:
    found = []

    def look(hwnd, _):
        if win32gui.IsWindowVisible(hwnd) and win32process.GetWindowThreadProcessId(hwnd)[1] == pid:
            found.append(hwnd)

    win32gui.EnumWindows(look, None)
    return bool(found)


class PowerPoint:
    """`with PowerPoint() as p: p.open(path)`. Each call that may hang has a limit."""

    def __init__(self, limit: float = 60, window: bool = False):
        """`window` is for scripts run by `hidden.py`, where every window is ours."""
        self.limit = limit
        self.window = window
        self.mine: list = []

    def __enter__(self):
        if pids():
            raise Busy("PowerPoint is open and this tool did not start it; close it or try later")
        pythoncom.CoInitialize()
        self.app = win32com.client.dynamic.Dispatch(
            pythoncom.CoCreateInstance("PowerPoint.Application", None, pythoncom.CLSCTX_LOCAL_SERVER, pythoncom.IID_IDispatch)
        )
        self.app.DisplayAlerts = 1  # ppAlertsNone
        self.app.AutomationSecurity = 3  # macros disabled
        started = pids()
        if len(started) != 1:
            raise Busy(f"expected one PowerPoint, found {started}")
        self.pid = started.pop()
        print(f"started PowerPoint, pid {self.pid}", flush=True)
        self._deadline = None
        self._stop = threading.Event()
        threading.Thread(target=self._watch, daemon=True).start()
        return self

    def _watch(self):
        while not self._stop.wait(1):
            if self._deadline and time.monotonic() > self._deadline:
                self._deadline = None
                # A window means that somebody may be working in it.
                if self.pid in pids() and not has_window(self.pid):
                    print(f"PowerPoint hangs, ending pid {self.pid}", flush=True)
                    subprocess.run(["taskkill", "/f", "/pid", str(self.pid)], capture_output=True)

    def limited(self, call, *args, **kw):
        self._deadline = time.monotonic() + self.limit
        try:
            return call(*args, **kw)
        finally:
            self._deadline = None

    def new(self):
        p = self.app.Presentations.Add(WithWindow=self.window)
        self.mine.append(p)
        return p

    def open(self, path, read_only=True, repair=False):
        """Raises when PowerPoint refuses the file or would offer to repair it.

        `repair` accepts the offer, for files that come damaged."""
        if repair:
            p = self.limited(self.app.Presentations.Open2007, str(path), read_only, False, False, True)
        else:
            p = self.limited(self.app.Presentations.Open, str(path), read_only, False, self.window)
        self.mine.append(p)
        return p

    def close(self, p):
        try:
            p.Saved = True
        except pythoncom.com_error:
            pass  # a deck marked as final or protected, which nothing changed
        p.Close()
        self.mine.remove(p)

    def __exit__(self, *_):
        self._stop.set()
        try:
            for p in list(self.mine):
                self.close(p)
            if self.app.Presentations.Count == 0 and (self.window or not has_window(self.pid)):
                self.app.Quit()
            else:
                print("a presentation of someone else is open: PowerPoint is left running", flush=True)
        except pythoncom.com_error as e:
            print("PowerPoint was already gone", e.hresult, flush=True)
        self.app = None
        for _ in range(20):
            if self.pid not in pids():
                break
            time.sleep(0.5)
