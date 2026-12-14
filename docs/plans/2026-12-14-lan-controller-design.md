# LANController — Design Document

**Date:** 2026-12-14
**Target Platform:** Windows 11/10 PC (Opera GX + Python 3.12) ↔ iPhone Safari PWA
**Status:** Approved by user; ready for implementation planning

---

## 1. Problem & Goal

Controlling a Windows PC and browser-based video playback while lying down from across the room with an iPhone—without installing third-party iOS App Store apps or relying on laggy REST polling.

The controller must go far beyond generic OS media keys:
- **Sub-5ms LAN responsiveness** via persistent WebSockets (`ws://`).
- **Deep Opera GX integration** via a custom Manifest V3 extension capable of detecting and controlling `<video>` players inside **multi-level cross-origin iframes** (YouTube, Netflix/streaming sites, and arbitrary movie/anime sites like `hdfilmcehennemi`), including **episode lists, source/dub switchers, subtitles, playback speed, chapters, Skip Ad detection, and popup ad-tab defense**.
- **Full Windows PC control** via `ctypes` `SendInput` (acceleration-tuned trackpad, precision Sniper mode, Turkish Unicode typing, Cursor Loupe magnifier), `pycaw` (per-app volume mixer, audio output switcher), WinRT SMTC fallback, and power/display/sleep-timer automation.
- **OLED-optimized iPhone PWA** ("Add to Home Screen") designed around dark-room single-thumb usability.

---

## 2. System Architecture

Three loosely coupled components communicate over WebSockets:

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

### 2.1 Security & Pairing
- Server binds `0.0.0.0:8765` (configurable) so iPhone reaches it over LAN IP (`http://<LAN-IP>:8765`) or mDNS (`.local`).
- On first run, PC generates a cryptographic `device_token` stored locally and renders a **QR Code** in the Windows System Tray popup (`http://<LAN-IP>:8765/?token=<token>`).
- iPhone saves the token in `localStorage` so subsequent launches from the Home Screen icon auto-authenticate.
- `/ws/extension` only accepts local loopback connections (`127.0.0.1` / `::1`) and verifies a local extension handshake header/token.

### 2.2 Component 1: PC Core Engine (`server/`)
- **Transport & Static Hosting (`server/app.py`):** FastAPI + Uvicorn serving built PWA assets from `server/static/` and managing two WebSocket endpoints (`/ws/client` for phones, `/ws/extension` for Opera GX). Multiple phones receive synchronized state broadcasts.
- **Win32 Input & Window Control (`server/win32_input.py`):**
  - `SendInput` relative mouse moves, click/drag-lock, horizontal/vertical wheel.
  - `KEYEVENTF_UNICODE` keyboard injection so Turkish characters (`ğüşıöçĞÜŞİÖÇ`) and iPhone voice dictation paste accurately regardless of keyboard layout.
  - Window enumeration (`EnumWindows`) + safe foreground activation (`SetForegroundWindow` / `AttachThreadInput`) for visual `Alt+Tab` switcher and focusing Opera GX.
  - Multi-monitor teleport (`EnumDisplayMonitors`), monitor standby (`WM_SYSCOMMAND SC_MONITORPOWER`), lock workstation, and system sleep.
- **Audio Engine (`server/audio.py`):**
  - CoreAudio / WASAPI via `pycaw` + `comtypes`: master volume/mute, **per-app volume sessions** (`opera.exe`, etc.), and audio output endpoint listing/switching (Headphones ↔ Speakers ↔ TV HDMI).
- **SMTC Fallback (`server/smtc.py`):**
  - Reads Windows `GlobalSystemMediaTransportControls` when Opera has no active media (e.g., Spotify or VLC desktop playing).
- **Cursor Loupe (`server/loupe.py`):**
  - On-demand `mss` + `Pillow` capture of a 300×300 px crop centered on the cursor, JPEG-encoded for reading tiny buttons from afar.
- **Sleep Timer (`server/scheduler.py`):**
  - Server-side countdown timer that executes configured actions on expiry: pause active Opera video + monitor off / lock / sleep PC.
- **System Tray (`server/tray.py`):**
  - `pystray` icon with QR Pairing dialog, token reset, server URL copy, and clean shutdown.

### 2.3 Component 2: Opera GX Deep Extension (`extension/`)
Built with TypeScript + Vite into `extension/dist/` (unpacked MV3 extension loaded via `opera://extensions`).

1. **Frame Sensor (`content/frame_sensor.ts`, `all_frames: true`, `match_about_blank: true`, `ISOLATED` world):**
   - Discovers `<video>` / `<audio>` elements including inside open Shadow DOMs and dynamically injected players via `MutationObserver`.
   - Computes visible bounding rectangle, `readyState`, `duration`, `currentTime`, `paused`, `muted`, `playbackRate`, `textTracks`.
   - Filters out 1px trackers and muted tiny loops; reports candidate players to Background SW.
   - Executes precise local frame commands (`play`, `pause`, `seek`, `seekDelta`, `setRate`, `setVolume`, `toggleMute`, `setSubtitleTrack`).
2. **Page-World Bridge (`content/page_bridge.ts`, `all_frames: true`, `world: "MAIN"`):**
   - Reads player-specific JS APIs unavailable in `ISOLATED` world without violating CSP:
     - **YouTube (`#movie_player`):** `getDuration`, `getCurrentTime`, `seekTo`, `setPlaybackRate`, quality levels, captions toggle, chapter extraction, live **Skip Ad** button detection & click.
     - **Embed Players (`jwplayer()`, `videojs`, `Plyr`, `Hls`):** reads playlist item metadata, audio tracks, caption tracks, and quality levels.
   - Exchanges messages with `frame_sensor.ts` via `window.postMessage` signed with a per-frame random nonce.
3. **Top-Frame Intelligence (`content/top_intelligence.ts`, `all_frames: false`):**
   - **Universal Heuristic Extractor:** scans top page for `title`, `og:image`, next/prev episode controls, season/episode `<select>` or link lists, and player source tabs (`Dublaj`, `Altyazılı`, `Part`, `Vidmoly`, etc.).
   - **Modular Site Adapters (`adapters/`):** specialized adapters for `youtube.com` and streaming/series layouts (`hdfilmcehennemi`-style embeds/sources/episodes) with safe DOM click/navigation triggers.
4. **Background Arbitrator & Tab Manager (`background/index.ts`, `background/arbitrator.ts`, `background/tabs.ts`):**
   - Persistent WebSocket to `ws://127.0.0.1:8765/ws/extension` with 20s heartbeat (`ping`/`pong`) and fast reconnect on tab/SW wake.
   - **Player Arbitrator:** ranks all active frames across Opera GX tabs (`isActiveTab`, `audible`, `!paused`, `area`, `duration > 60s`) so pre-roll ads or background previews don't hijack the remote.
   - **Hybrid Fullscreen:** tries player fullscreen / JS first; if blocked by user-activation policy, returns the video center coordinate or sends Opera focus so Python triggers trusted Win32 `SendInput` (`F` / `F11` / click) with zero DevTools debug banner.
   - **Opera Tab & Popup Guard:** lists all tabs, switches/closes/mutes/opens URLs, tracks newly spawned popup tabs (`openerTabId`) for 1-tap **"Close Ad Tab"** panic button or optional auto-close guard.

### 2.4 Component 3: iPhone OLED PWA (`web/`)
Built with React + TypeScript + Vite + Tailwind CSS + `@phosphor-icons/react`, following `ui-ux-pro-max` guidelines:
- **Visual System:** OLED Black `#000000`, Card `#0C0C0D`, Muted `#181818`, Cinema Red `#E11D48`, Foreground `#F8FAFC`, Muted Text `#94A3B8`. `Inter` UI typography + `JetBrains Mono` (`tabular-nums`) for live timers. Phosphor outline/filled vector icons only.
- **iOS Mobile Ergonomics:** `>= 44pt` touch targets, `>= 8px` gaps, `env(safe-area-inset-*)` layout clearance, isolated gesture zones (no edge-swipe conflicts with iOS Safari back navigation), `visibilitychange` instant WS reconnect + state resync, plus an optional iOS 17.4+ `<input type="checkbox" switch>` haptic feedback toggle where supported.
- **4 Primary Screens:**
  1. **Kumanda (Video Mode):** Title/site/episode header, interactive Scrub Bar + **Precision Jog/Shuttle Wheel** (`0.5x`–`10x` variable scrub rate), `-30s / -10s / Play-Pause / +10s / +30s / +85s`, contextual **Skip Ad** & **Bölümler/Kaynaklar** drawer, Speed/Subtitle/Quality popover, and **Kör Modu (Eye-Free Mode)** giant dark-room overlay.
  2. **Trackpad & Klavye:** Acceleration-tuned touchpad, 2-finger scroll, Sniper precision toggle, Drag-Lock, hold-to-peek **Cursor Loupe**, Turkish/Dictation text sender, and quick Opera shortcuts (`Ad Tab Close`, `F11`, `Esc`, `Ctrl+W`).
  3. **Sekmeler (Opera GX):** Live tab list with audio badges, 1-tap switch/close/mute, and "Open URL on PC".
  4. **PC & Ses / Güç:** Master volume, Per-App volume sliders, Audio Output Device switcher, Sleep Timer, Window Switcher (`Alt+Tab`), Monitor Off / Lock / Sleep / Multi-Monitor Cursor Teleport.

---

## 3. Data Flow & Reliability Guarantees

1. **Telemetry:** Extension throttles playback ticks (~4 Hz while playing, immediate on play/pause/seek/tab switch) -> Python caches latest `MediaState` and broadcasts diffs to connected iPhones.
2. **Low-Latency Input:** Trackpad `move` deltas are coalesced at `requestAnimationFrame` (~60 Hz) on iPhone -> sent as compact WS frames -> Python immediately invokes Win32 `SendInput`.
3. **Graceful Degradation:** If Opera GX is closed or no `<video>` exists, the PWA seamlessly falls back to Windows SMTC + OS media keys + Trackpad/System controls.

---

## 4. Verification Strategy

- **Python Engine (`pytest`):** Unit tests for config/token pairing, WebSocket hub routing & auth enforcement, sleep timer state machine, and mocked Win32/pycaw adapters.
- **Opera GX Extension (`vitest` + `jsdom`):** Unit tests for Player Arbitrator scoring (main movie vs 15s ad vs hidden 1px video), Universal Episode/Source DOM extractor, YouTube adapter parsing, and popup-tab tracking.
- **iPhone PWA (`vitest` + `@testing-library/react`):** Component & hook tests for WebSocket reconnect/resync logic, Jog/Shuttle scrub calculation, Eye-Free mode controls, and 44pt+ touch/accessibility structure, plus live Playwright/device verification against the running local server.
