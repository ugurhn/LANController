from __future__ import annotations

import ctypes
import locale


def detect_lang(locale_str: str | None = None) -> str:
    if locale_str is not None:
        low = locale_str.lower()
        return "tr" if low.startswith("tr") or "turkish" in low else "en"
    try:
        lang_id = ctypes.windll.kernel32.GetUserDefaultUILanguage()
        if (lang_id & 0x3FF) == 0x1F:
            return "tr"
    except Exception:
        pass
    try:
        loc = locale.getlocale()[0] or ""
        if loc.lower().startswith("tr") or "turkish" in loc.lower():
            return "tr"
    except Exception:
        pass
    return "en"


_STRINGS: dict[str, dict[str, str]] = {
    "tr": {
        "tray_pair": "Telefondan Bağlan (QR)",
        "tray_ext_guide": "Tarayıcı Eklentisi Rehberi",
        "tray_cf_start": "Cloudflare Tünelini Başlat",
        "tray_cf_stop": "Cloudflare Tünelini Durdur",
        "tray_cf_copy": "Cloudflare URL'sini Kopyala",
        "tray_revoke": "Onaylı Cihazları Sıfırla",
        "tray_devices": "Cihaz Yönetimi",
        "tray_mic_on": "Mikrofon Aktarımı: Açık (Kapat)",
        "tray_mic_off": "Mikrofon Aktarımı: Kapalı (Aç)",
        "tray_update": "Güncelle (GitHub)",
        "tray_reset": "PIN Sıfırla & Yeni QR",
        "tray_quit": "Çıkış",
        "qr_title": "iPhone ile Bağlan",
        "qr_hint": "QR okutun veya tarayıcıya adresi yazıp 6 haneli PIN'i girin; ardından Paylaş → Ana Ekrana Ekle yapın.",
    },
    "en": {
        "tray_pair": "Pair Phone (QR)",
        "tray_ext_guide": "Browser Extension Guide",
        "tray_cf_start": "Start Cloudflare Tunnel",
        "tray_cf_stop": "Stop Cloudflare Tunnel",
        "tray_cf_copy": "Copy Cloudflare URL",
        "tray_revoke": "Revoke Approved Devices",
        "tray_devices": "Manage Devices",
        "tray_mic_on": "PC Mic Stream: ON (Turn Off)",
        "tray_mic_off": "PC Mic Stream: OFF (Turn On)",
        "tray_update": "Check for Updates (GitHub)",
        "tray_reset": "Reset PIN & New QR",
        "tray_quit": "Quit",
        "qr_title": "Connect with iPhone",
        "qr_hint": "Scan the QR code or open the address in Safari and enter the 6-digit PIN, then tap Share → Add to Home Screen.",
    },
}


def tr_text(key: str, lang: str | None = None) -> str:
    resolved = lang or detect_lang()
    table = _STRINGS.get(resolved, _STRINGS["en"])
    return table.get(key, _STRINGS["en"].get(key, key))
