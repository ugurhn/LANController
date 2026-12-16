| Task | Status | Notes |
| --- | --- | --- |
| Design doc (`docs/plans/2026-12-16-audio-bridge-screen-perf-design.md`) | done | Approved Option A |
| Task 1: Backend 10 ms Audio + µ-law (`audio_stream.py`, `app.py`) | done | Verified 5/5 pytest pass + G.711 byte parity |
| Task 2: Backend DXGI + simplejpeg + idle skip (`screen_stream.py`) | done | Verified 7/7 pytest pass + 108.9 FPS @ 1080p |
| Task 3: Backend pause-aware `/ws/screen` (`app.py`) | done | Verified 43/43 backend pytest pass |
| Task 4: Frontend persistent `useAudioBridge` + header UI (`App.tsx`) | done | Verified 17/17 vitest + tsc clean |
| Task 5: Frontend `<canvas>` screen + auto-pause (`ScreenView.tsx`) | done | Verified 18/18 vitest + vite build clean |
| Task 6: Installer check + full verification (`install.ps1`) | done | Verified 43/43 pytest + PS AST + BOM checks |
