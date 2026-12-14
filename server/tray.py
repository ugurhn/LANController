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
        guide_link = (
            ""
            if extension_connected
            else (
                f' &mdash; <a href="/extension-guide" style="color:#fb7185;text-decoration:underline">'
                + ("Eklenti Kurulum Rehberini Aç" if lang == "tr" else "Open Extension Setup Guide")
                + "</a>"
            )
        )
        status_line = f'<p style="color:{color};font-size:13px;margin:0">{ext_txt}{guide_link}</p>'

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


def render_extension_guide_html(extension_connected: bool | None = None, api_base: str = "") -> str:
    lang = detect_lang()
    ext_dist = (Path(__file__).resolve().parents[1] / "extension" / "dist").resolve()
    title = "Opera GX Eklenti Kurulumu (3 Adım)" if lang == "tr" else "Opera GX Extension Setup (3 Steps)"
    steps = (
        [
            "<code>opera://extensions</code> sekmesinde sağ üstten <b>Geliştirici Modu (Developer Mode)</b> anahtarını açın (henüz açılmadıysa aşağıdaki <b>Opera Extensions'ı Aç</b> butonuna basın).",
            "Sol üstten <b>Paketlenmemiş öğe yükle (Load unpacked)</b> butonuna tıklayın.",
            "Açılan klasör penceresinde adres çubuğuna <b>Ctrl + V</b> ile aşağıdaki yolu yapıştırıp <b>Klasör Seç</b> deyin.",
        ]
        if lang == "tr"
        else [
            "On the <code>opera://extensions</code> tab, turn ON <b>Developer mode</b> (top right). If it is not open yet, click <b>Open Opera Extensions</b> below.",
            "Click <b>Load unpacked</b> (top left).",
            "Paste the copied folder path below into the folder dialog with <b>Ctrl + V</b> and click <b>Select Folder</b>.",
        ]
    )
    copy_btn = "Yolu Kopyala" if lang == "tr" else "Copy Path"
    copied_txt = "Panoya Kopyalandı!" if lang == "tr" else "Copied to Clipboard!"
    select_fallback = "Seçildi — Ctrl+C basın" if lang == "tr" else "Selected — Press Ctrl+C"
    open_ext_btn = "Opera Extensions'ı Aç (Ctrl+Shift+E)" if lang == "tr" else "Open Opera Extensions (Ctrl+Shift+E)"
    open_ext_ok = "opera://extensions açıldı!" if lang == "tr" else "Opened opera://extensions!"
    open_ext_hint = "Opera GX'te Ctrl+Shift+E tuşlarına basın" if lang == "tr" else "Focus Opera GX and press Ctrl+Shift+E"
    connected_txt = "Opera GX eklentisi bağlandı! Artık telefonunuzdan kontrol edebilirsiniz." if lang == "tr" else "Opera GX extension connected! Ready for phone control."
    waiting_txt = "Opera GX eklentisi bekleniyor..." if lang == "tr" else "Waiting for Opera GX extension..."
    pair_link_txt = "QR / PIN Ekranını Aç" if lang == "tr" else "Open QR / PIN Screen"
    init_badge_cls = "badge ok" if extension_connected else "badge wait"
    init_badge_txt = connected_txt if extension_connected else waiting_txt
    escaped_path = str(ext_dist).replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")
    return f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><title>{title}</title>
<style>body{{background:#000;color:#f8fafc;font-family:Inter,system-ui,sans-serif;max-width:720px;margin:40px auto;padding:24px;line-height:1.6}}
.card{{background:#0c0c0d;border:1px solid #27272a;border-radius:16px;padding:24px}}
h1{{color:#e11d48;margin-top:0;font-size:22px}}
ol{{padding-left:20px}} li{{margin:14px 0}}
.badge{{padding:10px 14px;border-radius:10px;font-size:13px;font-weight:600;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:12px}}
.badge.wait{{background:#18181b;border:1px solid #3f3f46;color:#fb7185}}
.badge.ok{{background:#052e16;border:1px solid #166534;color:#4ade80}}
.badge a{{color:#f8fafc;font-size:12px;text-decoration:underline}}
.path-box{{display:flex;gap:10px;align-items:center;background:#181818;padding:10px 12px;border-radius:12px;margin-top:16px;border:1px solid #27272a}}
.path-box input{{flex:1;background:transparent;border:none;outline:none;color:#fb7185;font-family:monospace;font-size:13px;min-width:0}}
.actions{{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}}
button{{background:#e11d48;color:#fff;border:none;padding:10px 16px;border-radius:10px;cursor:pointer;font-weight:600;font-size:13px}}
button.secondary{{background:#27272a;color:#e2e8f0}}
button.done{{background:#16a34a}}</style></head>
<body><div class="card"><h1>{title}</h1>
<div id="extBadge" class="{init_badge_cls}"><span id="extText">{init_badge_txt}</span><a href="/pair">{pair_link_txt}</a></div>
<ol>{"".join(f"<li>{s}</li>" for s in steps)}</ol>
<div class="path-box"><input id="p" type="text" readonly value="{escaped_path}" onclick="this.select()"/>
<button id="copyBtn" onclick="copyPath()">{copy_btn}</button></div>
<div class="actions"><button id="openBtn" class="secondary" onclick="openExts()">{open_ext_btn}</button></div>
</div>
<script>
const API_BASE = {api_base!r};
function selectPath() {{
  const inp = document.getElementById("p");
  inp.focus();
  inp.select();
}}
async function copyPath() {{
  const btn = document.getElementById("copyBtn");
  selectPath();
  try {{
    const res = await fetch(API_BASE + "/api/extension/copy-path", {{ method: "POST" }});
    if (res.ok) {{
      btn.textContent = {copied_txt!r};
      btn.className = "done";
      return;
    }}
  }} catch (_) {{}}
  btn.textContent = {select_fallback!r};
}}
async function openExts() {{
  const btn = document.getElementById("openBtn");
  try {{
    const res = await fetch(API_BASE + "/api/extension/open-extensions", {{ method: "POST" }});
    const data = await res.json();
    if (data && data.ok) {{
      btn.textContent = {open_ext_ok!r};
      btn.className = "secondary done";
      return;
    }}
  }} catch (_) {{}}
  btn.textContent = {open_ext_hint!r};
}}
if (!API_BASE) {{
  setInterval(async () => {{
    try {{
      const res = await fetch("/api/health");
      if (!res.ok) return;
      const d = await res.json();
      const b = document.getElementById("extBadge");
      const t = document.getElementById("extText");
      if (d.extensionConnected) {{
        b.className = "badge ok";
        t.textContent = {connected_txt!r};
      }} else {{
        b.className = "badge wait";
        t.textContent = {waiting_txt!r};
      }}
    }} catch (_) {{}}
  }}, 2000);
}}
</script></body></html>"""


def open_extension_guide_page(cfg: ServerConfig | None = None) -> None:
    if cfg is not None:
        webbrowser.open(f"http://127.0.0.1:{cfg.port}/extension-guide")
        return
    html = render_extension_guide_html(api_base="http://127.0.0.1:8765")
    out = Path(tempfile.gettempdir()) / "lancontroller-ext-guide.html"
    out.write_text(html, encoding="utf-8")
    webbrowser.open(out.as_uri())


def start_tray(cfg: ServerConfig, on_quit) -> pystray.Icon:
    lang = detect_lang()

    def _open_qr(_icon, _item):
        open_pairing_qr_page(cfg)

    def _open_ext_guide(_icon, _item):
        open_extension_guide_page(cfg)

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
