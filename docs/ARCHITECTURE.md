# Architecture Overview

LANController connects a mobile PWA to a Windows 10/11 desktop host and Chromium-based browser (Opera GX / Chrome) using a native Rust + Tauri v2 server and a decoupled MV3 browser extension:

```text
+--------------------------+   LAN HTTP / WebSocket      +----------------------------------+
|  Mobile OLED PWA         | <=========================> |  PC Desktop Host (Rust + Tauri)  |
|  React + TS + Vite       |   /ws/client, /ws/video     |  axum + DXGI/MF H.264 + WASAPI   |
|  (served from ./static)  |   /ws/screen, /ws/audio     |  System Tray + Pairing Dashboard |
+--------------------------+                             +----------------------------------+
                                                                    ^
                                                                    | Loopback WS (/ws/extension)
                                                                    v
                                                         +----------------------------------+
                                                         |  Opera GX / Chromium MV3 Ext     |
                                                         |  Background SW + Arbitrator      |
                                                         |  ISOLATED + MAIN Content Scripts |
                                                         +----------------------------------+
```

## 1. Rust Core & Desktop Host (`crates/`, `src-tauri/`, `desktop/`)
- **HTTP & WebSocket Server (`crates/core/src/server.rs`, `hub.rs`):**
  - Serves the compiled PWA from `static/`, rewrites `manifest.webmanifest` with `?token=<pin>`, and sets a 1-year `lc_token` cookie for persistent mobile Home Screen pairing.
  - Endpoints: `/ws/client` (control/state sync), `/ws/video` (fMP4 / Annex-B hardware H.264 stream with bounded backpressure), `/ws/screen` (MJPEG fallback), `/ws/audio` (WASAPI PCM / µ-law stream), `/ws/extension` (loopback-only browser bridge), `/api/auth/check`, and `/api/loupe`.
  - Enforces device approval (`auth.rs`), per-device permissions, PIN rate limiting, and optional Cloudflare Tunnel lifecycle (`tunnel.rs`).
- **Media Pipeline (`crates/media/`):**
  - `gpu_h264.rs` (primary): DXGI Output Duplication → D3D11 VideoProcessor (BGRA to NV12 in VRAM) → `IMFDXGIDeviceManager` → async hardware H.264 Media Foundation Transform (1-second GOP, zero B-frames, VRAM keepalive on idle scenes).
  - `h264.rs` (fallback): CPU-staging BGRA-to-NV12 Media Foundation H.264 encoder.
  - `fmp4.rs`: Pure-Rust Annex-B parser and ISO BMFF fragmented MP4 (`ftyp`/`moov`/`moof`/`mdat`) muxer.
  - `audio_capture.rs`: Shared-mode WASAPI loopback capture (with optional microphone mixing and 2:1 anti-aliased decimation for 96 kHz → 48 kHz devices).
  - `screen.rs`: DXGI / GDI capture for MJPEG fallback and 300×300 Cursor Loupe JPEG snapshots.
- **Windows Integration (`crates/win/`):**
  - `input.rs`: Win32 `SendInput` relative mouse, scroll, drag-lock, Unicode text entry, clipboard paste, window switching, and power actions.
  - `audio.rs`: CoreAudio master volume, per-application audio session control, and playback output switching.
  - `smtc.rs`: WinRT SMTC fallback polling when no browser extension video session is active.
  - `autostart.rs`: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` integration.
- **Tauri Shell & Dashboard (`src-tauri/`, `desktop/`):**
  - System tray menu, single-instance TCP guard, cached QR code generation, 14 IPC commands, structured logging to `%APPDATA%\LANController\v2.log`, and NSIS bundling of `static/` and `extension/dist/`.

## 2. Browser MV3 Extension (`extension/`)
- **Frame Sensor (`content/frame_sensor.ts`):** Runs with `all_frames: true` and `match_about_blank: true` to discover `<video>` elements inside cross-origin embeds and open Shadow DOMs.
- **Main-World Bridge (`content/page_bridge.ts`):** Runs in `world: "MAIN"` to access player APIs (YouTube `#movie_player`, JWPlayer, Video.js) for quality, captions, and Skip Ad actions.
- **Arbitrator & Tab Guard (`background/arbitrator.ts`, `tabs.ts`):** Ranks media candidates across tabs/frames by visibility, duration, audio state, and active tab, and tracks popup tabs spawned by streaming embeds.
- **Streaming Extractor (`content/adapters/streaming_extractor.ts`):** Extracts playlist/next controls on YouTube and episode/source selectors on generic streaming sites.

## 3. Mobile OLED PWA (`web/`)
- React, TypeScript, Tailwind CSS, and Phosphor icons built to `static/`.
- Provides Cinema Mode (auto-hiding HUD, double-tap `±10s` seek, unified settings drawer, smooth `playbackRate` MSE drift recovery, `requestPictureInPicture` / `webkitSetPresentationMode` trigger), Video Remote, Trackpad + Cursor Loupe, Tab Manager, and System Audio/Power tabs.
