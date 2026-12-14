from __future__ import annotations

import base64
import html as html_lib
import subprocess
import tempfile
from pathlib import Path
import webbrowser
from typing import Any
from PIL import Image, ImageDraw
import pystray
from server.config import ServerConfig, revoke_all_devices, rotate_device_token, set_mic_stream_enabled, set_tunnel_enabled
from server.i18n import detect_lang, tr_text
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def create_tray_icon_image() -> Image.Image:
    img = Image.new("RGBA", (64, 64), (12, 12, 13, 255))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([6, 6, 58, 58], radius=14, outline=(225, 29, 72, 255), width=4)
    draw.polygon([(26, 20), (46, 32), (26, 44)], fill=(225, 29, 72, 255))
    return img


def render_pairing_html(
    cfg: ServerConfig,
    extension_connected: bool | None = None,
    tunnel_snapshot: dict[str, Any] | None = None,
    pending: list[dict[str, Any]] | None = None,
) -> str:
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

    t_snap = tunnel_snapshot or {"status": "stopped", "publicUrl": None, "error": None}
    pub_url = t_snap.get("publicUrl")
    full_tunnel_url = f"{pub_url}/?token={cfg.device_token}" if pub_url else ""

    cf_title = "Cloudflare Tüneli (İsteğe Bağlı Uzaktan Erişim)" if lang == "tr" else "Cloudflare Tunnel (Optional Remote Access)"
    cf_toggle_label = (
        ("Tüneli Durdur" if lang == "tr" else "Stop Tunnel")
        if t_snap.get("status") in ("running", "starting", "downloading")
        else ("Tüneli Başlat" if lang == "tr" else "Start Tunnel")
    )
    cf_copy_label = "Cloudflare URL'sini Kopyala" if lang == "tr" else "Copy Cloudflare URL"
    cf_copied = "Kopyalandı!" if lang == "tr" else "Copied!"

    mic_title = "PC Mikrofon Aktarımı (Yalnızca PC Kontrolü)" if lang == "tr" else "PC Microphone Stream (PC-Controlled Only)"
    mic_on_txt = "Mikrofon Açık — Telefona Aktarılıyor (Kapat)" if lang == "tr" else "Mic ON — Streaming to Phone (Turn Off)"
    mic_off_txt = "Mikrofon Kapalı (Başlatmak İçin Tıkla)" if lang == "tr" else "Mic OFF (Click to Enable)"
    mic_hint = "Güvenlik için varsayılan kapalıdır; telefon mikrofonu tek başına açamaz." if lang == "tr" else "OFF by default for privacy; phone cannot enable this remotely."

    dev_title = "Cihaz Yönetimi & İzinler" if lang == "tr" else "Device Management & Permissions"
    clear_all_txt = "Tümünü Temizle" if lang == "tr" else "Clear All"
    allow_txt = "İzin Ver" if lang == "tr" else "Allow"
    deny_txt = "Reddet" if lang == "tr" else "Deny"
    revoke_txt = "Kaldır" if lang == "tr" else "Remove"
    kick_txt = "Kes" if lang == "tr" else "Kick"
    block_txt = "Engelle" if lang == "tr" else "Block"
    unblock_txt = "Engeli Aç" if lang == "tr" else "Unblock"
    online_txt = "Çevrimiçi" if lang == "tr" else "Online"
    offline_txt = "Çevrimdışı" if lang == "tr" else "Offline"
    perm_input_txt = "Mouse/Klavye" if lang == "tr" else "Input"
    perm_screen_txt = "Ekran" if lang == "tr" else "Screen"
    perm_audio_txt = "Ses" if lang == "tr" else "Audio"
    no_dev_txt = "Henüz onaylı veya bekleyen cihaz yok." if lang == "tr" else "No pending or approved devices yet."

    pending_items = pending or []
    pending_html = "".join(
        f'<div class="dev-row"><span><b>{html_lib.escape(str(r.get("deviceName", "Phone")))}</b> · {html_lib.escape(str(r.get("via", "")))} ({html_lib.escape(str(r.get("ip", "")))})</span>'
        f'<div class="row-actions"><button class="ok" onclick="decide(\'{r["requestId"]}\', true)">{allow_txt}</button>'
        f'<button class="sec" onclick="decide(\'{r["requestId"]}\', false)">{deny_txt}</button></div></div>'
        for r in pending_items
    )

    return f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><title>LANController QR Pair</title>
<style>body{{background:#000;color:#f8fafc;font-family:Inter,system-ui,sans-serif;max-width:920px;margin:28px auto;padding:20px;display:flex;flex-direction:column;gap:18px}}
.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px}}
.card{{background:#0c0c0d;border:1px solid #27272a;border-radius:18px;padding:22px;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center}}
img.qr{{background:#fff;padding:12px;border-radius:14px;width:210px;height:210px}}
.pin{{font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;background:#181818;padding:10px 20px;border-radius:12px;color:#e11d48}}
code,input.url-box{{background:#181818;padding:10px 12px;border-radius:10px;color:#94a3b8;font-size:12px;border:1px solid #27272a;width:100%;box-sizing:border-box;text-align:center}}
button{{background:#e11d48;color:#fff;border:none;padding:9px 13px;border-radius:10px;cursor:pointer;font-weight:600;font-size:12px}}
button.sec{{background:#27272a;color:#e2e8f0}}
button.ok{{background:#16a34a}}
button.perm-on{{background:#14532d;color:#86efac;border:1px solid #166534}}
button.perm-off{{background:#18181b;color:#71717a;border:1px solid #27272a}}
.row-actions{{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}}
.dev-list{{width:100%;display:flex;flex-direction:column;gap:10px}}
.dev-row{{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;background:#181818;padding:12px;border-radius:12px;font-size:12px;text-align:left}}
.dot{{display:inline-block;width:8px;height:8px;border-radius:999px;margin-right:6px}}
.dot.on{{background:#22c55e}}
.dot.off{{background:#71717a}}</style></head>
<body>
<div class="grid">
  <div class="card">
    <h2 style="margin:0">{tr_text("qr_title", lang)}</h2>
    {status_line}
    <img class="qr" src="data:image/png;base64,{b64}" alt="QR Pairing Code"/>
    <div class="pin">{cfg.device_token}</div>
    <code>http://{ip}:{cfg.port}</code>
    <p style="font-size:12px;color:#94a3b8;margin:0">{tr_text("qr_hint", lang)}</p>
  </div>
  <div class="card">
    <h2 style="margin:0">{cf_title}</h2>
    <p id="cfStatus" style="margin:0;font-size:13px;color:#94a3b8">{t_snap.get("status")}</p>
    <img id="cfQr" class="qr" src="/api/pair/qr?target=tunnel" style="display:{'block' if pub_url else 'none'}" alt="Cloudflare QR"/>
    <input id="cfUrlBox" class="url-box" readonly value="{html_lib.escape(full_tunnel_url)}" onclick="this.select()" style="display:{'block' if pub_url else 'none'}"/>
    <div class="row-actions">
      <button id="cfToggleBtn" onclick="toggleTunnel()">{cf_toggle_label}</button>
      <button id="cfCopyBtn" class="sec" onclick="copyTunnelUrl()" style="display:{'inline-block' if pub_url else 'none'}">{cf_copy_label}</button>
    </div>
    <hr style="width:100%;border:0;border-top:1px solid #27272a;margin:6px 0"/>
    <h3 style="margin:0;font-size:14px">{mic_title}</h3>
    <button id="micBtn" class="{'ok' if cfg.mic_stream_enabled else 'sec'}" onclick="toggleMic()">{mic_on_txt if cfg.mic_stream_enabled else mic_off_txt}</button>
    <p style="font-size:11px;color:#71717a;margin:0">{mic_hint}</p>
  </div>
</div>
<div id="devices" class="card" style="align-items:stretch;text-align:left">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
    <h3 style="margin:0">{dev_title} <span id="liveCount" style="color:#94a3b8;font-size:12px"></span></h3>
    <button class="sec" onclick="clearAllDevices()">{clear_all_txt}</button>
  </div>
  <div id="devList" class="dev-list">{pending_html or f'<span style="font-size:12px;color:#71717a">{no_dev_txt}</span>'}</div>
</div>
<script>
async function toggleTunnel(){{
  await fetch('/api/tunnel/toggle',{{method:'POST'}});
  refreshPairState();
}}
async function toggleMic(){{
  const r=await fetch('/api/audio/mic-toggle',{{method:'POST'}});
  if(r.ok){{
    const d=await r.json();
    const b=document.getElementById('micBtn');
    b.className=d.micEnabled?'ok':'sec';
    b.textContent=d.micEnabled?{mic_on_txt!r}:{mic_off_txt!r};
  }}
}}
async function copyTunnelUrl(){{
  const btn=document.getElementById('cfCopyBtn');
  const res=await fetch('/api/tunnel/copy',{{method:'POST'}});
  const d=await res.json();
  if(d.ok){{btn.textContent={cf_copied!r};btn.className='ok';setTimeout(()=>{{btn.textContent={cf_copy_label!r};btn.className='sec';}},2000);}}
}}
async function decide(rid,allow){{
  await fetch('/api/devices/pending/'+rid+'/'+(allow?'approve':'deny'),{{method:'POST'}});
  refreshPairState();
}}
async function patchDev(did,body){{
  await fetch('/api/devices/'+encodeURIComponent(did),{{method:'PATCH',headers:{{'Content-Type':'application/json'}},body:JSON.stringify(body)}});
  refreshPairState();
}}
async function kickDev(did){{
  await fetch('/api/devices/'+encodeURIComponent(did)+'/disconnect',{{method:'POST'}});
  refreshPairState();
}}
async function revokeDev(did){{
  await fetch('/api/devices/'+encodeURIComponent(did),{{method:'DELETE'}});
  refreshPairState();
}}
async function clearAllDevices(){{
  await fetch('/api/devices/all',{{method:'DELETE'}});
  refreshPairState();
}}
async function refreshPairState(){{
  try{{
    const [tr,dr]=await Promise.all([fetch('/api/tunnel/status'),fetch('/api/devices')]);
    if(tr.ok){{
      const ts=await tr.json();
      document.getElementById('cfStatus').textContent=ts.error?(ts.status+' · '+ts.error):ts.status;
      const active=['running','starting','downloading'].includes(ts.status);
      document.getElementById('cfToggleBtn').textContent=active?{'Tüneli Durdur' if lang=='tr' else 'Stop Tunnel'!r}:{'Tüneli Başlat' if lang=='tr' else 'Start Tunnel'!r};
      const mb=document.getElementById('micBtn');
      mb.className=ts.micEnabled?'ok':'sec';
      mb.textContent=ts.micEnabled?{mic_on_txt!r}:{mic_off_txt!r};
      const qr=document.getElementById('cfQr'),box=document.getElementById('cfUrlBox'),cp=document.getElementById('cfCopyBtn');
      if(ts.qrUrl){{qr.style.display='block';qr.src='/api/pair/qr?target=tunnel&t='+Date.now();box.style.display='block';box.value=ts.qrUrl;cp.style.display='inline-block';}}
      else{{qr.style.display='none';box.style.display='none';cp.style.display='none';}}
    }}
    if(dr.ok){{
      const ds=await dr.json();
      document.getElementById('liveCount').textContent='('+(ds.liveClients||0)+' active)';
      const box=document.getElementById('devList');
      const items=[];
      for(const p of (ds.pending||[])){{
        items.push(`<div class="dev-row"><span><b>${{p.deviceName}}</b> · ${{p.via}} (${{p.ip}})</span><div class="row-actions"><button class="ok" onclick="decide('${{p.requestId}}',true)">{allow_txt}</button><button class="sec" onclick="decide('${{p.requestId}}',false)">{deny_txt}</button></div></div>`);
      }}
      for(const a of (ds.approved||[])){{
        const pm=a.permissions||{{input:true,screen:true,audio:true}};
        const st=a.online?`<span class="dot on"></span>{online_txt}`:`<span class="dot off"></span>{offline_txt}`;
        const blkBadge=a.blocked?' <b style="color:#fb7185">[BLOCKED]</b>':'';
        items.push(`<div class="dev-row">
          <div><div>${{st}} · <b>${{a.name}}</b>${{blkBadge}}</div><div style="color:#71717a;margin-top:2px">${{a.via}} · ${{a.ip}} · ${{a.deviceId.slice(0,12)}}</div></div>
          <div class="row-actions">
            <button class="${{pm.input?'perm-on':'perm-off'}}" onclick="patchDev('${{a.deviceId}}',{{permissions:{{input:!${{!!pm.input}}}}}})">{perm_input_txt}</button>
            <button class="${{pm.screen?'perm-on':'perm-off'}}" onclick="patchDev('${{a.deviceId}}',{{permissions:{{screen:!${{!!pm.screen}}}}}})">{perm_screen_txt}</button>
            <button class="${{pm.audio?'perm-on':'perm-off'}}" onclick="patchDev('${{a.deviceId}}',{{permissions:{{audio:!${{!!pm.audio}}}}}})">{perm_audio_txt}</button>
            ${{a.online?`<button class="sec" onclick="kickDev('${{a.deviceId}}')">{kick_txt}</button>`:''}}
            <button class="sec" onclick="patchDev('${{a.deviceId}}',{{blocked:!${{!!a.blocked}}}})">${{a.blocked?{unblock_txt!r}:{block_txt!r}}}</button>
            <button onclick="revokeDev('${{a.deviceId}}')">{revoke_txt}</button>
          </div>
        </div>`);
      }}
      box.innerHTML=items.length?items.join(''):'<span style="font-size:12px;color:#71717a">{no_dev_txt}</span>';
    }}
  }}catch(_){{}}
}}
setInterval(refreshPairState,2500);
refreshPairState();
</script>
</body></html>"""


def open_pairing_qr_page(cfg: ServerConfig) -> None:
    webbrowser.open(f"http://127.0.0.1:{cfg.port}/pair")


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


def start_tray(cfg: ServerConfig, on_quit, tunnel_manager=None) -> pystray.Icon:
    lang = detect_lang()

    def _open_qr(_icon, _item):
        open_pairing_qr_page(cfg)

    def _open_devices(_icon, _item):
        webbrowser.open(f"http://127.0.0.1:{cfg.port}/pair#devices")

    def _open_ext_guide(_icon, _item):
        open_extension_guide_page(cfg)

    def _toggle_mic(_icon, _item):
        set_mic_stream_enabled(cfg, not cfg.mic_stream_enabled)

    def _toggle_tunnel(_icon, _item):
        if tunnel_manager is None:
            return
        snap = tunnel_manager.snapshot()
        if snap["status"] in ("running", "starting", "downloading"):
            tunnel_manager.stop()
            set_tunnel_enabled(cfg, False)
        else:
            set_tunnel_enabled(cfg, True)
            tunnel_manager.start(local_port=cfg.port, auto_download=True)

    def _copy_tunnel_url(_icon, _item):
        if tunnel_manager is None:
            return
        from server.win32_input import set_clipboard_text

        pub = tunnel_manager.snapshot().get("publicUrl")
        if pub:
            set_clipboard_text(f"{pub}/?token={cfg.device_token}")
            return
        set_tunnel_enabled(cfg, True)
        tunnel_manager.start(
            local_port=cfg.port,
            auto_download=True,
            on_ready=lambda url: set_clipboard_text(f"{url}/?token={cfg.device_token}"),
        )
        open_pairing_qr_page(cfg)

    def _revoke_all(_icon, _item):
        revoke_all_devices(cfg)
        new_cfg = rotate_device_token()
        cfg.device_token = new_cfg.device_token
        open_pairing_qr_page(cfg)

    def _rotate(_icon, _item):
        new_cfg = rotate_device_token()
        cfg.device_token = new_cfg.device_token
        open_pairing_qr_page(cfg)

    def _update(_icon, _item):
        cmd = "irm ('https://raw.githubusercontent.com/ugurhn/LANController/main/scripts/bootstrap.ps1?t=' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) | iex"
        subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd])

    def _quit(icon, _item):
        if tunnel_manager is not None:
            tunnel_manager.stop()
        icon.stop()
        on_quit()

    def _tunnel_label(_item):
        if tunnel_manager is not None and tunnel_manager.snapshot()["status"] in ("running", "starting", "downloading"):
            return tr_text("tray_cf_stop", lang)
        return tr_text("tray_cf_start", lang)

    def _mic_label(_item):
        return tr_text("tray_mic_on", lang) if cfg.mic_stream_enabled else tr_text("tray_mic_off", lang)

    menu = pystray.Menu(
        pystray.MenuItem(tr_text("tray_pair", lang), _open_qr, default=True),
        pystray.MenuItem(tr_text("tray_devices", lang), _open_devices),
        pystray.MenuItem(_tunnel_label, _toggle_tunnel),
        pystray.MenuItem(tr_text("tray_cf_copy", lang), _copy_tunnel_url),
        pystray.MenuItem(_mic_label, _toggle_mic),
        pystray.MenuItem(tr_text("tray_ext_guide", lang), _open_ext_guide),
        pystray.MenuItem(tr_text("tray_revoke", lang), _revoke_all),
        pystray.MenuItem(tr_text("tray_reset", lang), _rotate),
        pystray.MenuItem(tr_text("tray_update", lang), _update),
        pystray.MenuItem(tr_text("tray_quit", lang), _quit),
    )
    return pystray.Icon("LANController", create_tray_icon_image(), "LANController", menu)
