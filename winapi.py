"""winapi.py - the few Windows things PaperShelf needs (shortcuts, folders, a reminder pop-up), done with the
Windows API directly through ctypes.

Before 3.21 these were done by starting hidden PowerShell windows. A Python program that starts hidden PowerShell
scripts looks like malware to security software (Sophos "Lockdown", Defender attack-surface rules) and got
PaperShelf blocked on some work computers. Nothing here starts another program. Does nothing on macOS/Linux."""
from __future__ import annotations

import ctypes
import os
import threading
import uuid

CREATE_NO_WINDOW = 0x08000000   # for git (sync): no console window flashing over the app
NO_WINDOW = {"creationflags": CREATE_NO_WINDOW} if os.name == "nt" else {}

CSIDL_PROGRAMS = 0x0002            # Start menu → Programs
CSIDL_DESKTOPDIRECTORY = 0x0010    # Desktop (also when it is redirected to OneDrive)
SW_SHOWNORMAL, SW_SHOWMINNOACTIVE = 1, 7


def folder(csidl: int) -> str:
    """The real path of a special folder of this Windows account."""
    buf = ctypes.create_unicode_buffer(260)
    ctypes.windll.shell32.SHGetFolderPathW(None, csidl, None, 0, buf)
    if not buf.value:
        raise OSError("Windows did not give the folder path.")
    return buf.value


def refresh_icons():
    """Ask Explorer to redraw icons (after a shortcut's icon changed)."""
    try:
        ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)   # SHCNE_ASSOCCHANGED
    except (OSError, AttributeError):
        pass


# --------------------------------------------------------------------------- shortcuts (.lnk) through COM
class _GUID(ctypes.Structure):
    _fields_ = [("d1", ctypes.c_uint32), ("d2", ctypes.c_uint16), ("d3", ctypes.c_uint16), ("d4", ctypes.c_ubyte * 8)]


def _guid(s: str) -> _GUID:
    g = _GUID()
    ctypes.memmove(ctypes.byref(g), uuid.UUID(s).bytes_le, 16)
    return g


CLSID_SHELLLINK = "00021401-0000-0000-C000-000000000046"
IID_ISHELLLINKW = "000214F9-0000-0000-C000-000000000046"
IID_IPERSISTFILE = "0000010B-0000-0000-C000-000000000046"
# positions in the COM tables of IShellLinkW and IPersistFile
_QI, _RELEASE = 0, 2
_GETDESC, _SETDESC, _SETWD, _SETARGS, _SETSHOW, _GETICON, _SETICON, _GETPATH, _SETPATH = 6, 7, 9, 11, 15, 16, 17, 3, 20
_LOAD, _SAVE = 5, 6


def _method(obj, index, *argtypes, restype=None):
    restype = restype or ctypes.HRESULT   # (Windows-only names are looked up only when used)
    table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    fn = ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(table[index])
    return lambda *a: fn(obj, *a)


class _Link:
    """An IShellLinkW + IPersistFile pair (the same object Windows itself uses for shortcuts)."""

    def __enter__(self):
        ole32 = ctypes.OleDLL("ole32")
        try:
            ole32.CoInitializeEx(None, 2)   # COINIT_APARTMENTTHREADED
            self._uninit = True
        except OSError:                      # this thread already uses another COM mode: fine
            self._uninit = False
        self.link, self.file = ctypes.c_void_p(), ctypes.c_void_p()
        ole32.CoCreateInstance(ctypes.byref(_guid(CLSID_SHELLLINK)), None, 1,  # CLSCTX_INPROC_SERVER
                               ctypes.byref(_guid(IID_ISHELLLINKW)), ctypes.byref(self.link))
        _method(self.link, _QI, ctypes.POINTER(_GUID), ctypes.POINTER(ctypes.c_void_p))(
            ctypes.byref(_guid(IID_IPERSISTFILE)), ctypes.byref(self.file))
        return self

    def __exit__(self, *exc):
        for p in (self.file, self.link):
            if p:
                _method(p, _RELEASE, restype=ctypes.c_ulong)()
        if self._uninit:
            ctypes.windll.ole32.CoUninitialize()

    def call(self, index, *argtypes):
        return _method(self.link, index, *argtypes)

    def load(self, path: str):
        _method(self.file, _LOAD, ctypes.c_wchar_p, ctypes.c_uint32)(path, 0)

    def save(self, path: str):
        _method(self.file, _SAVE, ctypes.c_wchar_p, ctypes.c_int)(path, 1)

    def icon(self) -> str:
        buf, idx = ctypes.create_unicode_buffer(1024), ctypes.c_int()
        self.call(_GETICON, ctypes.c_wchar_p, ctypes.c_int, ctypes.POINTER(ctypes.c_int))(buf, 1024, ctypes.byref(idx))
        return f"{buf.value},{idx.value}"


def make_shortcut(path: str, target: str, args: str = "", workdir: str = "", icon: str = "",
                  description: str = "", show: int = SW_SHOWNORMAL) -> str:
    """Create (or overwrite) a Windows shortcut. icon is "file,index"."""
    with _Link() as l:
        l.call(_SETPATH, ctypes.c_wchar_p)(str(target))
        if args:
            l.call(_SETARGS, ctypes.c_wchar_p)(str(args))
        if workdir:
            l.call(_SETWD, ctypes.c_wchar_p)(str(workdir))
        if description:
            l.call(_SETDESC, ctypes.c_wchar_p)(str(description))
        if icon:
            f, _, i = str(icon).rpartition(",")
            l.call(_SETICON, ctypes.c_wchar_p, ctypes.c_int)(f or icon, int(i) if f and i.isdigit() else 0)
        l.call(_SETSHOW, ctypes.c_int)(int(show))
        l.save(str(path))
    return str(path)


def set_shortcut_icon(path: str, icon: str) -> bool:
    """Point an existing shortcut at another icon ("file,index"). True if it changed."""
    with _Link() as l:
        l.load(str(path))
        if l.icon().lower() == str(icon).lower():
            return False
        f, _, i = str(icon).rpartition(",")
        l.call(_SETICON, ctypes.c_wchar_p, ctypes.c_int)(f, int(i or 0))
        l.save(str(path))
    return True


# --------------------------------------------------------------------------- reminder
def notify(title: str, text: str):
    """A small Windows message (in its own thread, so PaperShelf never waits for the click)."""
    MB_ICONINFORMATION, MB_SETFOREGROUND, MB_TOPMOST = 0x40, 0x10000, 0x40000

    def show():
        try:
            ctypes.windll.user32.MessageBoxW(None, str(text), "PaperShelf – " + str(title),
                                             MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST)
        except (OSError, AttributeError):
            pass
    threading.Thread(target=show, daemon=True).start()
