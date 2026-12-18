# LANController v2 Implementation Plan

**Goal:** Build LANController v2 as a native Rust + Tauri v2 Windows desktop application with full v1 PWA/extension protocol compatibility, DXGI backpressure-controlled screen streaming, WASAPI float32 audio capture, and live streaming diagnostics.

**Architecture:** Cargo workspace under `v2/` (`crates/core`, `crates/win`, `crates/media`, `src-tauri`) paired with `v2/desktop` Vite/React UI served inside WebView2. Reuses `web/` built assets (`../server/static`) and `extension/dist` without modifying v1 Python code.

**Tech Stack:** Rust 1.100 (`x86_64-pc-windows-msvc`), Tokio, Axum, Serde, `windows` crate, `jpeg-encoder`, `qrcode`, `image`, `tauri` v2, React 18, TypeScript, Vite.

---

### Task 1: Workspace Scaffold & `crates/core`
- Files: `v2/Cargo.toml`, `v2/crates/core/Cargo.toml`, `v2/crates/core/src/{lib,config,protocol,auth,hub,pairing,scheduler,tunnel,server}.rs`
- Unit & integration tests: config persistence/migration, PIN rate limiter, device approval & permissions, pairing URL/QR PNG, sleep timer, Cloudflare URL parser, Axum routes (`/api/health`, `/api/auth/check`, `/api/auth/status`, `/api/devices`, `/api/tunnel/status`, `/api/audio/mic-toggle`, `/manifest.webmanifest`, loopback guard, WS auth & screen/audio streaming).

### Task 2: `crates/win` Native Windows Integration
- Files: `v2/crates/win/Cargo.toml`, `v2/crates/win/src/{lib,input,audio,smtc,autostart}.rs`
- Unit tests: noise window filtering, VK hotkey mapping, Unicode INPUT construction for Turkish characters, volume clamping, process label normalization.

### Task 3: `crates/media` DXGI Screen & WASAPI Float32 Audio Engine
- Files: `v2/crates/media/Cargo.toml`, `v2/crates/media/src/{lib,diagnostics,screen,audio_capture}.rs`
- Unit tests: float32-to-PCM16 clipping without wraparound, G.711 u-law parity/roundtrip, stereo resampling, adaptive quality throttle calculation, coordinate mapping, unchanged-frame skip logic, telemetry snapshot serialization.

### Task 4: `v2/desktop` Native Startup Dashboard UI
- Files: `v2/desktop/{package.json,index.html,tsconfig.json,vite.config.ts}`, `v2/desktop/src/{main.tsx,App.tsx,styles.css}`
- Features: QR pairing + 6-digit PIN + Copy LAN URL, Cloudflare Tunnel toggle/QR/copy, Opera GX extension status & guide/copy/open actions, Device Management table (online/offline, permissions, kick/block/remove/clear), Audio & PC-only mic toggle + telemetry meter, Live Screen Telemetry card (DXGI/GDI, FPS, Mbps, encode ms, viewers), Startup & Preferences toggles (autostart, show dashboard on startup, require device approval, TR/EN language).

### Task 5: `v2/src-tauri` Desktop Shell, Tray & End-to-End Wiring
- Files: `v2/src-tauri/{Cargo.toml,build.rs,tauri.conf.json,capabilities/default.json,src/main.rs,icons/*}`
- Features: starts `axum` server bound to `cfg.host:cfg.port`, wires `crates/win` & `crates/media`, shows startup dashboard window (respects `show_dashboard_on_startup`), close hides to tray, tray menu actions, single-instance guard, Tauri IPC commands.

### Task 6: Verification, Release Build & Formal Git Push
- Run `cargo test --workspace` in `v2/`
- Run `npm --prefix v2/desktop run typecheck` and `npm --prefix v2/desktop run build`
- Build native executable via `cargo build --release` / Tauri build
- Confirm v1 `server/`, `web/`, and `extension/` remain untouched and green
- Commit and push with formal engineering commit messages.
