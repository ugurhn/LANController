# Architecture Overview

LANController connects an iPhone Safari PWA to a Windows PC and Opera GX (or Chromium-based browsers) over the local network using three decoupled layers:

```text
+-----------------------+    LAN WebSocket (/ws/client)     +-----------------------------+
|  iPhone OLED PWA      | <===============================> |  PC Core Engine (Python)    |
|  React + TS + Vite    |    HTTP Static + /api/loupe       |  FastAPI + uvicorn + Tray   |
+-----------------------+                                   +-----------------------------+
                                                                    ^
                                                                    | Loopback WS (/ws/extension)
                                                                    v
                                                            +-----------------------------+
                                                            |  Opera GX MV3 Extension     |
                                                            |  Background SW + Arbitrator |
                                                            |  ISOLATED + MAIN Content    |
                                                            +-----------------------------+
```

## 1. Python Core Engine (`server/`)
- **HTTP & WebSocket Hub (`app.py`, `hub.py`):** Serves the built PWA bundle, issues a 6-digit numeric PIN (`config.py`), sets a 1-year `lc_token` cookie + dynamic `manifest.webmanifest?token=<pin>` so iOS Home Screen bookmarks persist auth cleanly, and enforces loopback + `chrome-extension://` origin checks on `/ws/extension`.
- **Win32 Input & Power (`win32_input.py`):** `ctypes` `SendInput` for relative mouse movement, clicks, drag-lock, scroll wheel, and `KEYEVENTF_UNICODE` text input (including Turkish characters `ğüşıöç`), window switching, multi-monitor cursor teleport, and display/lock/sleep actions.
- **Audio & Fallback (`audio.py`, `smtc.py`):** CoreAudio (`pycaw`) master volume, per-application audio session sliders, playback output switching, and WinRT SMTC fallback when no browser video is active.
- **Utilities (`loupe.py`, `scheduler.py`, `tray.py`):** On-demand 300×300 cursor-centered JPEG capture (`mss` + `Pillow`), countdown Sleep Timer, and `pystray` tray controls with QR pairing.

## 2. Browser MV3 Extension (`extension/`)
- **Frame Sensor (`content/frame_sensor.ts`):** Runs with `all_frames: true` and `match_about_blank: true` to discover `<video>` elements inside multi-level cross-origin embeds and open Shadow DOMs.
- **Main-World Bridge (`content/page_bridge.ts`):** Runs in `world: "MAIN"` to access YouTube `#movie_player`, JWPlayer, and Video.js APIs (quality selection, caption toggling, Skip Ad detection).
- **Arbitrator & Tab Guard (`background/arbitrator.ts`, `tabs.ts`):** Ranks media candidates across all tabs and frames by visibility, duration, audio state, and active tab so background trackers or short ads do not hijack playback controls. Tracks popup tabs spawned by streaming sites for one-tap cleanup.
- **Streaming Extractor (`content/adapters/streaming_extractor.ts`):** Extracts playlist/next controls on YouTube without scraping sidebar recommendations, and extracts episode/source switches on generic movie/series sites.

## 3. iPhone OLED PWA (`web/`)
- Built with React, TypeScript, Tailwind CSS, and Phosphor icons on a pure `#000000` OLED dark palette with `env(safe-area-inset-*)` clearance and 44pt+ touch targets.
- Provides Video Remote + Jog/Shuttle scrubbing + Eye-Free overlay, acceleration-tuned Trackpad + two-finger scroll + Cursor Loupe, Opera GX tab manager, and Windows Audio/Power controls.
