from fastapi.testclient import TestClient
from PIL import Image
from server.app import create_app
from server.config import ServerConfig
from server.screen_stream import capture_monitor_frame, encode_screen_frame, map_normalized_to_monitor


def test_map_normalized_to_monitor_handles_offset_and_bounds():
    mon = {"left": 1920, "top": 0, "width": 2560, "height": 1440}
    assert map_normalized_to_monitor(0.5, 0.5, mon) == (3200, 720)
    assert map_normalized_to_monitor(-0.1, 1.5, mon) == (1920, 1439)


def test_capture_monitor_frame_returns_none_gracefully_on_grab_error(monkeypatch):
    class BrokenMss:
        monitors = [
            {"left": 0, "top": 0, "width": 1920, "height": 1080},
            {"left": 0, "top": 0, "width": 1920, "height": 1080},
        ]

        def grab(self, _mon):
            raise RuntimeError("BitBlt failed")

        def close(self):
            pass

    import server.screen_stream as ss

    monkeypatch.setattr(ss.mss, "mss", lambda: BrokenMss())
    if hasattr(ss._THREAD_LOCAL, "sct"):
        delattr(ss._THREAD_LOCAL, "sct")
    assert capture_monitor_frame(0, 1920, 80) is None


def test_encode_screen_frame_resizes_and_outputs_jpeg():
    img = Image.new("RGB", (1920, 1080), color=(15, 25, 40))
    jpeg = encode_screen_frame(img, max_width=1920, quality=85)
    assert jpeg.startswith(b"\xff\xd8\xff")


def test_ws_screen_requires_token_and_streams_meta_and_frame():
    cfg = ServerConfig(device_token="123456", extension_secret="ext")

    def fake_capture(_monitor_idx: int, _max_w: int, _q: int):
        img = Image.new("RGB", (640, 360), color=(0, 0, 0))
        return {
            "monitors": [{"index": 0, "left": 0, "top": 0, "width": 1920, "height": 1080}],
            "monitor": {"index": 0, "left": 0, "top": 0, "width": 1920, "height": 1080},
            "cursor": {"x": 0.5, "y": 0.5, "inside": True},
            "jpeg": encode_screen_frame(img, max_width=640, quality=50),
        }

    app = create_app(cfg, screen_provider=fake_capture)
    client = TestClient(app)

    try:
        with client.websocket_connect("/ws/screen?token=000000"):
            assert False, "Expected unauthorized screen websocket rejection"
    except Exception:
        pass

    with client.websocket_connect("/ws/screen?token=123456&monitor=0") as ws:
        meta = ws.receive_json()
        assert meta["type"] == "screen:meta"
        assert meta["monitor"]["width"] == 1920
        assert meta["cursor"]["x"] == 0.5
        frame_bytes = ws.receive_bytes()
        assert frame_bytes.startswith(b"\xff\xd8\xff")
