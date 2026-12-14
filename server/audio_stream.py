from __future__ import annotations

import array
import asyncio
import warnings
from typing import Any, AsyncIterator

with warnings.catch_warnings():
    warnings.simplefilter("ignore", DeprecationWarning)
    try:
        import audioop  # type: ignore
    except ImportError:
        audioop = None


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
) -> AsyncIterator[bytes]:
    try:
        import pyaudiowpatch as pyaudio
    except Exception:
        return

    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=12)
    pa = None
    stream = None
    rate_state: dict[str, Any] = {"state": None}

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
        frames_per_buf = max(256, int(src_rate * 0.04))

        def callback(in_data, _frame_count, _time_info, _status):
            if in_data:
                converted, next_state = resample_pcm16(
                    in_data,
                    src_rate=src_rate,
                    src_channels=src_channels,
                    target_rate=target_rate,
                    target_channels=target_channels,
                    state=rate_state["state"],
                )
                rate_state["state"] = next_state
                if converted:
                    loop.call_soon_threadsafe(enqueue_chunk, converted)
            return (None, pyaudio.paContinue)

        stream = pa.open(
            format=pyaudio.paInt16,
            channels=src_channels,
            rate=src_rate,
            input=True,
            input_device_index=int(loopback["index"]),
            frames_per_buffer=frames_per_buf,
            stream_callback=callback,
        )
        stream.start_stream()

        while True:
            chunk = await queue.get()
            yield chunk
    finally:
        if stream is not None:
            try:
                stream.stop_stream()
                stream.close()
            except Exception:
                pass
        if pa is not None:
            try:
                pa.terminate()
            except Exception:
                pass
