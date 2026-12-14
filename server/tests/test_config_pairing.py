from pathlib import Path
from server.config import ServerConfig, load_or_create_config, rotate_device_token
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def test_load_or_create_config_persists_tokens(tmp_path: Path):
    cfg_path = tmp_path / "config.json"
    cfg1 = load_or_create_config(cfg_path)
    assert isinstance(cfg1, ServerConfig)
    assert len(cfg1.device_token) >= 24
    assert len(cfg1.extension_secret) >= 24
    assert cfg1.port == 8765

    cfg2 = load_or_create_config(cfg_path)
    assert cfg2.device_token == cfg1.device_token
    assert cfg2.extension_secret == cfg1.extension_secret

    cfg3 = rotate_device_token(cfg_path)
    assert cfg3.device_token != cfg1.device_token
    assert cfg3.extension_secret == cfg1.extension_secret


def test_pairing_url_and_qr_png():
    url = build_pairing_url("192.168.1.42", 8765, "tok123")
    assert url == "http://192.168.1.42:8765/?token=tok123"
    png = generate_qr_png_bytes(url)
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    ip = get_lan_ip()
    assert isinstance(ip, str) and len(ip) >= 7
