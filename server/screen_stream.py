from __future__ import annotations

import ctypes
from ctypes import wintypes
import io
import threading
import time
from typing import Any
import zlib
import mss
from PIL import Image

try:
    import numpy as np
except ImportError:
    np = None  # type: ignore

try:
    import simplejpeg
except ImportError:
    simplejpeg = None  # type: ignore

try:
    import dxcam
except ImportError:
    dxcam = None  # type: ignore


_THREAD_LOCAL = threading.local()
_DXGI_LOCK = threading.Lock()
_DXGI_CAMS: dict[int, Any] = {}
_DXGI_COOLDOWN_UNTIL: dict[int, float] = {}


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
    q = max(20, min(95, int(quality)))
    if max_width > 0 and image.width > max_width:
        ratio = max_width / float(image.width)
        new_h = max(1, int(round(image.height * ratio)))
        target = image.resize((max_width, new_h), Image.Resampling.BILINEAR)
    if simplejpeg is not None and np is not None:
        rgb_img = target.convert("RGB") if target.mode != "RGB" else target
        return simplejpeg.encode_jpeg(
            np.ascontiguousarray(np.asarray(rgb_img)),
            quality=q,
            colorspace="RGB",
            colorsubsampling="420",
            fastdct=True,
        )
    buf = io.BytesIO()
    target.save(buf, format="JPEG", quality=q)
    return buf.getvalue()


def encode_bgra_frame(frame: Any, max_width: int = 960, quality: int = 60) -> bytes:
    """Encode a contiguous (H, W, 4) BGRA/BGRX numpy array to JPEG via SIMD simplejpeg when available."""
    q = max(20, min(95, int(quality)))
    h, w = int(frame.shape[0]), int(frame.shape[1])
    if max_width > 0 and w > max_width:
        img = Image.frombuffer("RGB", (w, h), frame, "raw", "BGRX")
        return encode_screen_frame(img, max_width=max_width, quality=q)
    if simplejpeg is not None and np is not None:
        arr = np.ascontiguousarray(frame)
        return simplejpeg.encode_jpeg(
            arr,
            quality=q,
            colorspace="BGRX",
            colorsubsampling="420",
            fastdct=True,
        )
    img = Image.frombuffer("RGB", (w, h), frame, "raw", "BGRX")
    return encode_screen_frame(img, max_width=max_width, quality=q)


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


def _grab_dxgi_frame(monitor_idx: int) -> tuple[str, Any]:
    if dxcam is None:
        return "error", None
    now = time.monotonic()
    if now < _DXGI_COOLDOWN_UNTIL.get(monitor_idx, 0.0):
        return "error", None
    with _DXGI_LOCK:
        try:
            cam = _DXGI_CAMS.get(monitor_idx)
            if cam is None:
                cam = dxcam.create(output_idx=monitor_idx, output_color="BGRA")
                _DXGI_CAMS[monitor_idx] = cam
            arr = cam.grab()
            if arr is None:
                return "unchanged", None
            return "ok", arr
        except Exception:
            old = _DXGI_CAMS.pop(monitor_idx, None)
            if old is not None:
                release = getattr(old, "release", None)
                if callable(release):
                    try:
                        release()
                    except Exception:
                        pass
            _DXGI_COOLDOWN_UNTIL[monitor_idx] = time.monotonic() + 5.0
            return "error", None


def _unchanged_payload(
    monitors_meta: list[dict[str, int]],
    cur_mon: dict[str, int],
    cursor: dict[str, Any],
) -> dict[str, Any]:
    return {
        "monitors": monitors_meta,
        "monitor": cur_mon,
        "cursor": cursor,
        "unchanged": True,
    }


def _is_same_frame(sig: int, effective_skip: bool, prev_state: dict[str, Any] | None) -> bool:
    return (
        effective_skip
        and prev_state is not None
        and bool(prev_state.get("has_frame"))
        and prev_state.get("hash") == sig
    )


def _record_frame_state(
    prev_state: dict[str, Any] | None,
    sig: int,
    cfg_key: tuple[int, int, int],
) -> None:
    if prev_state is not None:
        prev_state["hash"] = sig
        prev_state["has_frame"] = True
        prev_state["cfg"] = cfg_key


def capture_monitor_frame(
    monitor_idx: int = 0,
    max_width: int = 960,
    quality: int = 60,
    *,
    skip_if_unchanged: bool = False,
    prev_state: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    try:
        sct = _get_thread_mss()
        physical = sct.monitors[1:] if len(sct.monitors) > 1 else sct.monitors
        if not physical:
            return None
        safe_idx = max(0, min(len(physical) - 1, int(monitor_idx)))
        cfg_key = (safe_idx, int(max_width), int(quality))
        effective_skip = (
            skip_if_unchanged
            and prev_state is not None
            and bool(prev_state.get("has_frame"))
            and prev_state.get("cfg", cfg_key) == cfg_key
        )
        mon = physical[safe_idx]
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
        cursor = {"x": round(norm_cx, 4), "y": round(norm_cy, 4), "inside": inside}

        dxgi_status, dxgi_arr = _grab_dxgi_frame(safe_idx)
        if dxgi_status == "unchanged" and effective_skip:
            return _unchanged_payload(monitors_meta, cur_mon, cursor)

        if dxgi_status == "ok" and dxgi_arr is not None:
            sig = zlib.crc32(dxgi_arr)
            if _is_same_frame(sig, effective_skip, prev_state):
                return _unchanged_payload(monitors_meta, cur_mon, cursor)
            jpeg = encode_bgra_frame(dxgi_arr, max_width=max_width, quality=quality)
            _record_frame_state(prev_state, sig, cfg_key)
            return {
                "monitors": monitors_meta,
                "monitor": cur_mon,
                "cursor": cursor,
                "jpeg": jpeg,
                "unchanged": False,
            }

        shot = sct.grab(mon)
        raw_buf = shot.bgra if hasattr(shot, "bgra") else shot.rgb
        sig = zlib.crc32(raw_buf)
        if _is_same_frame(sig, effective_skip, prev_state):
            return _unchanged_payload(monitors_meta, cur_mon, cursor)

        if hasattr(shot, "bgra") and np is not None:
            arr = np.frombuffer(raw_buf, dtype=np.uint8).reshape((int(shot.size[1]), int(shot.size[0]), 4))
            jpeg = encode_bgra_frame(arr, max_width=max_width, quality=quality)
        elif hasattr(shot, "bgra"):
            img = Image.frombuffer("RGB", shot.size, raw_buf, "raw", "BGRX")
            jpeg = encode_screen_frame(img, max_width=max_width, quality=quality)
        else:
            img = Image.frombytes("RGB", shot.size, raw_buf)
            jpeg = encode_screen_frame(img, max_width=max_width, quality=quality)

        _record_frame_state(prev_state, sig, cfg_key)
        return {
            "monitors": monitors_meta,
            "monitor": cur_mon,
            "cursor": cursor,
            "jpeg": jpeg,
            "unchanged": False,
        }
    except Exception:
        _reset_thread_mss()
        return None
