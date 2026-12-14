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

    manifest_res = client.get("/manifest.webmanifest")
    assert manifest_res.status_code == 200
    assert "LANRemote" in manifest_res.text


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
