"""A private, hidden Microsoft Excel instance that never disturbs the user's own.

* always a new process (DispatchEx), hidden, no alerts, macros disabled;
* only the process we started is ever quit or killed, checked by pid *and* creation time,
  so a recycled pid is never hit;
* if somebody else's workbook ends up in our instance (Windows may route a double-clicked
  file to any running Excel), it is made visible and left alone;
* options that Excel stores in the user's profile are never touched: `remembered` is for the
  case that needs one;
* when this process is cut, and `finally` does not run, a guard closes the Excel it left.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import pythoncom
import pywintypes
import win32api
import win32com.client
import win32com.client.dynamic
import win32con
import win32event
import win32gui
import win32process

TOOL_DIR = Path(__file__).resolve().parents[1]
WORK_DIR = TOOL_DIR / ".work"
REPO_DIR = TOOL_DIR.parents[1]
APP_DIR = REPO_DIR / "apps" / "sheetlight"
PID_DIR = WORK_DIR / "pids"

# Formats, formulas and lists in US English whatever the language of this Windows.
win32com.client.dynamic.LCID = 1033


def _open(pid: int, access: int):
    try:
        return win32api.OpenProcess(access, False, pid)
    except pywintypes.error:
        return None


def process_name(pid: int) -> str:
    handle = _open(pid, 0x1000)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ""
    try:
        return os.path.basename(win32process.GetModuleFileNameEx(handle, 0)).lower()
    except pywintypes.error:
        return ""


def created_at(pid: int) -> str | None:
    """Creation time of a running process, or None when it is gone."""
    handle = _open(pid, 0x1000)
    if not handle or win32process.GetExitCodeProcess(handle) != win32con.STILL_ACTIVE:
        return None
    return str(win32process.GetProcessTimes(handle)["CreationTime"])


def excel_pids() -> set[int]:
    return {pid for pid in win32process.EnumProcesses() if pid and process_name(pid) == "excel.exe"}


def kill_own(record: dict) -> str:
    """Kill an Excel process described by a record we wrote ourselves."""
    pid = record["pid"]
    if created_at(pid) != record["created"] or process_name(pid) != "excel.exe":
        return "gone"
    handle = _open(pid, win32con.PROCESS_TERMINATE)
    if handle:
        win32api.TerminateProcess(handle, 1)
    for _ in range(50):
        if created_at(pid) is None:
            return "killed"
        time.sleep(0.1)
    return "still-running"


def is_seen(pid: int) -> bool:
    """Whether its main window is on the screen: somebody may be working in it. Its notices do not count."""
    seen = []

    def look(window, _):
        if win32gui.IsWindowVisible(window) and win32gui.GetClassName(window) == "XLMAIN" and win32process.GetWindowThreadProcessId(window)[1] == pid:
            seen.append(window)

    win32gui.EnumWindows(look, None)
    return bool(seen)


def guard(file: Path) -> None:
    """Waits for the owner of an Excel to end, and closes the Excel if it is still there."""
    record = json.loads(file.read_text())
    owner = _open(record["owner"], win32con.SYNCHRONIZE | 0x1000)
    if owner and created_at(record["owner"]) == record["owner_created"]:
        win32event.WaitForSingleObject(owner, win32event.INFINITE)
    if file.exists() and not is_seen(record["pid"]):
        kill_own(record)
        file.unlink(missing_ok=True)


class Excel:
    def __init__(self) -> None:
        self._ours: set[str] = set()
        pythoncom.CoInitialize()
        before = excel_pids()
        self.app = win32com.client.dynamic.Dispatch(
            pythoncom.CoCreateInstanceEx(
                "Excel.Application", None, pythoncom.CLSCTX_SERVER, None, (pythoncom.IID_IDispatch,)
            )[0]
        )
        pid = win32process.GetWindowThreadProcessId(self.app.Hwnd)[1]
        if pid in before:
            # Never adopt a process that existed before us.
            raise RuntimeError(f"Excel answered from a process we did not start ({pid})")
        self.record = {"pid": pid, "created": created_at(pid)}
        PID_DIR.mkdir(parents=True, exist_ok=True)
        self._file = PID_DIR / f"{pid}.json"
        self._file.write_text(json.dumps(self.record | {"owner": os.getpid(), "owner_created": created_at(os.getpid())}))
        quiet = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
        nothing = subprocess.DEVNULL
        # From a process that ends at once: `timeout` of Git Bash cuts all the descendants too, and
        # the guard is not one of them when its parent is gone.
        start = "import subprocess, sys; subprocess.Popen([sys.executable, '-m', 'excelqa.excelapp', sys.argv[1]], creationflags=int(sys.argv[2]))"
        subprocess.run(
            [sys.executable, "-c", start, str(self._file), str(quiet)],
            cwd=TOOL_DIR, creationflags=quiet, stdin=nothing, stdout=nothing, stderr=nothing, check=True,
        )
        self.app.Visible = False
        self.app.DisplayAlerts = False
        self.app.AskToUpdateLinks = False
        self.app.AutomationSecurity = 3
        self.app.ScreenUpdating = False
        self.app.EnableEvents = False

    @contextmanager
    def limit(self, seconds: float):
        """Kills our Excel when the block takes too long; the pending call then fails."""
        timer = threading.Timer(seconds, kill_own, [self.record])
        timer.start()
        try:
            yield
        finally:
            timer.cancel()

    @property
    def alive(self) -> bool:
        return created_at(self.record["pid"]) == self.record["created"]

    def open(self, path: Path, read_only: bool = True):
        self._ours.add(os.path.abspath(path).lower())
        return self.app.Workbooks.Open(str(path), UpdateLinks=0, ReadOnly=read_only, AddToMru=False, CorruptLoad=0)

    @contextmanager
    def remembered(self, owner, option: str, value):
        """Sets an option that Excel keeps for its owner, and puts back the one there was."""
        before = getattr(owner, option)
        try:
            setattr(owner, option, value)
            yield
        finally:
            setattr(owner, option, before)

    def close_all(self) -> bool:
        """Closes our workbooks. False when a foreign one is open."""
        ours, foreign = str(REPO_DIR).lower(), False
        for index in range(self.app.Workbooks.Count, 0, -1):
            book = self.app.Workbooks(index)
            path = str(book.Path or "")
            if not path or path.lower().startswith(ours) or str(book.FullName).lower() in self._ours:
                book.Close(False)
            else:
                foreign = True
        return not foreign

    def quit(self) -> None:
        if self.alive:
            try:
                if not self.close_all():
                    self.app.ScreenUpdating = self.app.EnableEvents = self.app.DisplayAlerts = True
                    self.app.Visible = True
                    self._file.unlink(missing_ok=True)
                    return
                self.app.Quit()
            except pywintypes.com_error:
                pass
            self.app = None
            for _ in range(80):
                if not self.alive:
                    break
                time.sleep(0.1)
            else:
                kill_own(self.record)
        self._file.unlink(missing_ok=True)

    def __enter__(self) -> "Excel":
        return self

    def __exit__(self, *_) -> None:
        self.quit()


def sweep() -> list[str]:
    """Kill Excel processes a crashed earlier run of these tools left behind."""
    results = []
    for path in PID_DIR.glob("*.json") if PID_DIR.exists() else []:
        record = json.loads(path.read_text())
        if created_at(record["owner"]) == record["owner_created"]:
            continue  # another run is using it
        results.append(f"{record['pid']}: {kill_own(record)}")
        path.unlink(missing_ok=True)
    return results


if __name__ == "__main__":
    guard(Path(sys.argv[1]))
