"""A private, hidden Microsoft Word instance that never disturbs the user's own.

Rules enforced here:
* always a new process (DispatchEx), hidden, no alerts, macros disabled;
* only the process we started is ever quit or killed, checked by pid *and*
  creation time, so a recycled pid is never hit;
* if somebody else's document ends up in our instance (Windows may route a
  double-clicked file to any running Word), it is made visible and left alone;
* `Application.Options`, `UserName` and printers are never touched because
  Word persists them in the user's profile.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

import pythoncom
import pywintypes
import win32api
import win32com.client
import win32con
import win32gui
import win32process

TOOL_DIR = Path(__file__).resolve().parents[1]
WORK_DIR = TOOL_DIR / ".work"
REPO_DIR = TOOL_DIR.parents[1]


def word_pids() -> set[int]:
    pids = set()
    for pid in win32process.EnumProcesses():
        if pid and process_name(pid) == "winword.exe":
            pids.add(pid)
    return pids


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
    if not handle:
        return None
    if win32process.GetExitCodeProcess(handle) != win32con.STILL_ACTIVE:
        return None
    return str(win32process.GetProcessTimes(handle)["CreationTime"])


def is_automation(pid: int) -> bool:
    """True for a Word process started by COM rather than by a person."""
    try:
        wmi = win32com.client.GetObject("winmgmts:root/cimv2")
        rows = wmi.ExecQuery(f"SELECT CommandLine FROM Win32_Process WHERE ProcessId={pid}")
        return any("/automation" in (row.CommandLine or "").lower() for row in rows)
    except pywintypes.com_error:
        return False


def shows_document_window(pid: int) -> bool:
    """True when the process has a visible Word document window, i.e. a user is in it."""
    found = []

    def visit(hwnd, _):
        if win32gui.IsWindowVisible(hwnd) and win32gui.GetClassName(hwnd) == "OpusApp":
            if win32process.GetWindowThreadProcessId(hwnd)[1] == pid:
                found.append(hwnd)
        return True

    win32gui.EnumWindows(visit, None)
    return bool(found)


def kill_own(record: dict | None) -> str:
    """Kill a Word process described by a record we wrote ourselves."""
    if not record or not record.get("pid"):
        return "none"
    pid = record["pid"]
    if created_at(pid) != record["created"] or process_name(pid) != "winword.exe":
        return "gone"
    if shows_document_window(pid):
        return "left-alone"
    handle = _open(pid, win32con.PROCESS_TERMINATE)
    if handle:
        win32api.TerminateProcess(handle, 1)
    for _ in range(50):
        if created_at(pid) is None:
            return "killed"
        time.sleep(0.1)
    return "still-running"


class Word:
    """Owns one Word process. Runs inside the worker, see worker.py."""

    def __init__(self, on_start=lambda record: None) -> None:
        pythoncom.CoInitialize()
        self.record = None
        before = word_pids()
        # Early binding (generated into the venv) is about ten times faster than
        # late binding, which fetches type information for every object.
        self.app = win32com.client.gencache.EnsureDispatch(
            win32com.client.DispatchEx("Word.Application")
        )
        # COM starts exactly one new "/Automation" process. Record it before
        # anything else can fail, so it can always be cleaned up.
        new = [pid for pid in word_pids() - before if is_automation(pid)]
        if len(new) == 1:
            self.record = {"pid": new[0], "created": created_at(new[0])}
            remember(self.record)
            on_start(self.record)
        self.app.Visible = False
        self.app.DisplayAlerts = 0
        self.app.AutomationSecurity = 3
        probe = self.app.Documents.Add()
        pid = win32process.GetWindowThreadProcessId(self.app.ActiveWindow.Hwnd)[1]
        probe.Close(0)
        if pid not in new:
            # Never adopt a process that existed before us.
            raise RuntimeError(f"Word answered from a process we did not start ({pid})")
        self.record = {"pid": pid, "created": created_at(pid)}
        remember(self.record)
        on_start(self.record)
        self.app.ScreenUpdating = False

    @property
    def version(self) -> str:
        return str(self.app.Build)

    def open(self, path: str | Path, read_only: bool = True):
        return self.app.Documents.Open(
            FileName=str(path),
            ConfirmConversions=False,
            ReadOnly=read_only,
            AddToRecentFiles=False,
            Revert=False,
            OpenAndRepair=False,
            NoEncodingDialog=True,
        )

    def foreign_documents(self) -> list[str]:
        ours = str(REPO_DIR).lower()
        names = []
        for doc in self.app.Documents:
            path = str(doc.Path or "")
            if path and not path.lower().startswith(ours):
                names.append(path)
        return names

    def close_all(self) -> None:
        ours = str(REPO_DIR).lower()
        for index in range(self.app.Documents.Count, 0, -1):
            doc = self.app.Documents(index)
            path = str(doc.Path or "")
            if not path or path.lower().startswith(ours):
                doc.Close(0)

    def quit(self) -> bool:
        """Quit our instance. Returns False when it was left open for the user."""
        if self.foreign_documents() or shows_document_window(self.record["pid"]):
            self.app.ScreenUpdating = True
            self.app.DisplayAlerts = -1
            self.app.Visible = True
            return False
        self.close_all()
        try:
            self.app.NormalTemplate.Saved = True
        except pywintypes.com_error:
            pass
        self.app.Quit(0)
        self.app = None
        for _ in range(150):  # Word takes a couple of seconds to leave
            if created_at(self.record["pid"]) is None:
                break
            time.sleep(0.1)
        else:
            kill_own(self.record)
        forget(self.record)
        return True


PID_DIR = WORK_DIR / "pids"


def remember(record: dict) -> Path:
    PID_DIR.mkdir(parents=True, exist_ok=True)
    path = PID_DIR / f"{record['pid']}.json"
    path.write_text(json.dumps(record | {"owner": os.getppid()}), encoding="utf-8")
    with (WORK_DIR / "word-history.log").open("a", encoding="utf-8") as log:  # to tell later whether one was ours
        log.write(f"{record['pid']} {record['created']}\n")
    return path


def forget(record: dict) -> None:
    (PID_DIR / f"{record['pid']}.json").unlink(missing_ok=True)


def sweep(everything: bool = False) -> list[str]:
    """Kill Word processes a crashed earlier run of these tools left behind."""
    results = []
    for path in PID_DIR.glob("*.json") if PID_DIR.exists() else []:
        record = json.loads(path.read_text(encoding="utf-8"))
        if not everything and created_at(record.get("owner", 0)):
            continue  # another run is using it
        outcome = kill_own(record)
        results.append(f"{record['pid']}: {outcome}")
        if outcome not in ("still-running",):
            path.unlink(missing_ok=True)
    return results
