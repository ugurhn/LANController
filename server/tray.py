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


def render_pairing_html(cfg: ServerConfig, extension_connected: bool | None = None) -> str:
    lang = detect_lang()
    ip = get_lan_ip()
    url = build_pairing_url(ip, cfg.port, cfg.device_token)
    b64 = base64.b64encode(generate_qr_png_bytes(url)).decode("ascii")
    status_line = ""
    if extension_connected is not None:
        ext_txt = (
            ("Opera GX eklentisi bağlı" if lang == "tr" else "Opera GX extension connected")
            if extension_connected
            else ("Opera GX eklentisi henüz bağlı değil" if lang == "tr" else "Opera GX extension not connected yet")
        )
        color = "#22c55e" if extension_connected else "#fb7185"
        status_line = f'<p style="color:{color};font-size:13px;margin:0">{ext_txt}</p>'

    return f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><title>LANController QR Pair</title>
<style>body{{background:#000;color:#f8fafc;font-family:Inter,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;gap:14px;text-align:center;padding:24px}}
img{{background:#fff;padding:16px;border-radius:16px;width:260px;height:260px}}
.pin{{font-family:monospace;font-size:36px;font-weight:700;letter-spacing:8px;background:#181818;padding:12px 24px;border-radius:14px;color:#e11d48}}
code{{background:#181818;padding:10px 14px;border-radius:10px;color:#94a3b8;font-size:13px}}</style></head>
<body><h2>{tr_text("qr_title", lang)}</h2>
{status_line}
<img src="data:image/png;base64,{b64}" alt="QR Pairing Code"/>
<div class="pin">{cfg.device_token}</div>
<code>http://{ip}:{cfg.port}</code>
<p>{tr_text("qr_hint", lang)}</p>
</body></html>"""


def open_pairing_qr_page(cfg: ServerConfig) -> None:
    out = Path(tempfile.gettempdir()) / "lancontroller-pair.html"
    out.write_text(render_pairing_html(cfg), encoding="utf-8")
    webbrowser.open(out.as_uri())


def open_extension_guide_page() -> None:
    lang = detect_lang()
    ext_dist = (Path(__file__).resolve().parents[1] / "extension" / "dist").resolve()
    title = "Opera GX Eklenti Kurulumu (3 Adım)" if lang == "tr" else "Opera GX Extension Setup (3 Steps)"
    steps = (
        [
            "Opera GX'te <code>opera://extensions</code> sekmesini açın (veya açılan sekmeye geçin) ve sağ üstten <b>Geliştirici Modu (Developer Mode)</b> anahtarını açın.",
            "Sol üstten <b>Paketlenmemiş öğe yükle (Load unpacked)</b> butonuna tıklayın.",
            "Açılan klasör penceresinde adres çubuğuna <b>Ctrl + V</b> ile aşağıdaki yolu yapıştırıp <b>Klasör Seç</b> deyin.",
        ]
        if lang == "tr"
        else [
            "Switch to the <code>opera://extensions</code> tab and turn ON <b>Developer mode</b> (top right).",
            "Click <b>Load unpacked</b> (top left).",
            "Paste the copied folder path below with <b>Ctrl + V</b> and click <b>Select Folder</b>.",
        ]
    )
    copy_btn = "Yolu Kopyala" if lang == "tr" else "Copy Path"
    copied_txt = "Kopyalandı!" if lang == "tr" else "Copied!"
    html = f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><title>{title}</title>
<style>body{{background:#000;color:#f8fafc;font-family:Inter,system-ui,sans-serif;max-width:680px;margin:48px auto;padding:24px;line-height:1.6}}
.card{{background:#0c0c0d;border:1px solid #27272a;border-radius:16px;padding:24px}}
h1{{color:#e11d48;margin-top:0}}
ol{{padding-left:20px}} li{{margin:14px 0}}
.path-box{{display:flex;gap:10px;align-items:center;background:#181818;padding:12px 14px;border-radius:12px;margin-top:16px}}
.path-box code{{flex:1;color:#fb7185;word-break:break-all;font-size:13px}}
button{{background:#e11d48;color:#fff;border:none;padding:10px 16px;border-radius:10px;cursor:pointer;font-weight:600}}</style></head>
<body><div class="card"><h1>{title}</h1>
<ol>{"".join(f"<li>{s}</li>" for s in steps)}</ol>
<div class="path-box"><code id="p">{ext_dist}</code>
<button onclick="navigator.clipboard.writeText(document.getElementById('p').textContent);this.textContent='{copied_txt}'">{copy_btn}</button></div>
</div></body></html>"""
    out = Path(tempfile.gettempdir()) / "lancontroller-ext-guide.html"
    out.write_text(html, encoding="utf-8")
    webbrowser.open(out.as_uri())


def start_tray(cfg: ServerConfig, on_quit) -> pystray.Icon:
    lang = detect_lang()

    def _open_qr(_icon, _item):
        open_pairing_qr_page(cfg)

    def _open_ext_guide(_icon, _item):
        open_extension_guide_page()

    def _rotate(_icon, _item):
        new_cfg = rotate_device_token()
        cfg.device_token = new_cfg.device_token
        open_pairing_qr_page(cfg)

    def _quit(icon, _item):
        icon.stop()
        on_quit()

    menu = pystray.Menu(
        pystray.MenuItem(tr_text("tray_pair", lang), _open_qr, default=True),
        pystray.MenuItem(tr_text("tray_ext_guide", lang), _open_ext_guide),
        pystray.MenuItem(tr_text("tray_reset", lang), _rotate),
        pystray.MenuItem(tr_text("tray_quit", lang), _quit),
    )
    return pystray.Icon("LANController", create_tray_icon_image(), "LANController", menu)
