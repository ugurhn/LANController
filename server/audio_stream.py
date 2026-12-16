from __future__ import annotations

import array
import asyncio
import struct
import threading
from typing import Any, AsyncIterator, Callable
import warnings

try:
    import numpy as np
except ImportError:
    np = None  # type: ignore

with warnings.catch_warnings():
    warnings.simplefilter("ignore", DeprecationWarning)
    try:
        import audioop  # type: ignore
    except ImportError:
        audioop = None


def _encode_ulaw_py(pcm16: bytes) -> bytes:
    """Pure-Python ITU-T G.711 u-law encoder fallback when audioop is unavailable."""
    out = bytearray(len(pcm16) // 2)
    for idx, (sample,) in enumerate(struct.iter_unpack("<h", pcm16)):
        sign = 0
        if sample < 0:
            sign = 0x80
            sample = -sample
        if sample > 32635:
            sample = 32635
        sample += 0x84
        exponent = 7
        mask = 0x4000
        while exponent > 0 and not (sample & mask):
            exponent -= 1
            mask >>= 1
        mantissa = (sample >> (exponent + 3)) & 0x0F
        out[idx] = (~(sign | (exponent << 4) | mantissa)) & 0xFF
    return bytes(out)


def _decode_ulaw_py(ulaw: bytes) -> bytes:
    """Pure-Python ITU-T G.711 u-law decoder fallback when audioop is unavailable."""
    out = array.array("h")
    for b in ulaw:
        u = (~b) & 0xFF
        sign = u & 0x80
        exponent = (u >> 4) & 0x07
        mantissa = u & 0x0F
        val = ((mantissa << 3) + 0x84) << exponent
        val -= 0x84
        out.append(-val if sign else val)
    return out.tobytes()


def encode_ulaw(pcm16: bytes) -> bytes:
    """Encode signed 16-bit little-endian PCM bytes into 8-bit ITU-T G.711 u-law."""
    n = len(pcm16) - (len(pcm16) % 2)
    if n <= 0:
        return b""
    aligned = pcm16[:n]
    if audioop is not None:
        return audioop.lin2ulaw(aligned, 2)
    return _encode_ulaw_py(aligned)


def decode_ulaw(ulaw: bytes) -> bytes:
    """Decode 8-bit ITU-T G.711 u-law bytes into signed 16-bit little-endian PCM."""
    if not ulaw:
        return b""
    if audioop is not None:
        return audioop.ulaw2lin(ulaw, 2)
    return _decode_ulaw_py(ulaw)


def float32_to_pcm16(data: bytes) -> bytes:
    """Convert interleaved 32-bit IEEE float audio to s16le PCM with [-1.0, 1.0] soft clamping."""
    n = len(data) - (len(data) % 4)
    if n <= 0:
        return b""
    if np is not None:
        arr = np.frombuffer(data[:n], dtype=np.float32)
        clipped = np.clip(arr, -1.0, 1.0)
        return np.rint(clipped * 32767.0).astype("<i2").tobytes()
    out = array.array("h")
    for (s,) in struct.iter_unpack("<f", data[:n]):
        clamped = -1.0 if s < -1.0 else (1.0 if s > 1.0 else s)
        out.append(int(round(clamped * 32767.0)))
    return out.tobytes()


def mix_pcm16(primary: bytes, secondary: bytes) -> bytes:
    if not secondary:
        return primary
    if not primary:
        return secondary
    n = min(len(primary), len(secondary))
    n -= n % 2
    if n <= 0:
        return primary
    p_slice = primary[:n]
    s_slice = secondary[:n]
    if audioop is not None:
        mixed = audioop.add(p_slice, s_slice, 2)
    else:
        a = array.array("h")
        b = array.array("h")
        a.frombytes(p_slice)
        b.frombytes(s_slice)
        out = array.array("h", [max(-32768, min(32767, x + y)) for x, y in zip(a, b)])
        mixed = out.tobytes()
    if len(primary) > n:
        return mixed + primary[n:]
    return mixed


def resample_pcm16(
    data: bytes,
    src_rate: int,
    src_channels: int,
    target_rate: int = 48000,
    target_channels: int = 2,
    state: Any = None,
) -> tuple[bytes, Any]:
    if not data:
        return b"", state

    out = data
    ch = max(1, int(src_channels))
    if ch != target_channels:
        if audioop is not None and ch == 1 and target_channels == 2:
            out = audioop.tostereo(out, 2, 1, 1)
            ch = 2
        elif ch == 1 and target_channels == 2:
            samples = array.array("h")
            samples.frombytes(out)
            stereo = array.array("h", [s for sample in samples for s in (sample, sample)])
            out = stereo.tobytes()
            ch = 2

    if int(src_rate) != int(target_rate):
        if audioop is not None:
            out, state = audioop.ratecv(out, 2, ch, int(src_rate), int(target_rate), state)
        else:
            samples = array.array("h")
            samples.frombytes(out)
            frames = len(samples) // ch
            ratio = float(src_rate) / float(target_rate)
            new_frames = max(1, int(round(frames / ratio)))
            res = array.array("h")
            for i in range(new_frames):
                src_i = min(frames - 1, int(i * ratio))
                base = src_i * ch
                res.extend(samples[base : base + ch])
            out = res.tobytes()

    return out, state


async def stream_wasapi_loopback_pcm(
    target_rate: int = 48000,
    target_channels: int = 2,
    mic_enabled_fn: Callable[[], bool] | None = None,
    chunk_ms: int = 20,
) -> AsyncIterator[bytes]:
    try:
        import pyaudiowpatch as pyaudio
    except Exception:
        return

    chunk_sec = max(0.005, min(0.05, float(chunk_ms) / 1000.0))
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=16)
    pa = None
    sys_stream = None
    mic_stream = None
    rate_state: dict[str, Any] = {"sys": None, "mic": None}
    mic_buf = bytearray()
    mic_lock = threading.Lock()
    max_mic_buf = max(256, target_rate * target_channels * 2 // 10)  # 100ms cap for low-latency mixing

    def enqueue_chunk(chunk: bytes) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            queue.put_nowait(chunk)
        except asyncio.QueueFull:
            pass

    def open_mic_stream() -> Any:
        assert pa is not None
        try:
            mic_info = pa.get_default_input_device_info()
            m_rate = max(8000, int(mic_info["defaultSampleRate"]))
            m_ch = max(1, min(2, int(mic_info["maxInputChannels"])))
            m_buf = max(128, int(m_rate * chunk_sec))

            def mic_cb(in_data, _fc, _ti, _st):
                if in_data and (mic_enabled_fn is not None and mic_enabled_fn()):
                    conv, next_st = resample_pcm16(
                        in_data,
                        src_rate=m_rate,
                        src_channels=m_ch,
                        target_rate=target_rate,
                        target_channels=target_channels,
                        state=rate_state["mic"],
                    )
                    rate_state["mic"] = next_st
                    if conv:
                        with mic_lock:
                            mic_buf.extend(conv)
                            if len(mic_buf) > max_mic_buf:
                                del mic_buf[: len(mic_buf) - max_mic_buf]
                return (None, pyaudio.paContinue)

            st = pa.open(
                format=pyaudio.paInt16,
                channels=m_ch,
                rate=m_rate,
                input=True,
                input_device_index=int(mic_info["index"]),
                frames_per_buffer=m_buf,
                stream_callback=mic_cb,
            )
            st.start_stream()
            return st
        except Exception:
            return None

    def close_mic_stream() -> None:
        nonlocal mic_stream
        if mic_stream is not None:
            try:
                mic_stream.stop_stream()
                mic_stream.close()
            except Exception:
                pass
            mic_stream = None
        rate_state["mic"] = None
        with mic_lock:
            mic_buf.clear()

    try:
        pa = pyaudio.PyAudio()
        wasapi_info = pa.get_host_api_info_by_type(pyaudio.paWASAPI)
        default_out = pa.get_device_info_by_index(wasapi_info["defaultOutputDevice"])
        loopback = (
            default_out
            if default_out.get("isLoopbackDevice")
            else pa.get_wasapi_loopback_analogue_by_dict(default_out)
        )
        src_rate = max(8000, int(loopback["defaultSampleRate"]))
        src_channels = max(1, min(2, int(loopback["maxInputChannels"])))
        frames_per_buf = max(256, int(src_rate * chunk_sec))
        try:
            use_float_lb = bool(
                pa.is_format_supported(
                    src_rate,
                    input_device=int(loopback["index"]),
                    input_channels=src_channels,
                    input_format=pyaudio.paFloat32,
                )
            )
        except Exception:
            use_float_lb = False

        def sys_cb(in_data, _frame_count, _time_info, _status):
            if in_data:
                pcm_raw = float32_to_pcm16(in_data) if use_float_lb else in_data
                converted, next_state = resample_pcm16(
                    pcm_raw,
                    src_rate=src_rate,
                    src_channels=src_channels,
                    target_rate=target_rate,
                    target_channels=target_channels,
                    state=rate_state["sys"],
                )
                rate_state["sys"] = next_state
                if converted:
                    if mic_enabled_fn is not None and mic_enabled_fn():
                        mic_slice = b""
                        with mic_lock:
                            take = min(len(converted), len(mic_buf))
                            take -= take % 4
                            if take > 0:
                                mic_slice = bytes(mic_buf[:take])
                                del mic_buf[:take]
                        if mic_slice:
                            converted = mix_pcm16(converted, mic_slice)
                    loop.call_soon_threadsafe(enqueue_chunk, converted)
            return (None, pyaudio.paContinue)

        sys_stream = pa.open(
            format=pyaudio.paFloat32 if use_float_lb else pyaudio.paInt16,
            channels=src_channels,
            rate=src_rate,
            input=True,
            input_device_index=int(loopback["index"]),
            frames_per_buffer=frames_per_buf,
            stream_callback=sys_cb,
        )
        sys_stream.start_stream()

        while True:
            want_mic = bool(mic_enabled_fn and mic_enabled_fn())
            if want_mic and mic_stream is None:
                mic_stream = open_mic_stream()
            elif not want_mic and mic_stream is not None:
                close_mic_stream()
            try:
                chunk = await asyncio.wait_for(queue.get(), timeout=0.4)
                yield chunk
            except asyncio.TimeoutError:
                continue
    finally:
        close_mic_stream()
        if sys_stream is not None:
            try:
                sys_stream.stop_stream()
                sys_stream.close()
            except Exception:
                pass
        if pa is not None:
            try:
                pa.terminate()
            except Exception:
                pass
