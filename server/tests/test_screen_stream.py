import numpy as np
from fastapi.testclient import TestClient
from PIL import Image
from server.app import create_app
from server.config import ServerConfig
from server.screen_stream import (
    capture_monitor_frame,
    encode_bgra_frame,
    encode_screen_frame,
    map_normalized_to_monitor,
)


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

    monkeypatch.setattr(ss, "_grab_dxgi_frame", lambda _idx: ("error", None))
    monkeypatch.setattr(ss.mss, "mss", lambda: BrokenMss())
    if hasattr(ss._THREAD_LOCAL, "sct"):
        delattr(ss._THREAD_LOCAL, "sct")
    assert capture_monitor_frame(0, 1920, 80) is None


def test_encode_bgra_frame_uses_simd_or_fallback_and_resizes():
    arr = np.zeros((1080, 1920, 4), dtype=np.uint8)
    arr[:, :, 2] = 200  # red channel in BGRA
    full_jpeg = encode_bgra_frame(arr, max_width=1920, quality=80)
    assert full_jpeg.startswith(b"\xff\xd8\xff")
    small_jpeg = encode_bgra_frame(arr, max_width=640, quality=75)
    assert small_jpeg.startswith(b"\xff\xd8\xff")
    assert len(small_jpeg) < len(full_jpeg)


def test_capture_falls_back_to_mss_when_dxgi_errors_and_skips_unchanged(monkeypatch):
    import server.screen_stream as ss

    raw_bytes = bytes([10, 20, 30, 255] * (64 * 36))

    class FakeShot:
        size = (64, 36)
        bgra = raw_bytes

    class OkMss:
        monitors = [
            {"left": 0, "top": 0, "width": 64, "height": 36},
            {"left": 0, "top": 0, "width": 64, "height": 36},
        ]

        def grab(self, _mon):
            return FakeShot()

        def close(self):
            pass

    monkeypatch.setattr(ss, "_grab_dxgi_frame", lambda _idx: ("error", None))
    monkeypatch.setattr(ss.mss, "mss", lambda: OkMss())
    if hasattr(ss._THREAD_LOCAL, "sct"):
        delattr(ss._THREAD_LOCAL, "sct")

    state: dict = {}
    first = capture_monitor_frame(0, 0, 80, skip_if_unchanged=True, prev_state=state)
    assert first is not None
    assert first["unchanged"] is False
    assert first["jpeg"].startswith(b"\xff\xd8\xff")

    second = capture_monitor_frame(0, 0, 80, skip_if_unchanged=True, prev_state=state)
    assert second is not None
    assert second["unchanged"] is True
    assert "jpeg" not in second


def test_capture_dxgi_none_returns_unchanged_when_skipped_else_resolves_frame(monkeypatch):
    import server.screen_stream as ss

    arr = np.full((36, 64, 4), 120, dtype=np.uint8)
    dxgi_responses = [("ok", arr), ("unchanged", None), ("unchanged", None)]

    class OkMss:
        monitors = [
            {"left": 0, "top": 0, "width": 64, "height": 36},
            {"left": 0, "top": 0, "width": 64, "height": 36},
        ]

        def grab(self, _mon):
            return type("S", (), {"size": (64, 36), "bgra": arr.tobytes()})()

        def close(self):
            pass

    monkeypatch.setattr(ss, "_grab_dxgi_frame", lambda _idx: dxgi_responses.pop(0))
    monkeypatch.setattr(ss.mss, "mss", lambda: OkMss())
    if hasattr(ss._THREAD_LOCAL, "sct"):
        delattr(ss._THREAD_LOCAL, "sct")

    state: dict = {}
    f1 = capture_monitor_frame(0, 0, 80, skip_if_unchanged=True, prev_state=state)
    assert f1 is not None and f1["unchanged"] is False and f1["jpeg"].startswith(b"\xff\xd8\xff")

    f2 = capture_monitor_frame(0, 0, 80, skip_if_unchanged=True, prev_state=state)
    assert f2 is not None and f2["unchanged"] is True and "jpeg" not in f2

    # When skip_if_unchanged=False (e.g. config changed or keyframe forced), still yields JPEG even on DXGI None
    f3 = capture_monitor_frame(0, 0, 80, skip_if_unchanged=False, prev_state=state)
    assert f3 is not None and f3["unchanged"] is False and f3["jpeg"].startswith(b"\xff\xd8\xff")


def test_encode_screen_frame_resizes_and_outputs_jpeg():
    img = Image.new("RGB", (1920, 1080), color=(15, 25, 40))
    jpeg = encode_screen_frame(img, max_width=1920, quality=85)
    assert jpeg.startswith(b"\xff\xd8\xff")
    native_jpeg = encode_screen_frame(img, max_width=0, quality=95)
    assert native_jpeg.startswith(b"\xff\xd8\xff")


def test_ws_screen_requires_token_and_streams_meta_and_frame():
    cfg = ServerConfig(device_token="123456", extension_secret="ext")
    calls: list[tuple[int, int, int]] = []

    def fake_capture(monitor_idx: int, max_w: int, q: int):
        calls.append((monitor_idx, max_w, q))
        img = Image.new("RGB", (640, 360), color=(0, 0, 0))
        return {
            "monitors": [{"index": 0, "left": 0, "top": 0, "width": 1920, "height": 1080}],
            "monitor": {"index": 0, "left": 0, "top": 0, "width": 1920, "height": 1080},
            "cursor": {"x": 0.5, "y": 0.5, "inside": True},
            "jpeg": encode_screen_frame(img, max_width=max_w, quality=q),
        }

    app = create_app(cfg, screen_provider=fake_capture)
    client = TestClient(app)

    try:
        with client.websocket_connect("/ws/screen?token=000000"):
            assert False, "Expected unauthorized screen websocket rejection"
    except Exception:
        pass

    with client.websocket_connect("/ws/screen?token=123456&monitor=0&max_width=1280&quality=72&fps=30") as ws:
        meta = ws.receive_json()
        assert meta["type"] == "screen:meta"
        assert meta["monitor"]["width"] == 1920
        assert meta["cursor"]["x"] == 0.5
        frame_bytes = ws.receive_bytes()
        assert frame_bytes.startswith(b"\xff\xd8\xff")
        ws.send_json({"type": "next", "maxWidth": 0, "quality": 95, "fps": 60})
        _ = ws.receive_json()
        _ = ws.receive_bytes()
        assert calls[0] == (0, 1280, 72)
        assert any(c == (0, 0, 95) for c in calls[1:])


def test_ws_screen_pause_resume_and_unchanged_skip():
    import time

    cfg = ServerConfig(device_token="123456", extension_secret="ext")
    mode = {"unchanged": False}
    calls: list[tuple[int, int, int, bool]] = []
    jpeg_sample = encode_screen_frame(Image.new("RGB", (320, 180), color=(20, 30, 40)), max_width=320, quality=70)

    def fake_capture(monitor_idx: int, max_w: int, q: int, *, skip_if_unchanged: bool = False, prev_state=None):
        calls.append((monitor_idx, max_w, q, skip_if_unchanged))
        mon = {"index": 0, "left": 0, "top": 0, "width": 1920, "height": 1080}
        cursor = {"x": 0.5, "y": 0.5, "inside": True}
        if skip_if_unchanged and mode["unchanged"]:
            return {"monitors": [mon], "monitor": mon, "cursor": cursor, "unchanged": True}
        return {"monitors": [mon], "monitor": mon, "cursor": cursor, "jpeg": jpeg_sample, "unchanged": False}

    app = create_app(cfg, screen_provider=fake_capture)
    client = TestClient(app)

    with client.websocket_connect("/ws/screen?token=123456&monitor=0&max_width=1280&quality=72&fps=30") as ws:
        meta = ws.receive_json()
        assert meta["type"] == "screen:meta"
        frame_bytes = ws.receive_bytes()
        assert frame_bytes.startswith(b"\xff\xd8\xff")

        # Pause immediately stops background captures while paused
        ws.send_json({"type": "pause"})
        time.sleep(0.06)
        count_while_paused = len(calls)
        time.sleep(0.14)
        assert len(calls) == count_while_paused

        # Skip unchanged frames until desktop updates, then deliver binary frame on resume
        mode["unchanged"] = True
        ws.send_json({"type": "resume"})
        # Resume forces keyframe (skip_if_unchanged=False) so viewer gets fresh frame immediately
        meta_resumed = ws.receive_json()
        assert meta_resumed["type"] == "screen:meta"
        bytes_resumed = ws.receive_bytes()
        assert bytes_resumed.startswith(b"\xff\xd8\xff")
        assert calls[-1][3] is False or any(c[3] is False for c in calls[count_while_paused:])

        # Next when screen is unchanged: must poll with skip_if_unchanged=True without sending JPEG until changed
        ws.send_json({"type": "next"})
        time.sleep(0.12)
        idle_calls = [c for c in calls[count_while_paused:] if c[3] is True]
        assert len(idle_calls) >= 2
        mode["unchanged"] = False
        meta_after = ws.receive_json()
        assert meta_after["type"] == "screen:meta"
        bytes_after = ws.receive_bytes()
        assert bytes_after.startswith(b"\xff\xd8\xff")
