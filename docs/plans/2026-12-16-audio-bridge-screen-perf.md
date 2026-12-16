# Audio Bridge & Zero-Waste Screen Streaming Implementation Plan

> **For Antigravity:** REQUIRED WORKFLOW: Use `.agent/workflows/execute-plan.md` to execute this plan in single-flow mode.

**Goal:** Add an app-wide low-latency PC-to-Phone Audio Bridge (`s16le` + 2:1 `µ-law` compact mode) decoupled from Screen tab, stop screen capture when nobody is watching, and upgrade screen streaming to DXGI (`dxcam`), SIMD `simplejpeg`, pipelined pause-aware WebSocket, and `<canvas>` rendering.

**Architecture:** Python FastAPI backend (`audio_stream.py`, `screen_stream.py`, `app.py`) drives low-latency `10 ms` WASAPI capture and DXGI/SIMD JPEG capture with automatic `mss`/`Pillow` fallbacks and concurrent WS pause/resume control. React PWA (`useAudioBridge.ts`, `App.tsx`, `ScreenView.tsx`) lifts `/ws/audio` to root state with MediaSession + AudioWorklet/tight-jitter WebAudio scheduling and moves `/ws/screen` to direct `<canvas>` `createImageBitmap` rendering with `visibilitychange` auto-pause.

**Tech Stack:** Python 3.12, FastAPI, `dxcam`, `simplejpeg`, `numpy`, `PyAudioWPatch`, `audioop`/LUT, React 18, TypeScript, Vite, WebAudio, Vitest, pytest.

---

### Task 1: Low-Latency 10 ms Audio Stream & µ-law Compact Codec

**Files:**
- Modify: `server/audio_stream.py`
- Modify: `server/app.py:509-554`
- Test: `server/tests/test_audio_stream.py`

**Step 1: Write the failing test**

Add tests in `server/tests/test_audio_stream.py` verifying `encode_ulaw` halves `s16le` byte length and preserves waveform trend (`0`, `+16000`, `-16000`), and `/ws/audio?codec=ulaw` sends `"format": "ulaw"`, `"chunkMs": 10`, and encoded byte chunks.

**Step 2: Run test to verify it fails**

Run: `.venv\Scripts\python.exe -m pytest server/tests/test_audio_stream.py -v`
Expected: FAIL (`ImportError: cannot import name 'encode_ulaw'`).

**Step 3: Write minimal implementation**

- Add `encode_ulaw(pcm16: bytes) -> bytes` and `decode_ulaw(ulaw: bytes) -> bytes` in `server/audio_stream.py` (using `audioop.lin2ulaw` / `audioop.ulaw2lin` when available with pure LUT fallback).
- Add `chunk_ms: int = 10` to `stream_wasapi_loopback_pcm` (`frames_per_buffer = max(128, int(rate * chunk_ms / 1000.0))`, queue `maxsize=8`, tighter `max_mic_buf = 100 ms`).
- Support optional `codec: str = Query("s16le")` (`"s16le"` or `"ulaw"`) on `/ws/audio` in `server/app.py`, sending `"format": codec`, `"chunkMs": 10` in `audio:meta` and encoding outgoing chunks when `codec == "ulaw"`.

**Step 4: Run test to verify it passes**

Run: `.venv\Scripts\python.exe -m pytest server/tests/test_audio_stream.py -v`
Expected: PASS

**Step 5: Commit**

`git add server/audio_stream.py server/app.py server/tests/test_audio_stream.py`
`git commit -m "feat(audio): 10ms low-latency loopback and u-law compact codec"`

---

### Task 2: DXGI + simplejpeg Screen Capture & Unchanged-Frame Skip

**Files:**
- Modify: `server/requirements.txt`
- Modify: `server/screen_stream.py`
- Test: `server/tests/test_screen_stream.py`

**Step 1: Write the failing test**

Add tests in `server/tests/test_screen_stream.py` verifying:
1. `capture_monitor_frame(..., skip_if_unchanged=True, prev_state=state)` captures frame 1 and returns `{"unchanged": True, "cursor": ..., "monitor": ..., "monitors": ...}` without `"jpeg"` on identical desktop pixels in frame 2.
2. When DXGI grab raises or fails, `capture_monitor_frame` seamlessly falls back to `mss` and still returns valid JPEG starting with `b"\xff\xd8\xff"`.
3. `encode_bgra_frame` produces valid JPEG via `simplejpeg` (and matches `Pillow` fallback behavior).

**Step 2: Run test to verify it fails**

Run: `.venv\Scripts\python.exe -m pytest server/tests/test_screen_stream.py -v`
Expected: FAIL with unexpected keyword argument / missing symbol.

**Step 3: Write minimal implementation**

- Install `dxcam>=0.3.0`, `simplejpeg>=1.10.1`, `numpy>=2.0.0` in `.venv` and add to `server/requirements.txt`.
- Implement DXGI camera management (`_get_dxgi_camera`) + automatic `mss` fallback with error cooldown, `encode_bgra_frame` via `simplejpeg.encode_jpeg(..., colorspace="BGRX")` + `Pillow` resize/fallback, and `skip_if_unchanged` detection (`prev_state["hash"]` / DXGI `None` idle detection) while preserving 3-arg backwards compatibility.

**Step 4: Run test to verify it passes**

Run: `.venv\Scripts\python.exe -m pytest server/tests/test_screen_stream.py -v`
Expected: PASS

**Step 5: Commit**

`git add server/requirements.txt server/screen_stream.py server/tests/test_screen_stream.py`
`git commit -m "feat(screen): add DXGI capture, simplejpeg SIMD encoding, and idle frame skip"`

---

### Task 3: Pause-Aware Pipelined `/ws/screen` WebSocket Loop

**Files:**
- Modify: `server/app.py:427-508`
- Test: `server/tests/test_screen_stream.py`

**Step 1: Write the failing test**

Add tests in `server/tests/test_screen_stream.py` for:
1. Sending `{"type": "pause"}` stops `screen_provider` invocations; sending `{"type": "resume"}` resumes frame delivery.
2. When `screen_provider` yields `{"unchanged": True, ...}`, server emits zero JPEG byte frames and forwards `screen:meta` only when cursor changed.

**Step 2: Run test to verify it fails**

Run: `.venv\Scripts\python.exe -m pytest server/tests/test_screen_stream.py -v`
Expected: FAIL because `pause` is ignored while blocked or treated as `next`.

**Step 3: Write minimal implementation**

Refactor `ws_screen` in `server/app.py` to run a concurrent JSON control reader task (`pause`, `resume`, `next`, live `maxWidth`/`quality`/`fps`/`monitor`) synchronized with `asyncio.Event` (`unpaused_event`, `next_event`, `first_frame` / `force_keyframe`) and passing `skip_if_unchanged` + `prev_state` when `screen_provider` accepts them (`inspect.signature` preserved for simple 3-arg test mocks).

**Step 4: Run test to verify it passes**

Run: `.venv\Scripts\python.exe -m pytest server/tests/test_screen_stream.py -v`
Expected: PASS

**Step 5: Commit**

`git add server/app.py server/tests/test_screen_stream.py`
`git commit -m "feat(ws): add immediate pause/resume and idle-skip pipelining on /ws/screen"`

---

### Task 4: Persistent AudioBridge Hook & App Header Control

**Files:**
- Create: `web/src/hooks/useAudioBridge.ts`
- Modify: `web/src/i18n.ts`
- Modify: `web/src/App.tsx`
- Test: `web/tests/useAudioBridge.test.tsx`

**Step 1: Write the failing test**

Create `web/tests/useAudioBridge.test.tsx` testing:
1. `decodeUlawSample` / `decodeAudioChunk` accuracy for `s16le` and `ulaw`.
2. Root `App` Audio Bridge toggle mounts `/ws/audio` independently of `Screen` tab, preserves active stream when switching tabs (`remote` -> `trackpad` -> `system`), and switches cleanly between `s16le` and `ulaw`.

**Step 2: Run test to verify it fails**

Run: `npm --prefix web test -- --run tests/useAudioBridge.test.tsx`
Expected: FAIL (`Cannot find module '../src/hooks/useAudioBridge'`).

**Step 3: Write minimal implementation**

Implement `web/src/hooks/useAudioBridge.ts` (synchronous iOS WebAudio + silent WAV unlock, `navigator.mediaSession` play/pause/stop handlers, `AudioWorklet` on HTTPS Secure Context with plain-HTTP tight `20–85 ms` `AudioContext` fallback, `µ-law` LUT decoder), add localized strings in `web/src/i18n.ts`, and add persistent Audio Bridge button & collapsible compact bar in `web/src/App.tsx`.

**Step 4: Run test to verify it passes**

Run: `npm --prefix web test -- --run tests/useAudioBridge.test.tsx`
Expected: PASS

**Step 5: Commit**

`git add web/src/hooks/useAudioBridge.ts web/src/i18n.ts web/src/App.tsx web/tests/useAudioBridge.test.tsx`
`git commit -m "feat(web): add persistent PC-to-phone AudioBridge with u-law mode and MediaSession"`

---

### Task 5: ScreenView Canvas Renderer, Auto-Pause & Shared AudioBridge Wiring

**Files:**
- Modify: `web/src/components/ScreenView.tsx`
- Modify: `web/src/i18n.ts`
- Modify: `web/src/App.tsx:196-205`
- Test: `web/tests/Views.test.tsx`

**Step 1: Write the failing test**

Extend `web/tests/Views.test.tsx` to verify:
1. Clicking Pause Screen ("Pause Screen" / "Ekranı Duraklat") sends `{"type": "pause"}` on `/ws/screen` and shows paused overlay; clicking Resume sends `{"type": "resume"}`.
2. Triggering `document.visibilityState = "hidden"` + `visibilitychange` automatically sends `{"type": "pause"}`, and returning sends `{"type": "resume"}` (unless manually paused).
3. `ScreenView` integrates shared `audioBridge` prop cleanly and renders `<canvas>` screen surface.

**Step 2: Run test to verify it fails**

Run: `npm --prefix web test -- --run tests/Views.test.tsx`
Expected: FAIL (`Pause Screen` button not found).

**Step 3: Write minimal implementation**

- Refactor `ScreenView.tsx` video surface from per-frame `URL.createObjectURL` + `<img>` React state to `<canvas>` + `createImageBitmap` (with `Image` fallback when `createImageBitmap` is unavailable in JSDOM), sending `{"type": "next", ...}` immediately on binary frame arrival.
- Add `manualPaused` state + Pause/Resume button in Normal and Fullscreen HUD + `document.visibilitychange` listener sending `pause`/`resume` on `/ws/screen`.
- Accept optional `audioBridge?: AudioBridgeController` prop on `ScreenView` (wired from `App.tsx`, with local fallback hook when omitted).

**Step 4: Run test to verify it passes**

Run: `npm --prefix web test -- --run tests/Views.test.tsx`
Expected: PASS

**Step 5: Commit**

`git add web/src/components/ScreenView.tsx web/src/i18n.ts web/src/App.tsx web/tests/Views.test.tsx`
`git commit -m "feat(web): canvas screen renderer, auto visibility pause, and shared AudioBridge"`

---

### Task 6: Installer Health Check & Full End-to-End Verification

**Files:**
- Modify: `scripts/install.ps1:158,187`
- Update: `docs/plans/task.md`

**Step 1: Update installer import check**

Update `scripts/install.ps1` lines 158 and 187 import check to verify `numpy, simplejpeg, dxcam` alongside `uvicorn, fastapi, pystray, pycaw, mss, pyaudiowpatch`.

**Step 2: Verify AST, full test suites, typecheck, build, and capture benchmark**

Run:
1. `.venv\Scripts\python.exe -m pytest server/tests -v`
2. `npm --prefix web run typecheck`
3. `npm --prefix web test -- --run`
4. `npm --prefix web run build`
5. PowerShell AST check on `scripts/install.ps1`
6. Live desktop `capture_monitor_frame` FPS check verifying DXGI + `simplejpeg` speed and `skip_if_unchanged=True`.

**Step 3: Commit**

`git add scripts/install.ps1 docs/plans/task.md`
`git commit -m "chore(install): update venv health check for dxcam, simplejpeg, numpy"`
