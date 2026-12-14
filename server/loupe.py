from __future__ import annotations

import io
import mss
from PIL import Image, ImageDraw


def encode_loupe_jpeg(image: Image.Image, center_x: int, center_y: int, size: int = 300) -> bytes:
    half = size // 2
    left = max(0, min(image.width - size, center_x - half))
    top = max(0, min(image.height - size, center_y - half))
    crop = image.crop((left, top, min(image.width, left + size), min(image.height, top + size)))
    draw = ImageDraw.Draw(crop)
    cx = center_x - left
    cy = center_y - top
    draw.line([(cx - 10, cy), (cx + 10, cy)], fill=(225, 29, 72), width=2)
    draw.line([(cx, cy - 10), (cx, cy + 10)], fill=(225, 29, 72), width=2)
    buf = io.BytesIO()
    crop.save(buf, format="JPEG", quality=72)
    return buf.getvalue()


def capture_cursor_loupe(cursor_x: int, cursor_y: int, size: int = 300) -> bytes | None:
    half = size // 2
    with mss.mss() as sct:
        vscreen = sct.monitors[0]
        left = max(vscreen["left"], cursor_x - half)
        top = max(vscreen["top"], cursor_y - half)
        width = min(size, vscreen["left"] + vscreen["width"] - left)
        height = min(size, vscreen["top"] + vscreen["height"] - top)
        if width <= 0 or height <= 0:
            return None
        shot = sct.grab({"left": left, "top": top, "width": width, "height": height})
        img = Image.frombytes("RGB", shot.size, shot.rgb)
        return encode_loupe_jpeg(img, cursor_x - left, cursor_y - top, size=min(width, height))
