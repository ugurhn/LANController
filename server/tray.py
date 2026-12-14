from __future__ import annotations

import base64
import tempfile
import webbrowser
from pathlib import Path
from PIL import Image, ImageDraw
import pystray
from server.config import ServerConfig, rotate_device_token
from server.i18n import detect_lang, tr_text
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def create_tray_icon_image() -> Image.Image:
    img = Image.new("RGBA", (64, 64), (12, 12, 13, 255))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([6, 6, 58, 58], radius=14, outline=(225, 29, 72, 255), width=4)
    draw.polygon([(26, 20), (46, 32), (26, 44)], fill=(225, 29, 72, 255))
    return img


def open_pairing_qr_page(cfg: ServerConfig) -> None:
    lang = detect_lang()
    ip = get_lan_ip()
    url = build_pairing_url(ip, cfg.port, cfg.device_token)
    b64 = base64.b64encode(generate_qr_png_bytes(url)).decode("ascii")
    html = f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><title>LANController QR Pair</title>
<style>body{{background:#000;color:#f8fafc;font-family:Inter,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;gap:14px}}
img{{background:#fff;padding:16px;border-radius:16px;width:260px;height:260px}}
.pin{{font-family:monospace;font-size:36px;font-weight:700;letter-spacing:8px;background:#181818;padding:12px 24px;border-radius:14px;color:#e11d48}}
code{{background:#181818;padding:10px 14px;border-radius:10px;color:#94a3b8;font-size:13px}}</style></head>
<body><h2>{tr_text("qr_title", lang)}</h2>
<img src="data:image/png;base64,{b64}" alt="QR Pairing Code"/>
<div class="pin">{cfg.device_token}</div>
<code>http://{ip}:{cfg.port}</code>
<p>{tr_text("qr_hint", lang)}</p>
</body></html>"""
    out = Path(tempfile.gettempdir()) / "lancontroller-pair.html"
    out.write_text(html, encoding="utf-8")
    webbrowser.open(out.as_uri())


def start_tray(cfg: ServerConfig, on_quit) -> pystray.Icon:
    lang = detect_lang()

    def _open_qr(_icon, _item):
        open_pairing_qr_page(cfg)

    def _rotate(_icon, _item):
        new_cfg = rotate_device_token()
        cfg.device_token = new_cfg.device_token
        open_pairing_qr_page(cfg)

    def _quit(icon, _item):
        icon.stop()
        on_quit()

    menu = pystray.Menu(
        pystray.MenuItem(tr_text("tray_pair", lang), _open_qr, default=True),
        pystray.MenuItem(tr_text("tray_reset", lang), _rotate),
        pystray.MenuItem(tr_text("tray_quit", lang), _quit),
    )
    return pystray.Icon("LANController", create_tray_icon_image(), "LANController", menu)
