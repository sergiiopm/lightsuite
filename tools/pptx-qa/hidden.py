"""Runs a script on a desktop nobody sees: `python hidden.py fit.py make`.

PowerPoint only fits texts while a window shows them. COM starts it on the
desktop of its caller, so here its window never reaches the user's screen.
"""

import os
import sys

import win32con
import win32event
import win32process
import win32service

name = f"slidelight-qa-{os.getpid()}"
desktop = win32service.CreateDesktop(name, 0, win32con.GENERIC_ALL, None)
start = win32process.STARTUPINFO()
start.lpDesktop = f"winsta0\\{name}"
line = " ".join(f'"{a}"' for a in [sys.executable, "-X", "utf8", *sys.argv[1:]])
process, _, _, _ = win32process.CreateProcess(None, line, None, None, True, 0, None, None, start)
win32event.WaitForSingleObject(process, win32event.INFINITE)
sys.exit(win32process.GetExitCodeProcess(process))
