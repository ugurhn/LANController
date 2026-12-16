# Audio Bridge & Zero-Waste High-FPS Screen Architecture Design

**Date:** 2026-12-16
**Scope:** Option A (LAN HTTP + HTTPS compatible Python + React PWA optimization)

## 1. Goals
1. **Persistent PC-to-Phone Audio Bridge ("Telefon Aracı / BT Kulaklık Modu"):** Allow the phone to receive live PC audio across all tabs and lock/background states without enabling screen capture, minimizing PC→phone Wi-Fi latency while clearly surfacing physical Bluetooth A2DP constraints.
2. **Zero-Waste Screen Capture:** Never capture or encode screen frames unless a viewer is actively watching the Screen tab, unpaused, in the foreground, and pixels have changed.
3. **Eliminate 10–30 FPS Stuttering:** Upgrade Windows capture from GDI (`mss`) + CPU `Pillow` JPEG + React `<img>` re-renders to DXGI Desktop Duplication (`dxcam` with `mss` fallback) + SIMD `simplejpeg` BGRX direct encoding (`Pillow` fallback) + pipelined pause-aware `/ws/screen` + HTML `<canvas>` (`createImageBitmap`) rendering.

## 2. Architecture

### 2.1 Audio Pipeline (`server/audio_stream.py`, `server/app.py`, `web/src/hooks/useAudioBridge.ts`)
- **Backend Capture (`stream_wasapi_loopback_pcm`):**
  - Reduce capture interval default from `40 ms` (`0.04s`) to `10 ms` (`0.01s`) (`chunk_ms` parameter, queue `maxsize=8`, drop-oldest overflow policy so jitter never snowballs into stale latency).
  - Support two codecs via `/ws/audio?codec=s16le|ulaw`:
    - `s16le`: lossless 48 kHz stereo PCM (`1920 bytes` per `10 ms` frame) for fast 5 GHz LAN.
    - `ulaw`: channel-independent ITU G.711 µ-law 2:1 compaction (`960 bytes` per `10 ms` frame, fits under a single 1500-byte MTU packet) for weak Wi-Fi or Cloudflare Tunnel (`audioop.lin2ulaw` with pure NumPy/Python fallback for Python 3.13+).
  - Keep `audio:meta` backwards-compatible (`type`, `sampleRate`, `channels`, `format`, `chunkMs`, `micEnabled`).
- **Frontend Persistent Bridge (`useAudioBridge` lifted to `App.tsx`):**
  - Runs at root `App.tsx` level so switching tabs (`Remote`, `Trackpad`, `Tabs`, `System`) keeps `/ws/audio` alive with zero `/ws/screen` load.
  - Persistent header pill (`Headphones`) + collapsible Audio Bridge control bar showing live estimated buffer ms, `PCM / Compact (µ-law)` toggle, and a concise physics note that BT A2DP adds ~120–200 ms on the phone→earbud hop.
  - Synchronous iOS gesture unlock (silent looping WAV `<audio>` + 1-sample `AudioContext` kick + `audioSession.type = "playback"`) plus `navigator.mediaSession` metadata/handlers (`play`/`pause`/`stop`) for background/lock-screen playback.
  - Uses `AudioWorklet` ring buffer (`~20 ms` target lead, `70 ms` cap) automatically when `window.isSecureContext` exposes `audioWorklet` (e.g. Cloudflare HTTPS); automatically uses tight-window `AudioBufferSourceNode` scheduler (`20 ms` target lead, `85 ms` cap, decoding `s16le` or `ulaw` LUT) on plain LAN `http://`.
  - `ScreenView.tsx` binds to the shared `audioBridge` prop when supplied (keeping an internal fallback so isolated component tests remain backward-compatible).

### 2.2 Screen Capture & Zero-Waste Pipeline (`server/screen_stream.py`, `server/app.py`, `web/src/components/ScreenView.tsx`)
- **Capture & Encoding (`screen_stream.py`):**
  - Primary capture via `dxcam` (DXGI Desktop Duplication, `BGRA` GPU readback); if `grab()` reports unchanged desktop frame (`None`), skip JPEG encode completely when `skip_if_unchanged=True` (except initial frame or setting change).
  - Fast JPEG encoding directly from `BGRX` via `simplejpeg` (`colorspace="BGRX"`) for full/native widths, resizing only when `max_width > 0` and narrower than monitor width; automatic fallback to `mss` + `Pillow` (with fast `zlib.crc32` dirty-frame detection) if DXGI or `simplejpeg` is unavailable.
  - Preserve 3-arg signature compatibility on `capture_monitor_frame(monitor_idx, max_width, quality, ...)`.
- **Pause-Aware Pipelined WebSocket (`/ws/screen` in `app.py`):**
  - Decouple incoming client control reader (`next`, `pause`, `resume`, live `maxWidth`/`quality`/`fps`/`monitor`) from the capture/send loop so `pause` stops capture immediately instead of blocking on `ws.receive_json()`.
  - When paused (`paused=True`) or frame unchanged (excluding first frame / config change), capture sleeps lightly and emits zero JPEG bytes (cursor-only metadata sent only if cursor coordinates/inside state actually moved while unpaused).
- **Zero-Allocation Canvas Renderer & Auto-Pause (`ScreenView.tsx`):**
  - Replace `<img src="blob:...">` + per-frame React `setFrameUrl` state with direct `<canvas>` drawing via `createImageBitmap(blob)` -> `ctx.drawImage(bitmap, ...)` + `bitmap.close()`, retaining fallback for test environments lacking `createImageBitmap`.
  - Send `{"type": "pause"}` automatically on `document.visibilitychange` (`document.hidden`) and provide a manual `Pause Screen / Audio Only` toggle button.

### 2.3 Dependencies & Installer (`server/requirements.txt`, `scripts/install.ps1`)
- Add `dxcam>=0.3.0`, `simplejpeg>=1.10.1`, `numpy>=2.0.0` (verified prebuilt `cp312-win_amd64` wheels on PyPI).
- Update `scripts/install.ps1` venv health import check (`numpy, simplejpeg, dxcam`) so existing upgrades install the new packages cleanly.
