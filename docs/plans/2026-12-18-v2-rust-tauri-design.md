# LANController v2 — Native Desktop Application & Rust Core Architecture

**Date:** 2026-12-18
**Status:** Approved for implementation

## 1. Objectives
1. **Native Desktop Application (`src-tauri/` + `desktop/`):** Replace browser-tab startup pairing with a standalone Windows desktop startup dashboard backed by Edge WebView2 (via Tauri v2), featuring system tray persistence, single-instance focus, QR pairing, PIN display, device permission controls, Cloudflare Tunnel controls, privacy microphone toggle, startup preferences, and live streaming diagnostics.
2. **Zero-Dependency Distribution:** Consolidate the PC backend into a single native Windows executable built with Rust (`rustc`/`cargo`, `x86_64-pc-windows-msvc`), eliminating Python runtime, `.venv`, and `pip` setup requirements for end users.
3. **High-Efficiency Media Pipeline (`crates/media`):** Address v1 screen frame-rate collapse (1–2 FPS under load) and audio stutter via native DXGI Desktop Duplication (true zero-copy idle skip + GDI fallback), latest-frame backpressure-controlled streaming with adaptive quality scaling, native WASAPI `float32` loopback capture with `[-1.0, 1.0]` clamping, and live capture/network telemetry.
4. **Full Protocol Compatibility:** Reuse the existing `web/` React PWA and `extension/` browser MV3 extension without breaking v1 Python backend (`server/`).

## 2. Workspace Structure (`v2/`)
- `v2/Cargo.toml`: Cargo workspace coordinating all Rust crates.
- `v2/crates/core`: Configuration persistence (`%APPDATA%\LANController\config.json` compatible with v1), Serde protocol models, PIN rate limiter, device approval queue & permissions, `ConnectionHub` (WebSocket broadcast + extension routing + per-device disconnect), pairing URL & QR PNG generation, async sleep timer scheduler, Cloudflare Tunnel process manager, and `axum` HTTP/WebSocket router matching v1 routes and payloads.
- `v2/crates/win`: `windows-rs` bindings for Win32 `SendInput` (mouse move/abs/click/drag/scroll, Unicode text, hotkeys), window enumeration & focusing, clipboard read/write & prompt paste, multi-monitor cursor teleport, power actions, CoreAudio master/per-session volume and output switching, WinRT SMTC media reading, and Windows `HKCU\...\Run` autostart management.
- `v2/crates/media`: Dedicated OS capture threads feeding lock-protected latest-frame slots (`DXGI` Desktop Duplication with `GDI BitBlt` fallback, `jpeg-encoder` SIMD JPEG encoding, adaptive resolution/quality throttling when send latency rises, zero-waste unchanged frame skip) and WASAPI shared-mode `float32` loopback capture with optional PC-controlled microphone mixing, 48 kHz stereo resampling, and `s16le`/`ulaw` packet emission. Exposes shared `MediaTelemetry` snapshots for the desktop dashboard.
- `v2/desktop`: React + TypeScript + Vite desktop dashboard UI loaded by Tauri WebView2.
- `v2/src-tauri`: Tauri v2 desktop shell, system tray menu, close-to-tray behavior, native IPC commands, and startup orchestration.

## 3. Compatibility & Security Guarantees
- Config JSON schema matches v1 (`device_token`, `extension_secret`, `approved_devices`, `require_device_approval`, `tunnel_enabled`, `mic_stream_enabled`, plus new optional `show_dashboard_on_startup` defaulting to `true`).
- Administrative endpoints remain restricted to loopback (`127.0.0.1` / `::1`) and reject proxied tunnel headers (`CF-Connecting-IP`, `X-Forwarded-For`).
- `/ws/extension` validates loopback source IP, allowed extension origins, and `extension_secret`.
- PC microphone streaming remains strictly disabled by default and toggleable only from the local PC desktop application/tray or loopback API.
- Commit messages, documentation, and UI copy follow formal, professional engineering conventions.
