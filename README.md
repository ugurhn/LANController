# LANController

A personal local-network remote controller that turns an iPhone (via Safari "Add to Home Screen") into a low-latency remote for **Opera GX** and **Windows 10/11** — built for controlling movies, YouTube, streaming embeds, mouse/keyboard, and system audio from the couch or bed without installing third-party mobile apps.

> **Note:** I built this tool for my own everyday setup using AI-assisted development, and open-sourced it as-is in case anyone wants a hackable local remote without App Store apps, accounts, or cloud relays.

## What It Actually Does

- **Browser Video Control (Opera GX / Chromium MV3):**
  - Detects `<video>` players even inside nested cross-origin `<iframe>` embeds and open Shadow DOMs.
  - Filters out tiny trackers and short pre-roll ads via a frame scoring arbitrator.
  - **YouTube:** Live timeline scrub, variable-speed Jog/Shuttle drag, Skip Ad detection, quality switching (with player menu fallback), subtitle toggle, and next/prev playlist controls.
  - **Streaming Sites:** Heuristic episode list, source/language tab switching, and one-tap (or optional auto) popup ad-tab closer.
- **General PC & Prompt Commander (Win32 `SendInput` + Clipboard):**
  - Target any open desktop window (e.g., an IDE, AI chat window, Discord, Terminal) directly from iPhone, dictate a multiline voice prompt, and paste/submit instantaneously via Windows `CF_UNICODETEXT` clipboard + `Ctrl+V` (+ optional `Enter`).
  - Bidirectional clipboard pull, arrow pad (`↑ ↓ ← →`), common shortcuts (`Ctrl+A/C/V/Z`, `Win+D`), acceleration-tuned touchpad, Sniper precision toggle, two-finger scroll, drag-lock, and on-demand **Cursor Loupe** (300×300 JPEG preview around the cursor).
- **Windows Audio & Power (`pycaw` + Win32):**
  - Master volume, per-app volume mixer (`Opera GX`, etc.), audio output switcher (headphones ↔ speakers/HDMI), Sleep Timer, window switcher, monitor off, lock, sleep, and multi-monitor cursor jump.
- **Frictionless Pairing & One-Click Setup:**
  - 6-digit numeric PIN + QR code in the Windows system tray, backed by a 1-year cookie and dynamic PWA `manifest.webmanifest` `start_url` so iOS Home Screen launches remember pairing automatically.
  - `Setup.bat` / `scripts/install.ps1` auto-elevates to configure the local firewall rule, Python `.venv`, desktop/folder shortcuts, and optional Windows Startup auto-launch.

## Quick Setup (Windows + Opera GX + iPhone)

Choose whichever install method you prefer (all run the same setup wizard that lets you pick the install folder, Desktop/Start Menu icons, Firewall rule `8765`, and Windows Startup auto-launch):

### Option A: One-Command Install via Git (Recommended)
```powershell
git clone https://github.com/ugurhn/LANController.git "$env:LOCALAPPDATA\LANController"; & "$env:LOCALAPPDATA\LANController\scripts\install.ps1"
```

### Option B: One-Line PowerShell Web Installer (No Git Required)
```powershell
irm https://raw.githubusercontent.com/ugurhn/LANController/main/scripts/bootstrap.ps1 | iex
```
*(Note: Browsers with aggressive paste protection such as Opera GX may show a warning when copying `irm ... | iex` commands via a Copy button; use Option A or C if you prefer not to bypass it, or inspect [`scripts/bootstrap.ps1`](scripts/bootstrap.ps1) before running.)*

### Option C: Download ZIP (`Setup.bat`)
1. Click **Code → Download ZIP** and extract it anywhere (even `Downloads`).
2. Double-click `Setup.bat` — it will offer to copy itself cleanly into `%LOCALAPPDATA%\LANController`, install dependencies, and configure shortcuts/auto-start.

### Prerequisites
- Windows 10/11
- Python 3.12+
- Node.js 20+ (only needed if rebuilding `extension/` or `web/`)
- Opera GX (or any Chromium browser supporting unpacked MV3 extensions)

### 1. Install Dependencies & Build
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r server\requirements.txt

cd extension
npm install
npm run build
cd ..

cd web
npm install
npm run build
cd ..
```

### 2. Open Local Firewall Port (Administrator PowerShell, once)
```powershell
.\scripts\setup-firewall.ps1
```

### 3. Load the Opera GX Extension (once)
During setup, `Setup.bat` / `install.ps1` copies `<install-dir>\extension\dist` to your clipboard and opens `opera://extensions` alongside a 3-step guide page inside Opera GX:
1. Enable **Developer mode** (top right).
2. Click **Load unpacked** (top left).
3. Paste (`Ctrl+V`) and select `<install-dir>\extension\dist`.

### Uninstall
Double-click `Uninstall.bat` in the install folder (or **Start Menu → LANController → Uninstall LANController**). It stops background processes, removes shortcuts, startup entries, firewall rules, and optionally removes `%APPDATA%\LANController` and the install folder.

### 4. Run & Pair iPhone
* Run `.\run.ps1 -OpenQR` (or double-click `Start-LANController.bat` for console mode / `LANController.vbs` for silent tray mode).
* Optionally run `.\scripts\create-shortcut.ps1` to generate Desktop & folder `.lnk` shortcuts with the app icon.
* Scan the QR code (or open `http://<your-pc-lan-ip>:8765` in Safari and enter the 6-digit PIN), then tap **Share → Add to Home Screen**.

## Known Limitations
- **iOS Haptics & HTTPS:** Plain `http://` over LAN works for WebSockets and iOS Home Screen standalone mode, but iOS Safari disables `navigator.vibrate()` and restricts HTTPS-only Web APIs (such as Service Worker offline caching and `navigator.wakeLock`).
- **Site Heuristics:** Arbitrary streaming sites vary in markup; the generic extractor handles common episode/source patterns, while specific custom sites may need tailored CSS selectors.
- **Fullscreen User Gesture:** Browsers block remote JS `requestFullscreen()` without a user gesture; when blocked, the extension focuses the player and delegates a Win32 `F` key press via the PC engine.

## Tests
```powershell
.\.venv\Scripts\python.exe -m pytest server\tests -v
cd extension; npm run typecheck; npm test; cd ..
cd web; npm run typecheck; npm test; cd ..
```

## License
[MIT](LICENSE)
