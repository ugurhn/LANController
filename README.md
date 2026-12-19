# LANController

A native Windows desktop server (Rust + Tauri v2) and local-network mobile web controller (PWA) for remote control of **Opera GX / Chromium browsers** and **Windows 10/11**. Designed for low-latency media playback control, hardware-accelerated screen streaming, audio bridging, and desktop input from a smartphone without requiring a mobile app store installation.

> **Note:** Built for personal everyday use with AI-assisted development and published as open source under the MIT license without cloud accounts, telemetry, or external relay dependencies.

## Features

- **Native Desktop Application (`src-tauri/`, `desktop/`, `crates/`):**
  - Single-binary Rust backend with system tray integration, single-instance guard, Windows startup auto-launch toggle, QR code pairing dashboard, device approval controls, and optional Cloudflare Tunnel support.
  - Zero-copy GPU screen streaming pipeline: **DXGI Output Duplication → D3D11 VideoProcessor (BGRA to NV12) → Media Foundation hardware H.264 encoder → fMP4 (`/ws/video`)**, with automatic fallback to software encoding and MJPEG (`/ws/screen`).
  - Low-latency system audio capture via **WASAPI** loopback (`/ws/audio`) with automatic 2:1 decimation for 96 kHz output devices and optional microphone mixing toggle.
  - Win32 `SendInput` mouse/keyboard/clipboard injection, CoreAudio master and per-application volume control, audio output switching, sleep timer, and WinRT SMTC fallback when no browser player is active.
- **Browser Video Control (`extension/`, Chromium MV3):**
  - Detects `<video>` players across nested cross-origin `<iframe>` embeds and open Shadow DOMs.
  - Scores media candidates across tabs and frames to ignore trackers and short pre-roll advertisements.
  - **YouTube:** Live timeline scrubbing, Jog/Shuttle drag, Skip Ad detection, quality switching, subtitle toggle, and playlist navigation.
  - **Streaming Sites:** Heuristic episode/source extraction and popup tab cleanup.
- **Mobile OLED PWA (`web/`):**
  - Pure `#000000` OLED interface installable via Safari (**Add to Home Screen**) or Android Chrome.
  - **Cinema Mode:** Fullscreen view with auto-hiding HUD, double-tap `±10s` seek, unified settings sheet, PiP trigger where supported by the browser, and persisted trackpad/mouse toggle (defaults to `pad` mode).
  - **Remote & PC Tabs:** Video remote, trackpad with sensitivity/sniper controls and on-demand Cursor Loupe, tab manager, live keyboard input, and Windows audio/power controls.
- **Pairing & Security:**
  - 6-digit numeric PIN paired via QR code, persisted with a 1-year `lc_token` cookie and dynamic `manifest.webmanifest` `start_url`.
  - Per-device approval workflow with block/unblock controls, per-device permissions (control, screen, audio), PIN rate limiting, and loopback + extension origin validation on `/ws/extension`.

## Installation (Windows 10/11)

### Option A: Windows Installer (Recommended)
1. Download `LANController_<version>_x64-setup.exe` from the [Releases](https://github.com/ugurhn/LANController/releases/latest) page.
2. Run the installer. Existing installations are upgraded in place.
3. Launch **LANController** from the Start Menu or Desktop shortcut and scan the QR code from your phone.

### Option B: PowerShell Release Installer
Downloads and launches the latest GitHub Release installer (`*_x64-setup.exe`):
```powershell
irm https://raw.githubusercontent.com/ugurhn/LANController/main/scripts/bootstrap.ps1 | iex
```
*(Browsers with strict paste protection may warn on `irm ... | iex` snippets; inspect [`scripts/bootstrap.ps1`](scripts/bootstrap.ps1) or use Option A directly.)*

### Loading the Browser Extension (Optional, for Deep Browser Control)
1. Open `opera://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension\dist` directory inside your installation folder (the desktop dashboard shows the exact path and opens the extensions page).

### Firewall Rule (Optional)
If Windows Firewall blocks phone connections on port `8765`, run in an elevated PowerShell prompt:
```powershell
.\scripts\setup-firewall.ps1 -Port 8765
```

### Uninstall
Uninstall **LANController** via **Windows Settings → Apps → Installed apps** (or `uninstall.exe` inside the installation directory).

## Building from Source

### Prerequisites
- Windows 10/11
- Rust stable toolchain (`cargo`, `rustc`)
- Node.js 20+ and npm
- WebView2 runtime (included on modern Windows 10/11)
- Tauri CLI (`cargo install tauri-cli` or `npx @tauri-apps/cli`)

### Build Steps
```powershell
# 1. Build the Chromium MV3 extension
cd extension
npm install
npm run build
cd ..

# 2. Build the mobile PWA (outputs to ./static)
cd web
npm install
npm run build
cd ..

# 3. Build the desktop dashboard frontend (outputs to ./desktop/dist)
cd desktop
npm install
npm run build
cd ..

# 4. Build the Rust/Tauri application and NSIS installer
cargo tauri build
```

## Verification & Tests
```powershell
cargo test --workspace
cd extension; npm run typecheck; npm test; cd ..
cd web; npm run typecheck; npm test; cd ..
cd desktop; npm run typecheck; npm run build; cd ..
```

## Repository Structure
- `crates/core/` — HTTP/WebSocket server (`axum`), config, pairing, device approval, rate limiting, sleep timer, and Cloudflare Tunnel manager.
- `crates/media/` — DXGI capture, D3D11/Media Foundation H.264 encoder, fMP4 muxer, WASAPI audio capture, Cursor Loupe, and telemetry diagnostics.
- `crates/win/` — Win32 input injection, CoreAudio volume/output management, autostart registry integration, and SMTC fallback.
- `src-tauri/` — Tauri v2 shell, system tray, IPC commands, and NSIS bundling configuration.
- `desktop/` — Desktop pairing and diagnostics dashboard (React + TypeScript + Vite).
- `web/` — Mobile OLED PWA (React + TypeScript + Tailwind CSS + Vite; builds to `static/`).
- `extension/` — Opera GX / Chromium MV3 media and tab bridge (builds to `extension/dist/`).
- `scripts/` — Release bootstrapper and firewall helper scripts.

## Known Limitations
- **Plain LAN HTTP & Mobile APIs:** Local `http://` works for WebSockets and iOS Home Screen launch, but browsers restrict HTTPS-only APIs such as WebCodecs, Service Worker offline caching, `navigator.wakeLock`, and `navigator.vibrate()`.
- **iOS Auto Picture-in-Picture:** Screen video streams over `/ws/video` as video-only fMP4 while audio uses the separate low-latency `/ws/audio` WebAudio bridge. As a result, iOS swipe-home automatic PiP is not guaranteed in standalone Home Screen PWAs.
- **Streaming Site Heuristics:** Third-party streaming embeds vary in markup; custom sites may require site-specific selectors.

## Legacy Version
The earlier Python implementation is preserved in git history under tag [`v1.0.0-python`](https://github.com/ugurhn/LANController/tree/v1.0.0-python).

## License
[MIT](LICENSE)
