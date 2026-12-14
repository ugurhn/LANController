from pathlib import Path
from fastapi.testclient import TestClient
from server.app import create_app
from server.config import ServerConfig


def test_serves_built_pwa_assets():
    static_dir = Path(__file__).resolve().parents[1] / "static"
    app = create_app(ServerConfig(), static_dir=static_dir)
    client = TestClient(app)

    index_res = client.get("/")
    assert index_res.status_code == 200
    assert "LANController" in index_res.text
    assert "no-store" in index_res.headers.get("cache-control", "")

    manifest_res = client.get("/manifest.webmanifest")
    assert manifest_res.status_code == 200
    assert "LANRemote" in manifest_res.text


def test_pin_check_cookie_and_dynamic_manifest_start_url():
    static_dir = Path(__file__).resolve().parents[1] / "static"
    cfg = ServerConfig(device_token="482910", extension_secret="secret-ext")
    app = create_app(cfg, static_dir=static_dir)
    client = TestClient(app)

    bad = client.get("/api/auth/check?pin=000000")
    assert bad.status_code == 403
    assert bad.json()["valid"] is False

    ok = client.get("/api/auth/check?pin=482910")
    assert ok.status_code == 200
    assert ok.json()["valid"] is True
    assert "lc_token=482910" in ok.headers.get("set-cookie", "")

    manifest = client.get("/manifest.webmanifest?token=482910").json()
    assert manifest["start_url"] == "/?token=482910"

    index_html = client.get("/?token=482910")
    assert '/manifest.webmanifest?token=482910' in index_html.text

    with client.websocket_connect("/ws/client") as ws_cookie:
        snap = ws_cookie.receive_json()
        assert snap["type"] == "state:snapshot"


def test_loopback_pair_page_displays_pin_and_qr():
    cfg = ServerConfig(device_token="654321", extension_secret="secret-ext")
    app = create_app(cfg)
    client = TestClient(app)

    res = client.get("/pair")
    assert res.status_code == 200
    assert "654321" in res.text
    assert "data:image/png;base64," in res.text


def test_client_requires_valid_token():
    cfg = ServerConfig(device_token="secret-phone", extension_secret="secret-ext")
    app = create_app(cfg)
    client = TestClient(app)

    assert client.get("/api/health").json()["status"] == "ok"

    try:
        with client.websocket_connect("/ws/client?token=wrong"):
            assert False, "Expected unauthorized websocket rejection"
    except Exception:
        pass


def test_extension_rejects_arbitrary_web_origin():
    cfg = ServerConfig(device_token="secret-phone", extension_secret="secret-ext")
    app = create_app(cfg)
    client = TestClient(app)

    try:
        with client.websocket_connect("/ws/extension", headers={"origin": "https://evil.example"}):
            assert False, "Expected non-extension origin rejection"
    except Exception:
        pass


def test_extension_media_state_broadcasts_to_phone_and_routes_command():
    cfg = ServerConfig(device_token="secret-phone", extension_secret="secret-ext")
    app = create_app(cfg)
    client = TestClient(app)

    with client.websocket_connect("/ws/client?token=secret-phone") as phone_ws:
        init_msg = phone_ws.receive_json()
        assert init_msg["type"] == "state:snapshot"
        assert init_msg["payload"]["extensionConnected"] is False

        with client.websocket_connect("/ws/extension") as ext_ws:
            ext_status = phone_ws.receive_json()
            assert ext_status == {"type": "state:extension", "payload": {"connected": True}}

            ext_ws.send_json({
                "type": "ext:state",
                "payload": {
                    "connected": True,
                    "media": {
                        "source": "opera",
                        "tabId": 10,
                        "frameId": 3,
                        "title": "Test Film",
                        "site": "hdfilmcehennemi.tv",
                        "paused": False,
                        "currentTime": 120.5,
                        "duration": 5400.0,
                        "playbackRate": 1.0,
                        "volume": 1.0,
                        "muted": False,
                        "canSeek": True,
                        "skipAdAvailable": False,
                        "episodes": [],
                        "sources": [],
                        "subtitles": [],
                        "qualities": [],
                        "chapters": [],
                    },
                    "tabs": [
                        {
                            "id": 10,
                            "title": "Test Film",
                            "url": "https://hdfilmcehennemi.tv/test",
                            "active": True,
                            "audible": True,
                            "muted": False,
                            "isPopupCandidate": False,
                        }
                    ],
                    "popupCount": 1,
                },
            })

            phone_media = phone_ws.receive_json()
            assert phone_media["type"] == "state:media"
            assert phone_media["payload"]["title"] == "Test Film"

            phone_tabs = phone_ws.receive_json()
            assert phone_tabs["type"] == "state:tabs"
            assert phone_tabs["payload"]["popupCount"] == 1

            phone_ws.send_json({
                "type": "media:command",
                "payload": {"action": "seekDelta", "value": 10},
            })
            routed = ext_ws.receive_json()
            assert routed == {
                "type": "media:command",
                "payload": {"action": "seekDelta", "value": 10},
            }


def test_extension_guide_copy_and_open_endpoints():
    cfg = ServerConfig(device_token="123456", extension_secret="secret-ext")
    copied: list[str] = []
    opened: list[bool] = []
    app = create_app(
        cfg,
        clipboard_writer=lambda text: (copied.append(text), True)[1],
        open_extensions_handler=lambda: (opened.append(True), True)[1],
    )
    client = TestClient(app)

    guide = client.get("/extension-guide")
    assert guide.status_code == 200
    assert "navigator.clipboard" not in guide.text
    assert "/api/extension/copy-path" in guide.text
    assert "/api/extension/open-extensions" in guide.text

    copy_res = client.post("/api/extension/copy-path")
    assert copy_res.status_code == 200
    assert copy_res.json()["ok"] is True
    assert len(copied) == 1 and "dist" in copied[0]

    open_res = client.post("/api/extension/open-extensions")
    assert open_res.status_code == 200
    assert open_res.json() == {"ok": True}
    assert opened == [True]
