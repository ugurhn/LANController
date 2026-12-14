from __future__ import annotations

import io
from typing import Any
import mss
from PIL import Image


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
    target.save(buf, format="JPEG", quality=max(20, min(90, int(quality))))
    return buf.getvalue()


def capture_monitor_frame(monitor_idx: int = 0, max_width: int = 960, quality: int = 60) -> dict[str, Any] | None:
    with mss.mss() as sct:
        # monitors[0] is virtual all-screens; monitors[1..] are individual physical displays
        physical = sct.monitors[1:] if len(sct.monitors) > 1 else sct.monitors
        if not physical:
            return None
        safe_idx = max(0, min(len(physical) - 1, int(monitor_idx)))
        mon = physical[safe_idx]
        shot = sct.grab(mon)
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
        return {
            "monitors": monitors_meta,
            "monitor": monitors_meta[safe_idx],
            "jpeg": encode_screen_frame(img, max_width=max_width, quality=quality),
        }
