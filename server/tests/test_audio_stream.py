import inspect
import struct
import pytest
from starlette.testclient import TestClient
from server.app import create_app
from server.audio_stream import (
    decode_ulaw,
    encode_ulaw,
    float32_to_pcm16,
    mix_pcm16,
    resample_pcm16,
    stream_wasapi_loopback_pcm,
)
from server.config import ServerConfig


def test_mix_pcm16_sums_and_clips_safely():
    a = struct.pack("<2h", 20000, -25000)
    b = struct.pack("<2h", 20000, -15000)
    mixed = mix_pcm16(a, b)
    s0, s1 = struct.unpack("<2h", mixed)
    assert s0 == 32767
    assert s1 == -32768


def test_resample_pcm16_converts_96k_stereo_and_48k_mono():
    # 100 stereo frames at 96kHz (4 bytes per frame = 400 bytes) -> ~50 frames at 48kHz (~200 bytes)
    src_96k = (b"\x10\x00\x20\x00") * 100
    out, _ = resample_pcm16(src_96k, src_rate=96000, src_channels=2, target_rate=48000, target_channels=2)
    assert 192 <= len(out) <= 204

    # 100 mono frames at 48kHz (200 bytes) -> 100 stereo frames (400 bytes)
    src_mono = (b"\x01\x02") * 100
    out_stereo, _ = resample_pcm16(src_mono, src_rate=48000, src_channels=1, target_rate=48000, target_channels=2)
    assert len(out_stereo) == 400


def test_encode_and_decode_ulaw_halves_size_and_preserves_polarity():
    pcm = struct.pack("<4h", 0, 16000, -16000, 32000)
    encoded = encode_ulaw(pcm)
    assert len(encoded) == 4
    decoded = decode_ulaw(encoded)
    assert len(decoded) == 8
    d0, d1, d2, d3 = struct.unpack("<4h", decoded)
    assert abs(d0) <= 64
    assert 14500 <= d1 <= 17500
    assert -17500 <= d2 <= -14500
    assert d3 > 30000
    assert encode_ulaw(b"") == b""


def test_float32_to_pcm16_clamps_overshoots_without_wraparound():
    raw_f32 = struct.pack("<4f", -1.5, -0.5, 0.5, 1.8)
    pcm = float32_to_pcm16(raw_f32)
    s0, s1, s2, s3 = struct.unpack("<4h", pcm)
    assert s0 == -32767
    assert -16500 <= s1 <= -16200
    assert 16200 <= s2 <= 16500
    assert s3 == 32767


def test_stream_wasapi_defaults_to_20ms_chunks():
    sig = inspect.signature(stream_wasapi_loopback_pcm)
    assert sig.parameters["chunk_ms"].default == 20


def test_ws_audio_requires_token_and_streams_meta_and_pcm():
    cfg = ServerConfig(device_token="123456", extension_secret="ext")

    async def fake_audio_stream():
        yield b"\x01\x02\x03\x04" * 16

    app = create_app(cfg, audio_stream_factory=fake_audio_stream)
    client = TestClient(app)

    with pytest.raises(Exception):
        with client.websocket_connect("/ws/audio?token=wrong"):
            pass

    with client.websocket_connect("/ws/audio?token=123456") as ws:
        meta = ws.receive_json()
        assert meta["type"] == "audio:meta"
        assert meta["sampleRate"] == 48000
        assert meta["channels"] == 2
        assert meta["format"] == "s16le"
        assert meta["chunkMs"] == 20
        chunk = ws.receive_bytes()
        assert len(chunk) == 64

    with client.websocket_connect("/ws/audio?token=123456&codec=ulaw") as ws:
        meta = ws.receive_json()
        assert meta["format"] == "ulaw"
        assert meta["chunkMs"] == 20
        chunk = ws.receive_bytes()
        assert len(chunk) == 32
