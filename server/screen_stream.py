from __future__ import annotations

import ctypes
from ctypes import wintypes
import io
import threading
from typing import Any
import mss
from PIL import Image


_THREAD_LOCAL = threading.local()


def _get_cursor_xy() -> tuple[int, int]:
    pt = wintypes.POINT()
    if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return 0, 0


def map_normalized_to_monitor(norm_x: float, norm_y: float, monitor: dict[str, int]) -> tuple[int, int]:
    nx = max(0.0, min(1.0, float(norm_x)))
    ny = max(0.0, min(1.0, float(norm_y)))
    w = max(1, int(monitor["width"]))
    h = max(1, int(monitor["height"]))
    x = int(monitor["left"]) + min(w - 1, int(round(nx * (w - 1))))
    y = int(monitor["top"]) + min(h - 1, int(round(ny * (h - 1))))
    return x, y


def encode_screen_frame(image: Image.Image, max_width: int = 960, quality: int = 60) -> bytes:
    target = image
    if max_width > 0 and image.width > max_width:
        ratio = max_width / float(image.width)
        new_h = max(1, int(round(image.height * ratio)))
        target = image.resize((max_width, new_h), Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    target.save(buf, format="JPEG", quality=max(20, min(95, int(quality))))
    return buf.getvalue()


def _get_thread_mss():
    sct = getattr(_THREAD_LOCAL, "sct", None)
    if sct is None:
        sct = mss.mss()
        _THREAD_LOCAL.sct = sct
    return sct


def _reset_thread_mss() -> None:
    sct = getattr(_THREAD_LOCAL, "sct", None)
    if sct is not None:
        try:
            sct.close()
        except Exception:
            pass
        _THREAD_LOCAL.sct = None


def capture_monitor_frame(monitor_idx: int = 0, max_width: int = 960, quality: int = 60) -> dict[str, Any] | None:
    try:
        sct = _get_thread_mss()
        physical = sct.monitors[1:] if len(sct.monitors) > 1 else sct.monitors
        if not physical:
            return None
        safe_idx = max(0, min(len(physical) - 1, int(monitor_idx)))
        mon = physical[safe_idx]
        shot = sct.grab(mon)
        if hasattr(shot, "bgra"):
            img = Image.frombuffer("RGB", shot.size, shot.bgra, "raw", "BGRX")
        else:
            img = Image.frombytes("RGB", shot.size, shot.rgb)
        monitors_meta = [
            {
                "index": idx,
                "left": int(m["left"]),
                "top": int(m["top"]),
                "width": int(m["width"]),
                "height": int(m["height"]),
            }
            for idx, m in enumerate(physical)
        ]
        cur_mon = monitors_meta[safe_idx]
        cx, cy = _get_cursor_xy()
        mw = max(1, cur_mon["width"])
        mh = max(1, cur_mon["height"])
        inside = (
            cur_mon["left"] <= cx < cur_mon["left"] + mw
            and cur_mon["top"] <= cy < cur_mon["top"] + mh
        )
        norm_cx = max(0.0, min(1.0, (cx - cur_mon["left"]) / float(mw)))
        norm_cy = max(0.0, min(1.0, (cy - cur_mon["top"]) / float(mh)))
        return {
            "monitors": monitors_meta,
            "monitor": cur_mon,
            "cursor": {"x": round(norm_cx, 4), "y": round(norm_cy, 4), "inside": inside},
            "jpeg": encode_screen_frame(img, max_width=max_width, quality=quality),
        }
    except Exception:
        _reset_thread_mss()
        return None
