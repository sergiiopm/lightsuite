"""Work in a process of its own with a limit of memory and another of time. The programs that the judge asks are not ours, and
some files make them go round for ever or take all the memory of the PC. When the process ends, those it started end too."""
import ctypes
import multiprocessing
import time
from ctypes import wintypes


class Basic(ctypes.Structure):
    _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("flags", wintypes.DWORD), ("low", ctypes.c_size_t), ("high", ctypes.c_size_t),
                ("active", wintypes.DWORD), ("affinity", ctypes.c_size_t), ("priority", wintypes.DWORD), ("scheduling", wintypes.DWORD)]


class Extended(ctypes.Structure):
    _fields_ = [("basic", Basic), ("io", ctypes.c_uint64 * 6), ("process", ctypes.c_size_t), ("job", ctypes.c_size_t), ("peak", ctypes.c_size_t), ("peak_job", ctypes.c_size_t)]


def cap(megabytes):
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = wintypes.HANDLE
    k.GetCurrentProcess.restype = wintypes.HANDLE
    k.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    k.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    job, limits = k.CreateJobObjectW(None, None), Extended()
    limits.basic.flags, limits.process = 0x100 | 0x2000, megabytes << 20  # memory of each process, and all end with the job
    if not k.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)) or not k.AssignProcessToJobObject(job, k.GetCurrentProcess()):
        raise ctypes.WinError(ctypes.get_last_error())
    return job


def _inside(line, megabytes, work, arguments):
    held = cap(megabytes)  # noqa: F841 the limit lasts as long as this name
    try:
        work(*arguments, tell=line.send)
    finally:
        line.close()


def alone(work, arguments, megabytes, seconds):
    """What `work` tells, one piece at a time, and why it had to be stopped, if it had."""
    here, there = multiprocessing.Pipe(False)
    process = multiprocessing.Process(target=_inside, args=(there, megabytes, work, arguments), daemon=True)
    process.start()
    there.close()
    told, limit, why = [], time.monotonic() + seconds, ""
    try:
        while True:
            if not here.poll(max(0, limit - time.monotonic())):
                why = f"more than {seconds} seconds"
                break
            told.append(here.recv())
    except (EOFError, OSError):
        process.join(30)
        why = f"it ended with code {process.exitcode}, perhaps for want of memory" if process.exitcode else ""
    if process.is_alive():
        process.kill()
        process.join()
    here.close()
    return told, why
