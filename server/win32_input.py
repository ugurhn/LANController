from __future__ import annotations

import ctypes
from ctypes import wintypes
import time
from typing import Callable
import psutil

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_HWHEEL = 0x01000

KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002

ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

NOISE_WINDOW_TITLES = {
    "Program Manager",
    "NVIDIA GeForce Overlay",
    "NVIDIA GeForce Overlay DT",
    "Windows Giriş Deneyimi",
    "Windows Input Experience",
    "Microsoft Text Input Application",
}


def is_noise_window_title(title: str) -> bool:
    return not title.strip() or title.strip() in NOISE_WINDOW_TITLES


VK_MAP = {
    "backspace": 0x08,
    "tab": 0x09,
    "enter": 0x0D,
    "shift": 0x10,
    "ctrl": 0x11,
    "alt": 0x12,
    "escape": 0x1B,
    "esc": 0x1B,
    "space": 0x20,
    "page_up": 0x21,
    "page_down": 0x22,
    "end": 0x23,
    "home": 0x24,
    "left": 0x25,
    "up": 0x26,
    "right": 0x27,
    "down": 0x28,
    "delete": 0x2E,
    "a": 0x41,
    "c": 0x43,
    "d": 0x44,
    "e": 0x45,
    "f": 0x46,
    "v": 0x56,
    "w": 0x57,
    "x": 0x58,
    "z": 0x5A,
    "win": 0x5B,
    "f4": 0x73,
    "f5": 0x74,
    "f11": 0x7A,
    "volume_mute": 0xAD,
    "volume_down": 0xAE,
    "volume_up": 0xAF,
    "media_next": 0xB0,
    "media_prev": 0xB1,
    "media_play_pause": 0xB3,
}


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUT_UNION)]


def _configure_clipboard_abi():
    u32 = ctypes.windll.user32
    k32 = ctypes.windll.kernel32
    u32.OpenClipboard.argtypes = [wintypes.HWND]
    u32.OpenClipboard.restype = wintypes.BOOL
    u32.EmptyClipboard.argtypes = []
    u32.EmptyClipboard.restype = wintypes.BOOL
    u32.CloseClipboard.argtypes = []
    u32.CloseClipboard.restype = wintypes.BOOL
    u32.GetClipboardData.argtypes = [wintypes.UINT]
    u32.GetClipboardData.restype = ctypes.c_void_p
    u32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
    u32.SetClipboardData.restype = ctypes.c_void_p
    k32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    k32.GlobalAlloc.restype = ctypes.c_void_p
    k32.GlobalLock.argtypes = [ctypes.c_void_p]
    k32.GlobalLock.restype = ctypes.c_void_p
    k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    k32.GlobalUnlock.restype = wintypes.BOOL
    k32.GlobalFree.argtypes = [ctypes.c_void_p]
    k32.GlobalFree.restype = ctypes.c_void_p
    return u32, k32


def set_clipboard_text(text: str) -> bool:
    u32, k32 = _configure_clipboard_abi()
    encoded = (text + "\x00").encode("utf-16-le")
    for _ in range(5):
        if u32.OpenClipboard(None):
            break
        time.sleep(0.02)
    else:
        return False
    try:
        u32.EmptyClipboard()
        hmem = k32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
        if not hmem:
            return False
        ptr = k32.GlobalLock(hmem)
        if not ptr:
            k32.GlobalFree(hmem)
            return False
        ctypes.memmove(ptr, encoded, len(encoded))
        k32.GlobalUnlock(hmem)
        if not u32.SetClipboardData(CF_UNICODETEXT, hmem):
            k32.GlobalFree(hmem)
            return False
        return True
    finally:
        u32.CloseClipboard()


def get_clipboard_text() -> str:
    u32, k32 = _configure_clipboard_abi()
    for _ in range(5):
        if u32.OpenClipboard(None):
            break
        time.sleep(0.02)
    else:
        return ""
    try:
        handle = u32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return ""
        ptr = k32.GlobalLock(handle)
        if not ptr:
            return ""
        try:
            return ctypes.wstring_at(ptr)
        finally:
            k32.GlobalUnlock(handle)
    finally:
        u32.CloseClipboard()


def _default_send_inputs(items: list[INPUT]) -> None:
    if not items:
        return
    arr = (INPUT * len(items))(*items)
    ctypes.windll.user32.SendInput(len(items), arr, ctypes.sizeof(INPUT))


def build_unicode_inputs(text: str) -> list[INPUT]:
    events: list[INPUT] = []
    utf16 = text.encode("utf-16-le")
    for i in range(0, len(utf16), 2):
        code_unit = int.from_bytes(utf16[i : i + 2], "little")
        events.append(INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(0, code_unit, KEYEVENTF_UNICODE, 0, 0)))
        events.append(INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(0, code_unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, 0)))
    return events


def _enable_dpi_awareness() -> None:
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 (-4) ensures mss & SetCursorPos match 1:1
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


class Win32Controller:
    def __init__(self, sender: Callable[[list[INPUT]], None] | None = None) -> None:
        _enable_dpi_awareness()
        self._send = sender or _default_send_inputs

    def move_abs(self, x: int, y: int) -> None:
        ctypes.windll.user32.SetCursorPos(int(x), int(y))

    def click_at(self, x: int, y: int, button: str = "left", double: bool = False) -> None:
        self.move_abs(x, y)
        self.click(button=button, double=double)

    def move_mouse(self, dx: int, dy: int) -> None:
        if dx == 0 and dy == 0:
            return
        self._send([INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dx, dy, 0, MOUSEEVENTF_MOVE, 0, 0))])

    def click(self, button: str = "left", double: bool = False) -> None:
        mapping = {
            "left": (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            "right": (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            "middle": (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        }
        down, up = mapping.get(button, mapping["left"])
        seq = [
            INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, down, 0, 0)),
            INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, up, 0, 0)),
        ]
        if double:
            seq = seq + seq
        self._send(seq)

    def mouse_down(self, button: str = "left") -> None:
        flag = MOUSEEVENTF_RIGHTDOWN if button == "right" else MOUSEEVENTF_LEFTDOWN
        self._send([INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, flag, 0, 0))])

    def mouse_up(self, button: str = "left") -> None:
        flag = MOUSEEVENTF_RIGHTUP if button == "right" else MOUSEEVENTF_LEFTUP
        self._send([INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, flag, 0, 0))])

    def scroll(self, dx: int = 0, dy: int = 0) -> None:
        items: list[INPUT] = []
        if dy:
            items.append(INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, ctypes.c_uint32(dy).value, MOUSEEVENTF_WHEEL, 0, 0)))
        if dx:
            items.append(INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, ctypes.c_uint32(dx).value, MOUSEEVENTF_HWHEEL, 0, 0)))
        self._send(items)

    def type_text(self, text: str) -> None:
        self._send(build_unicode_inputs(text))

    def press_hotkey(self, keys: list[str]) -> None:
        vks = [VK_MAP[k.lower()] for k in keys if k.lower() in VK_MAP]
        if not vks:
            return
        downs = [INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(vk, 0, 0, 0, 0)) for vk in vks]
        ups = [INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(vk, 0, KEYEVENTF_KEYUP, 0, 0)) for vk in reversed(vks)]
        self._send(downs + ups)

    def paste_prompt(self, text: str, hwnd: int | None = None, submit: bool = False) -> bool:
        if hwnd:
            self.focus_window(hwnd)
            time.sleep(0.05)
        if not set_clipboard_text(text):
            return False
        self.press_hotkey(["ctrl", "v"])
        if submit:
            self.press_hotkey(["enter"])
        return True

    def list_windows(self) -> list[dict]:
        user32 = ctypes.windll.user32
        fg = user32.GetForegroundWindow()
        windows: list[dict] = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def enum_cb(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
            if not is_noise_window_title(title):
                pid = wintypes.DWORD()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                proc = ""
                try:
                    proc = psutil.Process(pid.value).name().removesuffix(".exe").removesuffix(".EXE")
                except Exception:
                    pass
                windows.append({
                    "hwnd": int(hwnd),
                    "title": title,
                    "active": int(hwnd) == int(fg),
                    "process": proc,
                })
            return True

        user32.EnumWindows(enum_cb, 0)
        return windows

    def focus_window(self, hwnd: int) -> bool:
        user32 = ctypes.windll.user32
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)
        fg = user32.GetForegroundWindow()
        cur_tid = ctypes.windll.kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
        if fg_tid and fg_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, fg_tid, True)
        ok = bool(user32.SetForegroundWindow(hwnd))
        if fg_tid and fg_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, fg_tid, False)
        return ok

    def focus_opera(self) -> bool:
        for win in self.list_windows():
            if "opera" in win["process"].lower() or "opera" in win["title"].lower():
                return self.focus_window(win["hwnd"])
        return False

    def open_opera_extensions(self) -> bool:
        if not self.focus_opera():
            return False
        time.sleep(0.15)
        self.press_hotkey(["ctrl", "shift", "e"])
        return True

    def list_monitors(self) -> list[dict]:
        user32 = ctypes.windll.user32
        monitors: list[dict] = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
        def mon_cb(_hmon, _hdc, rect_ptr, _lparam):
            r = rect_ptr.contents
            monitors.append({"left": r.left, "top": r.top, "right": r.right, "bottom": r.bottom})
            return True

        user32.EnumDisplayMonitors(None, None, mon_cb, 0)
        return monitors

    def teleport_cursor_next_monitor(self) -> bool:
        monitors = self.list_monitors()
        if len(monitors) < 2:
            return False
        pt = wintypes.POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
        cur_idx = 0
        for idx, m in enumerate(monitors):
            if m["left"] <= pt.x < m["right"] and m["top"] <= pt.y < m["bottom"]:
                cur_idx = idx
                break
        nxt = monitors[(cur_idx + 1) % len(monitors)]
        cx = (nxt["left"] + nxt["right"]) // 2
        cy = (nxt["top"] + nxt["bottom"]) // 2
        return bool(ctypes.windll.user32.SetCursorPos(cx, cy))

    def get_cursor_pos(self) -> tuple[int, int]:
        pt = wintypes.POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
        return int(pt.x), int(pt.y)

    def power_action(self, action: str) -> None:
        user32 = ctypes.windll.user32
        if action == "monitor_off":
            user32.SendMessageW(0xFFFF, 0x0112, 0xF170, 2)
        elif action == "lock":
            user32.LockWorkStation()
        elif action == "sleep":
            ctypes.windll.powrprof.SetSuspendState(False, True, False)
