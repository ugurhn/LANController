# LANController Implementation Plan

> **For Antigravity:** REQUIRED WORKFLOW: Use `.agent/workflows/execute-plan.md` to execute this plan in single-flow mode.

**Goal:** Build a zero-install iPhone OLED PWA remote controller backed by a Windows Python engine and an Opera GX Manifest V3 extension capable of sub-5ms trackpad/keyboard input, system audio/power control, and deep cross-origin iframe video, chapter, subtitle, ad-skip, and episode control.

**Architecture:** Three decoupled components communicate over WebSockets: (1) a Windows Python `FastAPI` + `uvicorn` server with `ctypes` Win32 `SendInput`, `pycaw` CoreAudio, WinRT SMTC fallback, `mss` Cursor Loupe, Sleep Timer, and `pystray` QR pairing; (2) an Opera GX MV3 TypeScript extension injecting `all_frames` sensors (`ISOLATED` + `MAIN` world) and a top-frame semantic episode/source extractor into every tab and nested iframe; and (3) a React/Vite/Tailwind OLED-dark PWA served directly from the Python server on LAN.

**Tech Stack:** Python 3.12 (`fastapi`, `uvicorn[standard]`, `pydantic`, `pycaw`, `comtypes`, `psutil`, `pystray`, `pillow`, `qrcode`, `mss`, `winrt-Windows.Media.Control`, `pytest`, `httpx`), TypeScript + Vite (`vitest`, `jsdom`, Chrome MV3 APIs), React 19 + Tailwind CSS + `@phosphor-icons/react`.

---

### Task 1: Python Server Scaffolding, Persistent Config & QR Pairing

**Files:**
- Create: `server/requirements.txt`
- Create: `server/__init__.py`
- Create: `server/config.py`
- Create: `server/pairing.py`
- Test: `server/tests/__init__.py`
- Test: `server/tests/test_config_pairing.py`

**Step 1: Write the failing test**

```python
# server/tests/test_config_pairing.py
from pathlib import Path
from server.config import ServerConfig, load_or_create_config
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def test_load_or_create_config_persists_tokens(tmp_path: Path):
    cfg_path = tmp_path / "config.json"
    cfg1 = load_or_create_config(cfg_path)
    assert len(cfg1.device_token) >= 24
    assert len(cfg1.extension_secret) >= 24
    assert cfg1.port == 8765

    cfg2 = load_or_create_config(cfg_path)
    assert cfg2.device_token == cfg1.device_token
    assert cfg2.extension_secret == cfg1.extension_secret


def test_pairing_url_and_qr_png():
    url = build_pairing_url("192.168.1.42", 8765, "tok123")
    assert url == "http://192.168.1.42:8765/?token=tok123"
    png = generate_qr_png_bytes(url)
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    ip = get_lan_ip()
    assert isinstance(ip, str) and len(ip) >= 7
```

**Step 2: Run test to verify it fails**

Run: `python -m pytest server/tests/test_config_pairing.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'server'` or `ImportError`

**Step 3: Write minimal implementation**

```text
# server/requirements.txt
fastapi>=0.115.0
uvicorn[standard]>=0.32.0
pydantic>=2.10.0
pycaw>=20240210
comtypes>=1.4.8
psutil>=6.1.0
pystray>=0.19.5
pillow>=11.0.0
qrcode>=8.0
mss>=10.0.0
winrt-Windows.Foundation>=3.1.0
winrt-Windows.Media.Control>=3.1.0
pytest>=8.3.0
httpx>=0.28.0
```

```python
# server/__init__.py
"""LANController PC Core Engine."""
```

```python
# server/tests/__init__.py
```

```python
# server/config.py
from __future__ import annotations

import json
import os
import secrets
from pathlib import Path
from pydantic import BaseModel, Field


def default_config_path() -> Path:
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "LANController" / "config.json"
    return Path.cwd() / ".lancontroller.json"


class ServerConfig(BaseModel):
    host: str = "0.0.0.0"
    port: int = 8765
    device_token: str = Field(default_factory=lambda: secrets.token_urlsafe(24))
    extension_secret: str = Field(default_factory=lambda: secrets.token_urlsafe(24))
    auto_close_popups: bool = False
    trackpad_sensitivity: float = 1.35


def load_or_create_config(path: Path | None = None) -> ServerConfig:
    target = path or default_config_path()
    if target.exists():
        raw = json.loads(target.read_text(encoding="utf-8"))
        cfg = ServerConfig.model_validate(raw)
        return cfg

    cfg = ServerConfig()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")
    return cfg


def rotate_device_token(path: Path | None = None) -> ServerConfig:
    target = path or default_config_path()
    cfg = load_or_create_config(target)
    cfg.device_token = secrets.token_urlsafe(24)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")
    return cfg
```

```python
# server/pairing.py
from __future__ import annotations

import io
import socket
import qrcode


def get_lan_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("10.255.255.255", 1))
        ip = sock.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    finally:
        sock.close()

    try:
        hostname = socket.gethostname()
        ip = socket.gethostbyname(hostname)
        if ip:
            return ip
    except OSError:
        pass
    return "127.0.0.1"


def build_pairing_url(ip: str, port: int, token: str) -> str:
    return f"http://{ip}:{port}/?token={token}"


def generate_qr_png_bytes(data: str) -> bytes:
    img = qrcode.make(data)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
```

**Step 4: Install server dependencies & run test to verify it passes**

Run: `python -m pip install -r server/requirements.txt; python -m pytest server/tests/test_config_pairing.py -v`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add server/requirements.txt server/__init__.py server/config.py server/pairing.py server/tests/__init__.py server/tests/test_config_pairing.py
git commit -m "feat(server): add config persistence and QR LAN pairing"
```

---

### Task 2: Typed WebSocket Protocol & Hub Routing

**Files:**
- Create: `server/protocol.py`
- Create: `server/hub.py`
- Create: `server/app.py`
- Test: `server/tests/test_hub.py`

**Step 1: Write the failing test**

```python
# server/tests/test_hub.py
from fastapi.testclient import TestClient
from server.app import create_app
from server.config import ServerConfig


def test_client_requires_valid_token():
    cfg = ServerConfig(device_token="secret-phone", extension_secret="secret-ext")
    app = create_app(cfg)
    client = TestClient(app)

    assert client.get("/api/health").json()["status"] == "ok"

    try:
        with client.websocket_connect("/ws/client?token=wrong"):
            assert False, "Expected unauthorized websocket rejection"
    except Exception:
        pass


def test_extension_media_state_broadcasts_to_phone_and_routes_command():
    cfg = ServerConfig(device_token="secret-phone", extension_secret="secret-ext")
    app = create_app(cfg)
    client = TestClient(app)

    with client.websocket_connect("/ws/client?token=secret-phone") as phone_ws:
        init_msg = phone_ws.receive_json()
        assert init_msg["type"] == "state:snapshot"

        with client.websocket_connect("/ws/extension?secret=secret-ext") as ext_ws:
            ext_ws.send_json({
                "type": "ext:state",
                "payload": {
                    "connected": True,
                    "media": {
                        "source": "opera",
                        "tabId": 10,
                        "frameId": 0,
                        "title": "Test Film",
                        "site": "hdfilmcehennemi",
                        "paused": False,
                        "currentTime": 120.5,
                        "duration": 5400.0,
                        "playbackRate": 1.0,
                        "volume": 1.0,
                        "muted": False,
                        "canSeek": True,
                        "skipAdAvailable": False,
                        "episodes": [],
                        "sources": [],
                        "subtitles": [],
                        "qualities": [],
                        "chapters": [],
                    },
                    "tabs": [],
                    "popupCount": 0,
                },
            })

            phone_update = phone_ws.receive_json()
            assert phone_update["type"] == "state:media"
            assert phone_update["payload"]["title"] == "Test Film"

            phone_ws.send_json({
                "type": "media:command",
                "payload": {"action": "seekDelta", "value": 10},
            })
            routed = ext_ws.receive_json()
            assert routed["type"] == "media:command"
            assert routed["payload"]["action"] == "seekDelta"
            assert routed["payload"]["value"] == 10
```

**Step 2: Run test to verify it fails**

Run: `python -m pytest server/tests/test_hub.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'server.app'`

**Step 3: Write minimal implementation**

```python
# server/protocol.py
from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class EpisodeItem(BaseModel):
    id: str
    label: str
    active: bool = False
    href: str | None = None


class SourceItem(BaseModel):
    id: str
    label: str
    active: bool = False


class TrackItem(BaseModel):
    id: str
    label: str
    active: bool = False


class ChapterItem(BaseModel):
    title: str
    startTime: float


class MediaState(BaseModel):
    source: Literal["opera", "smtc", "none"] = "none"
    tabId: int | None = None
    frameId: int | None = None
    title: str = ""
    site: str = ""
    paused: bool = True
    currentTime: float = 0.0
    duration: float = 0.0
    playbackRate: float = 1.0
    volume: float = 1.0
    muted: bool = False
    canSeek: bool = False
    skipAdAvailable: bool = False
    episodes: list[EpisodeItem] = Field(default_factory=list)
    sources: list[SourceItem] = Field(default_factory=list)
    subtitles: list[TrackItem] = Field(default_factory=list)
    qualities: list[TrackItem] = Field(default_factory=list)
    chapters: list[ChapterItem] = Field(default_factory=list)
    hasNextEpisode: bool = False
    hasPrevEpisode: bool = False
    playerKind: str = "html5"


class BrowserTab(BaseModel):
    id: int
    title: str
    url: str
    active: bool = False
    audible: bool = False
    muted: bool = False
    favIconUrl: str | None = None
    isPopupCandidate: bool = False


class AudioSessionInfo(BaseModel):
    pid: int
    name: str
    volume: float
    muted: bool


class AudioOutputDevice(BaseModel):
    id: str
    name: str
    active: bool = False


class AudioState(BaseModel):
    masterVolume: float = 1.0
    masterMuted: bool = False
    sessions: list[AudioSessionInfo] = Field(default_factory=list)
    outputs: list[AudioOutputDevice] = Field(default_factory=list)


class SleepTimerState(BaseModel):
    active: bool = False
    remainingSeconds: int = 0
    action: Literal["monitor_off", "lock", "sleep"] = "monitor_off"


class Envelope(BaseModel):
    type: str
    payload: dict[str, Any] = Field(default_factory=dict)
```

```python
# server/hub.py
from __future__ import annotations

from typing import Any, Callable, Awaitable
from fastapi import WebSocket
from server.protocol import AudioState, BrowserTab, MediaState, SleepTimerState


ActionDispatcher = Callable[[str, dict[str, Any]], Awaitable[None]]


class HubState:
    def __init__(self) -> None:
        self.extension_connected: bool = False
        self.media: MediaState = MediaState()
        self.tabs: list[BrowserTab] = []
        self.popup_count: int = 0
        self.audio: AudioState = AudioState()
        self.sleep_timer: SleepTimerState = SleepTimerState()


class ConnectionHub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self.extension: WebSocket | None = None
        self.state = HubState()
        self.system_handler: ActionDispatcher | None = None

    async def register_client(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)
        await ws.send_json({
            "type": "state:snapshot",
            "payload": {
                "extensionConnected": self.state.extension_connected,
                "media": self.state.media.model_dump(),
                "tabs": [t.model_dump() for t in self.state.tabs],
                "popupCount": self.state.popup_count,
                "audio": self.state.audio.model_dump(),
                "sleepTimer": self.state.sleep_timer.model_dump(),
            },
        })

    def unregister_client(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def register_extension(self, ws: WebSocket) -> None:
        await ws.accept()
        self.extension = ws
        self.state.extension_connected = True
        await self.broadcast_clients({"type": "state:extension", "payload": {"connected": True}})

    async def unregister_extension(self, ws: WebSocket) -> None:
        if self.extension is ws:
            self.extension = None
            self.state.extension_connected = False
            self.state.media = MediaState()
            self.state.tabs = []
            self.state.popup_count = 0
            await self.broadcast_clients({"type": "state:extension", "payload": {"connected": False}})

    async def broadcast_clients(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    async def send_to_extension(self, message: dict[str, Any]) -> bool:
        if not self.extension:
            return False
        try:
            await self.extension.send_json(message)
            return True
        except Exception:
            await self.unregister_extension(self.extension)
            return False

    async def handle_extension_message(self, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type", "")
        payload = msg.get("payload", {})
        if msg_type == "ext:state":
            media_raw = payload.get("media")
            if media_raw is not None:
                self.state.media = MediaState.model_validate(media_raw)
                await self.broadcast_clients({"type": "state:media", "payload": self.state.media.model_dump()})
            if "tabs" in payload:
                self.state.tabs = [BrowserTab.model_validate(t) for t in payload["tabs"]]
                self.state.popup_count = int(payload.get("popupCount", 0))
                await self.broadcast_clients({
                    "type": "state:tabs",
                    "payload": {
                        "tabs": [t.model_dump() for t in self.state.tabs],
                        "popupCount": self.state.popup_count,
                    },
                })
        elif msg_type == "ext:fullscreen_fallback" and self.system_handler:
            await self.system_handler("system:fullscreen_fallback", payload)
        elif msg_type == "ext:pong":
            pass

    async def handle_client_message(self, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type", "")
        payload = msg.get("payload", {})
        if msg_type.startswith(("media:", "tabs:", "browser:")):
            sent = await self.send_to_extension({"type": msg_type, "payload": payload})
            if not sent and self.system_handler:
                await self.system_handler(msg_type, payload)
        elif self.system_handler:
            await self.system_handler(msg_type, payload)
```

```python
# server/app.py
from __future__ import annotations

from pathlib import Path
from typing import Callable
from fastapi import FastAPI, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from server.config import ServerConfig, load_or_create_config
from server.hub import ActionDispatcher, ConnectionHub
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def create_app(
    config: ServerConfig | None = None,
    system_handler: ActionDispatcher | None = None,
    loupe_provider: Callable[[], bytes | None] | None = None,
    static_dir: Path | None = None,
) -> FastAPI:
    cfg = config or load_or_create_config()
    hub = ConnectionHub()
    hub.system_handler = system_handler

    app = FastAPI(title="LANController", version="1.0.0")
    app.state.config = cfg
    app.state.hub = hub

    @app.get("/api/health")
    async def health():
        return {
            "status": "ok",
            "extensionConnected": hub.state.extension_connected,
            "clients": len(hub.clients),
        }

    @app.get("/api/pair")
    async def pair_info(request_host: str | None = None):
        ip = request_host or get_lan_ip()
        url = build_pairing_url(ip, cfg.port, cfg.device_token)
        return {"url": url, "ip": ip, "port": cfg.port}

    @app.get("/api/pair/qr")
    async def pair_qr():
        url = build_pairing_url(get_lan_ip(), cfg.port, cfg.device_token)
        return Response(content=generate_qr_png_bytes(url), media_type="image/png")

    @app.get("/api/loupe")
    async def loupe(token: str = Query("")):
        if token != cfg.device_token:
            raise HTTPException(status_code=403, detail="Invalid token")
        if not loupe_provider:
            raise HTTPException(status_code=503, detail="Loupe unavailable")
        data = loupe_provider()
        if not data:
            raise HTTPException(status_code=503, detail="Capture failed")
        return Response(content=data, media_type="image/jpeg")

    @app.websocket("/ws/client")
    async def ws_client(ws: WebSocket, token: str = Query("")):
        if token != cfg.device_token:
            await ws.close(code=4403)
            return
        await hub.register_client(ws)
        try:
            while True:
                msg = await ws.receive_json()
                await hub.handle_client_message(msg)
        except WebSocketDisconnect:
            hub.unregister_client(ws)

    @app.websocket("/ws/extension")
    async def ws_extension(ws: WebSocket, secret: str = Query("")):
        client_host = ws.client.host if ws.client else ""
        if client_host not in ("127.0.0.1", "::1", "testclient"):
            await ws.close(code=4403)
            return
        if secret and secret != cfg.extension_secret:
            await ws.close(code=4403)
            return
        await hub.register_extension(ws)
        try:
            while True:
                msg = await ws.receive_json()
                await hub.handle_extension_message(msg)
        except WebSocketDisconnect:
            await hub.unregister_extension(ws)

    resolved_static = static_dir or (Path(__file__).parent / "static")
    if resolved_static.exists() and (resolved_static / "index.html").exists():
        assets_dir = resolved_static / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/")
        async def serve_index():
            return FileResponse(resolved_static / "index.html")

        @app.get("/{full_path:path}")
        async def serve_static_fallback(full_path: str):
            candidate = (resolved_static / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(resolved_static.resolve()):
                return FileResponse(candidate)
            return FileResponse(resolved_static / "index.html")

    return app
```

**Step 4: Run test to verify it passes**

Run: `python -m pytest server/tests/test_hub.py -v`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add server/protocol.py server/hub.py server/app.py server/tests/test_hub.py
git commit -m "feat(server): add typed WebSocket protocol and FastAPI routing hub"
```

---

### Task 3: Win32 Low-Latency Input, Unicode Keyboard, Window Manager & Power

**Files:**
- Create: `server/win32_input.py`
- Test: `server/tests/test_win32_input.py`

**Step 1: Write the failing test**

```python
# server/tests/test_win32_input.py
from server.win32_input import KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, build_unicode_inputs, Win32Controller


def test_build_unicode_inputs_supports_turkish_chars():
    inputs = build_unicode_inputs("ğüşiöçİĞÜŞÖÇ")
    # 12 BMP chars -> 24 events (key down + key up each)
    assert len(inputs) == 24
    assert inputs[0].ki.dwFlags == KEYEVENTF_UNICODE
    assert inputs[0].ki.wScan == ord("ğ")
    assert inputs[1].ki.dwFlags == (KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)


def test_mouse_move_invokes_sender_with_delta():
    sent = []
    ctrl = Win32Controller(sender=lambda arr: sent.extend(arr))
    ctrl.move_mouse(12, -8)
    assert len(sent) == 1
    assert sent[0].mi.dx == 12
    assert sent[0].mi.dy == -8
```

**Step 2: Run test to verify it fails**

Run: `python -m pytest server/tests/test_win32_input.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'server.win32_input'`

**Step 3: Write minimal implementation**

```python
# server/win32_input.py
from __future__ import annotations

import ctypes
from ctypes import wintypes
from typing import Callable

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_HWHEEL = 0x01000

KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

VK_MAP = {
    "backspace": 0x08,
    "tab": 0x09,
    "enter": 0x0D,
    "shift": 0x10,
    "ctrl": 0x11,
    "alt": 0x12,
    "escape": 0x1B,
    "esc": 0x1B,
    "space": 0x20,
    "left": 0x25,
    "up": 0x26,
    "right": 0x27,
    "down": 0x28,
    "delete": 0x2E,
    "win": 0x5B,
    "f": 0x46,
    "w": 0x57,
    "d": 0x44,
    "f11": 0x7A,
    "media_play_pause": 0xB3,
    "media_next": 0xB0,
    "media_prev": 0xB1,
    "volume_mute": 0xAD,
    "volume_down": 0xAE,
    "volume_up": 0xAF,
}


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUT_UNION)]


def _default_send_inputs(items: list[INPUT]) -> None:
    if not items:
        return
    arr = (INPUT * len(items))(*items)
    ctypes.windll.user32.SendInput(len(items), arr, ctypes.sizeof(INPUT))


def build_unicode_inputs(text: str) -> list[INPUT]:
    events: list[INPUT] = []
    utf16 = text.encode("utf-16-le")
    for i in range(0, len(utf16), 2):
        code_unit = int.from_bytes(utf16[i : i + 2], "little")
        events.append(INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(0, code_unit, KEYEVENTF_UNICODE, 0, None)))
        events.append(INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(0, code_unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, None)))
    return events


class Win32Controller:
    def __init__(self, sender: Callable[[list[INPUT]], None] | None = None) -> None:
        self._send = sender or _default_send_inputs

    def move_mouse(self, dx: int, dy: int) -> None:
        if dx == 0 and dy == 0:
            return
        self._send([INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dx, dy, 0, MOUSEEVENTF_MOVE, 0, None))])

    def click(self, button: str = "left", double: bool = False) -> None:
        mapping = {
            "left": (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            "right": (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            "middle": (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        }
        down, up = mapping.get(button, mapping["left"])
        seq = [
            INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, down, 0, None)),
            INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, up, 0, None)),
        ]
        if double:
            seq = seq + seq
        self._send(seq)

    def mouse_down(self, button: str = "left") -> None:
        flag = MOUSEEVENTF_RIGHTDOWN if button == "right" else MOUSEEVENTF_LEFTDOWN
        self._send([INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, flag, 0, None))])

    def mouse_up(self, button: str = "left") -> None:
        flag = MOUSEEVENTF_RIGHTUP if button == "right" else MOUSEEVENTF_LEFTUP
        self._send([INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, 0, flag, 0, None))])

    def scroll(self, dx: int = 0, dy: int = 0) -> None:
        items: list[INPUT] = []
        if dy:
            items.append(INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, ctypes.c_uint32(dy).value, MOUSEEVENTF_WHEEL, 0, None)))
        if dx:
            items.append(INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(0, 0, ctypes.c_uint32(dx).value, MOUSEEVENTF_HWHEEL, 0, None)))
        self._send(items)

    def type_text(self, text: str) -> None:
        self._send(build_unicode_inputs(text))

    def press_hotkey(self, keys: list[str]) -> None:
        vks = [VK_MAP[k.lower()] for k in keys if k.lower() in VK_MAP]
        if not vks:
            return
        downs = [INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(vk, 0, 0, 0, None)) for vk in vks]
        ups = [INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(vk, 0, KEYEVENTF_KEYUP, 0, None)) for vk in reversed(vks)]
        self._send(downs + ups)

    def list_windows(self) -> list[dict]:
        user32 = ctypes.windll.user32
        windows: list[dict] = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def enum_cb(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
            if title and title != "Program Manager":
                windows.append({"hwnd": int(hwnd), "title": title})
            return True

        user32.EnumWindows(enum_cb, 0)
        return windows

    def focus_window(self, hwnd: int) -> bool:
        user32 = ctypes.windll.user32
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        fg = user32.GetForegroundWindow()
        cur_tid = ctypes.windll.kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
        if fg_tid and fg_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, fg_tid, True)
        ok = bool(user32.SetForegroundWindow(hwnd))
        if fg_tid and fg_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, fg_tid, False)
        return ok

    def focus_opera(self) -> bool:
        for win in self.list_windows():
            if "opera" in win["title"].lower():
                return self.focus_window(win["hwnd"])
        return False

    def list_monitors(self) -> list[dict]:
        user32 = ctypes.windll.user32
        monitors: list[dict] = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
        def mon_cb(_hmon, _hdc, rect_ptr, _lparam):
            r = rect_ptr.contents
            monitors.append({"left": r.left, "top": r.top, "right": r.right, "bottom": r.bottom})
            return True

        user32.EnumDisplayMonitors(None, None, mon_cb, 0)
        return monitors

    def teleport_cursor_next_monitor(self) -> bool:
        monitors = self.list_monitors()
        if len(monitors) < 2:
            return False
        pt = wintypes.POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
        cur_idx = 0
        for idx, m in enumerate(monitors):
            if m["left"] <= pt.x < m["right"] and m["top"] <= pt.y < m["bottom"]:
                cur_idx = idx
                break
        nxt = monitors[(cur_idx + 1) % len(monitors)]
        cx = (nxt["left"] + nxt["right"]) // 2
        cy = (nxt["top"] + nxt["bottom"]) // 2
        return bool(ctypes.windll.user32.SetCursorPos(cx, cy))

    def get_cursor_pos(self) -> tuple[int, int]:
        pt = wintypes.POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
        return int(pt.x), int(pt.y)

    def power_action(self, action: str) -> None:
        user32 = ctypes.windll.user32
        if action == "monitor_off":
            user32.SendMessageW(0xFFFF, 0x0112, 0xF170, 2)
        elif action == "lock":
            user32.LockWorkStation()
        elif action == "sleep":
            ctypes.windll.powrprof.SetSuspendState(False, True, False)
```

**Step 4: Run test to verify it passes**

Run: `python -m pytest server/tests/test_win32_input.py -v`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add server/win32_input.py server/tests/test_win32_input.py
git commit -m "feat(server): add Win32 SendInput mouse/Unicode keyboard and window/power controls"
```

---

### Task 4: Windows CoreAudio Engine & SMTC Media Fallback

**Files:**
- Create: `server/audio.py`
- Create: `server/smtc.py`
- Test: `server/tests/test_audio_smtc.py`

**Step 1: Write the failing test**

```python
# server/tests/test_audio_smtc.py
from server.audio import clamp_volume, normalize_process_label


def test_clamp_volume_and_process_label():
    assert clamp_volume(-0.2) == 0.0
    assert clamp_volume(1.5) == 1.0
    assert clamp_volume(0.45) == 0.45
    assert normalize_process_label("opera.exe") == "Opera GX"
    assert normalize_process_label("Discord.exe") == "Discord"
```

**Step 2: Run test to verify it fails**

Run: `python -m pytest server/tests/test_audio_smtc.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'server.audio'`

**Step 3: Write minimal implementation**

```python
# server/audio.py
from __future__ import annotations

import ctypes
from comtypes import CLSCTX_ALL, CoCreateInstance, CoInitialize, CoUninitialize, GUID
from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume
from server.protocol import AudioOutputDevice, AudioSessionInfo, AudioState


def clamp_volume(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def normalize_process_label(proc_name: str) -> str:
    clean = proc_name.removesuffix(".exe").removesuffix(".EXE")
    if clean.lower() == "opera":
        return "Opera GX"
    return clean[:1].upper() + clean[1:] if clean else "System"


class WindowsAudioEngine:
    def _with_com(self, fn):
        CoInitialize()
        try:
            return fn()
        finally:
            CoUninitialize()

    def get_state(self) -> AudioState:
        def _read():
            master_vol = 1.0
            master_muted = False
            try:
                speakers = AudioUtilities.GetSpeakers()
                iface = speakers.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
                ep = iface.QueryInterface(IAudioEndpointVolume)
                master_vol = float(ep.GetMasterVolumeLevelScalar())
                master_muted = bool(ep.GetMute())
            except Exception:
                pass

            sessions_out: list[AudioSessionInfo] = []
            seen_pids: set[int] = set()
            try:
                for session in AudioUtilities.GetAllSessions():
                    if not session.Process or session.ProcessId in seen_pids:
                        continue
                    seen_pids.add(session.ProcessId)
                    vol_ctrl = session.SimpleAudioVolume
                    sessions_out.append(
                        AudioSessionInfo(
                            pid=int(session.ProcessId),
                            name=normalize_process_label(session.Process.name()),
                            volume=float(vol_ctrl.GetMasterVolume()),
                            muted=bool(vol_ctrl.GetMute()),
                        )
                    )
            except Exception:
                pass

            outputs_out: list[AudioOutputDevice] = []
            try:
                default_id = AudioUtilities.GetSpeakers().GetId()
                for dev in AudioUtilities.GetAllDevices():
                    if dev.state.name == "Active" and dev.id and ":0.0.0." in dev.id:
                        outputs_out.append(
                            AudioOutputDevice(
                                id=dev.id,
                                name=dev.FriendlyName or dev.id,
                                active=(dev.id == default_id),
                            )
                        )
            except Exception:
                pass

            return AudioState(
                masterVolume=master_vol,
                masterMuted=master_muted,
                sessions=sessions_out,
                outputs=outputs_out,
            )

        return self._with_com(_read)

    def set_master_volume(self, value: float) -> None:
        v = clamp_volume(value)

        def _set():
            speakers = AudioUtilities.GetSpeakers()
            iface = speakers.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
            ep = iface.QueryInterface(IAudioEndpointVolume)
            ep.SetMasterVolumeLevelScalar(v, None)

        self._with_com(_set)

    def set_master_mute(self, muted: bool) -> None:
        def _set():
            speakers = AudioUtilities.GetSpeakers()
            iface = speakers.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
            ep = iface.QueryInterface(IAudioEndpointVolume)
            ep.SetMute(1 if muted else 0, None)

        self._with_com(_set)

    def set_session_volume(self, pid: int, value: float) -> None:
        v = clamp_volume(value)

        def _set():
            for session in AudioUtilities.GetAllSessions():
                if session.ProcessId == pid:
                    session.SimpleAudioVolume.SetMasterVolume(v, None)

        self._with_com(_set)

    def set_session_mute(self, pid: int, muted: bool) -> None:
        def _set():
            for session in AudioUtilities.GetAllSessions():
                if session.ProcessId == pid:
                    session.SimpleAudioVolume.SetMute(1 if muted else 0, None)

        self._with_com(_set)

    def switch_output_device(self, device_id: str) -> bool:
        """Switch default multimedia/console playback device via Windows PolicyConfig COM."""
        def _switch():
            import comtypes
            from comtypes import COMMETHOD, HRESULT

            class IPolicyConfig(comtypes.IUnknown):
                _iid_ = GUID("{F8679F50-850A-41CF-9C72-430F290290C8}")
                _methods_ = [
                    COMMETHOD([], HRESULT, "GetMixFormat"),
                    COMMETHOD([], HRESULT, "GetDeviceFormat"),
                    COMMETHOD([], HRESULT, "ResetDeviceFormat"),
                    COMMETHOD([], HRESULT, "SetDeviceFormat"),
                    COMMETHOD([], HRESULT, "GetProcessingPeriod"),
                    COMMETHOD([], HRESULT, "SetProcessingPeriod"),
                    COMMETHOD([], HRESULT, "GetShareMode"),
                    COMMETHOD([], HRESULT, "SetShareMode"),
                    COMMETHOD([], HRESULT, "GetPropertyValue"),
                    COMMETHOD([], HRESULT, "SetPropertyValue"),
                    COMMETHOD([], HRESULT, "SetDefaultEndpoint", (["in"], ctypes.c_wchar_p, "wszDeviceId"), (["in"], ctypes.c_int, "eRole")),
                    COMMETHOD([], HRESULT, "SetEndpointVisibility"),
                ]

            clsid_policy = GUID("{870AF99C-171D-4F9E-AF0D-E63DF40C2BC9}")
            try:
                pc = CoCreateInstance(clsid_policy, IPolicyConfig, CLSCTX_ALL)
                for role in (0, 1, 2):
                    pc.SetDefaultEndpoint(device_id, role)
                return True
            except Exception:
                return False

        return self._with_com(_switch)
```

```python
# server/smtc.py
from __future__ import annotations

from server.protocol import MediaState


async def read_smtc_state() -> MediaState:
    try:
        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager
        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status

        mgr = await Manager.request_async()
        session = mgr.get_current_session()
        if not session:
            return MediaState(source="none")
        props = await session.try_get_media_properties_async()
        pb = session.get_playback_info()
        tl = session.get_timeline_properties()
        paused = pb.playback_status != Status.PLAYING
        duration = max(0.0, tl.end_time.total_seconds() - tl.start_time.total_seconds()) if tl else 0.0
        pos = max(0.0, tl.position.total_seconds() - tl.start_time.total_seconds()) if tl else 0.0
        return MediaState(
            source="smtc",
            title=props.title or session.source_app_user_model_id or "System Media",
            site=session.source_app_user_model_id or "Windows",
            paused=paused,
            currentTime=pos,
            duration=duration,
            canSeek=bool(duration > 0),
        )
    except Exception:
        return MediaState(source="none")
```

**Step 4: Run test to verify it passes**

Run: `python -m pytest server/tests/test_audio_smtc.py -v`
Expected: PASS (`1 passed`)

**Step 5: Commit**

```bash
git add server/audio.py server/smtc.py server/tests/test_audio_smtc.py
git commit -m "feat(server): add CoreAudio mixer/device switcher and WinRT SMTC fallback"
```

---

### Task 5: Cursor Loupe, Sleep Timer, System Tray & Entrypoint

**Files:**
- Create: `server/loupe.py`
- Create: `server/scheduler.py`
- Create: `server/tray.py`
- Create: `server/main.py`
- Create: `scripts/setup-firewall.ps1`
- Create: `run.ps1`
- Test: `server/tests/test_scheduler_loupe.py`

**Step 1: Write the failing test**

```python
# server/tests/test_scheduler_loupe.py
import asyncio
from PIL import Image
from server.loupe import encode_loupe_jpeg
from server.scheduler import SleepTimerScheduler


def test_encode_loupe_jpeg_crops_and_draws_crosshair():
    img = Image.new("RGB", (600, 600), color=(20, 40, 80))
    data = encode_loupe_jpeg(img, center_x=300, center_y=300, size=200)
    assert data.startswith(b"\xff\xd8\xff")


def test_sleep_timer_fires_callback():
    async def _run():
        fired = []

        async def on_expire(action: str):
            fired.append(action)

        sched = SleepTimerScheduler(on_expire=on_expire, on_tick=lambda s: asyncio.sleep(0))
        await sched.start(seconds=1, action="monitor_off")
        await asyncio.sleep(1.3)
        assert fired == ["monitor_off"]
        assert sched.state.active is False

    asyncio.run(_run())
```

**Step 2: Run test to verify it fails**

Run: `python -m pytest server/tests/test_scheduler_loupe.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'server.loupe'`

**Step 3: Write minimal implementation**

```python
# server/loupe.py
from __future__ import annotations

import io
import mss
from PIL import Image, ImageDraw


def encode_loupe_jpeg(image: Image.Image, center_x: int, center_y: int, size: int = 300) -> bytes:
    half = size // 2
    left = max(0, min(image.width - size, center_x - half))
    top = max(0, min(image.height - size, center_y - half))
    crop = image.crop((left, top, min(image.width, left + size), min(image.height, top + size)))
    draw = ImageDraw.Draw(crop)
    cx = center_x - left
    cy = center_y - top
    draw.line([(cx - 10, cy), (cx + 10, cy)], fill=(225, 29, 72), width=2)
    draw.line([(cx, cy - 10), (cx, cy + 10)], fill=(225, 29, 72), width=2)
    buf = io.BytesIO()
    crop.save(buf, format="JPEG", quality=72)
    return buf.getvalue()


def capture_cursor_loupe(cursor_x: int, cursor_y: int, size: int = 300) -> bytes | None:
    half = size // 2
    with mss.mss() as sct:
        vscreen = sct.monitors[0]
        left = max(vscreen["left"], cursor_x - half)
        top = max(vscreen["top"], cursor_y - half)
        width = min(size, vscreen["left"] + vscreen["width"] - left)
        height = min(size, vscreen["top"] + vscreen["height"] - top)
        if width <= 0 or height <= 0:
            return None
        shot = sct.grab({"left": left, "top": top, "width": width, "height": height})
        img = Image.frombytes("RGB", shot.size, shot.rgb)
        return encode_loupe_jpeg(img, cursor_x - left, cursor_y - top, size=min(width, height))
```

```python
# server/scheduler.py
from __future__ import annotations

import asyncio
from typing import Awaitable, Callable, Literal
from server.protocol import SleepTimerState


class SleepTimerScheduler:
    def __init__(
        self,
        on_expire: Callable[[str], Awaitable[None]],
        on_tick: Callable[[SleepTimerState], Awaitable[None]],
    ) -> None:
        self._on_expire = on_expire
        self._on_tick = on_tick
        self._task: asyncio.Task | None = None
        self.state = SleepTimerState()

    async def start(self, seconds: int, action: Literal["monitor_off", "lock", "sleep"] = "monitor_off") -> None:
        await self.cancel(notify=False)
        self.state = SleepTimerState(active=True, remainingSeconds=max(1, seconds), action=action)
        await self._on_tick(self.state)
        self._task = asyncio.create_task(self._loop())

    async def cancel(self, notify: bool = True) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None
        self.state = SleepTimerState(active=False, remainingSeconds=0, action=self.state.action)
        if notify:
            await self._on_tick(self.state)

    async def _loop(self) -> None:
        try:
            while self.state.remainingSeconds > 0:
                await asyncio.sleep(1)
                self.state.remainingSeconds -= 1
                await self._on_tick(self.state)
            action = self.state.action
            self.state.active = False
            await self._on_tick(self.state)
            await self._on_expire(action)
        except asyncio.CancelledError:
            raise
```

```python
# server/tray.py
from __future__ import annotations

import tempfile
import webbrowser
from pathlib import Path
from PIL import Image, ImageDraw
import pystray
from server.config import ServerConfig, rotate_device_token
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def create_tray_icon_image() -> Image.Image:
    img = Image.new("RGBA", (64, 64), (12, 12, 13, 255))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([6, 6, 58, 58], radius=14, outline=(225, 29, 72, 255), width=4)
    draw.polygon([(26, 20), (46, 32), (26, 44)], fill=(225, 29, 72, 255))
    return img


def open_pairing_qr_page(cfg: ServerConfig) -> None:
    ip = get_lan_ip()
    url = build_pairing_url(ip, cfg.port, cfg.device_token)
    import base64

    b64 = base64.b64encode(generate_qr_png_bytes(url)).decode("ascii")
    html = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>LANController QR Pair</title>
<style>body{{background:#000;color:#f8fafc;font-family:Inter,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;gap:16px}}
img{{background:#fff;padding:16px;border-radius:16px;width:280px;height:280px}}
code{{background:#181818;padding:10px 14px;border-radius:10px;color:#fb7185;font-size:14px}}</style></head>
<body><h2>iPhone ile QR Kodu Okut</h2>
<img src="data:image/png;base64,{b64}" alt="QR Pairing Code"/>
<code>{url}</code>
<p>Safari'de açıldıktan sonra Paylaş → Ana Ekrana Ekle yapın.</p>
</body></html>"""
    out = Path(tempfile.gettempdir()) / "lancontroller-pair.html"
    out.write_text(html, encoding="utf-8")
    webbrowser.open(out.as_uri())


def start_tray(cfg: ServerConfig, on_quit) -> pystray.Icon:
    def _open_qr(_icon, _item):
        open_pairing_qr_page(cfg)

    def _rotate(_icon, _item):
        new_cfg = rotate_device_token()
        cfg.device_token = new_cfg.device_token
        open_pairing_qr_page(cfg)

    def _quit(icon, _item):
        icon.stop()
        on_quit()

    menu = pystray.Menu(
        pystray.MenuItem("Telefondan Bağlan (QR)", _open_qr, default=True),
        pystray.MenuItem("Token Sıfırla & Yeni QR", _rotate),
        pystray.MenuItem("Çıkış", _quit),
    )
    icon = pystray.Icon("LANController", create_tray_icon_image(), "LANController", menu)
    return icon
```

```python
# server/main.py
from __future__ import annotations

import asyncio
import threading
import uvicorn
from server.app import create_app
from server.audio import WindowsAudioEngine
from server.config import load_or_create_config
from server.loupe import capture_cursor_loupe
from server.pairing import build_pairing_url, get_lan_ip
from server.scheduler import SleepTimerScheduler
from server.smtc import read_smtc_state
from server.tray import start_tray
from server.win32_input import Win32Controller


def run_server() -> None:
    cfg = load_or_create_config()
    win32 = Win32Controller()
    audio = WindowsAudioEngine()
    app_ref: dict = {}

    async def broadcast_audio() -> None:
        hub = app_ref["app"].state.hub
        hub.state.audio = audio.get_state()
        await hub.broadcast_clients({"type": "state:audio", "payload": hub.state.audio.model_dump()})

    async def on_timer_tick(state) -> None:
        hub = app_ref["app"].state.hub
        hub.state.sleep_timer = state
        await hub.broadcast_clients({"type": "state:sleep_timer", "payload": state.model_dump()})

    async def on_timer_expire(action: str) -> None:
        hub = app_ref["app"].state.hub
        await hub.send_to_extension({"type": "media:command", "payload": {"action": "pause"}})
        win32.power_action(action)

    scheduler = SleepTimerScheduler(on_expire=on_timer_expire, on_tick=on_timer_tick)

    async def handle_system_action(msg_type: str, payload: dict) -> None:
        hub = app_ref["app"].state.hub
        if msg_type == "input:mouse_move":
            win32.move_mouse(int(payload.get("dx", 0)), int(payload.get("dy", 0)))
        elif msg_type == "input:mouse_click":
            win32.click(str(payload.get("button", "left")), bool(payload.get("double", False)))
        elif msg_type == "input:mouse_down":
            win32.mouse_down(str(payload.get("button", "left")))
        elif msg_type == "input:mouse_up":
            win32.mouse_up(str(payload.get("button", "left")))
        elif msg_type == "input:scroll":
            win32.scroll(int(payload.get("dx", 0)), int(payload.get("dy", 0)))
        elif msg_type == "input:text":
            win32.type_text(str(payload.get("text", "")))
        elif msg_type == "input:hotkey":
            win32.press_hotkey(list(payload.get("keys", [])))
        elif msg_type == "audio:refresh":
            await broadcast_audio()
        elif msg_type == "audio:master_volume":
            audio.set_master_volume(float(payload.get("value", 1.0)))
            await broadcast_audio()
        elif msg_type == "audio:master_mute":
            audio.set_master_mute(bool(payload.get("muted", False)))
            await broadcast_audio()
        elif msg_type == "audio:session_volume":
            audio.set_session_volume(int(payload["pid"]), float(payload.get("value", 1.0)))
            await broadcast_audio()
        elif msg_type == "audio:session_mute":
            audio.set_session_mute(int(payload["pid"]), bool(payload.get("muted", False)))
            await broadcast_audio()
        elif msg_type == "audio:output_switch":
            audio.switch_output_device(str(payload["id"]))
            await broadcast_audio()
        elif msg_type == "system:windows_list":
            await hub.broadcast_clients({"type": "state:windows", "payload": {"windows": win32.list_windows()}})
        elif msg_type == "system:window_focus":
            win32.focus_window(int(payload["hwnd"]))
        elif msg_type == "system:focus_opera":
            win32.focus_opera()
        elif msg_type == "system:teleport_monitor":
            win32.teleport_cursor_next_monitor()
        elif msg_type == "system:power":
            win32.power_action(str(payload.get("action", "monitor_off")))
        elif msg_type == "system:fullscreen_fallback":
            win32.focus_opera()
            win32.press_hotkey([str(payload.get("key", "f"))])
        elif msg_type == "sleep_timer:start":
            await scheduler.start(int(payload.get("seconds", 1800)), str(payload.get("action", "monitor_off")))
        elif msg_type == "sleep_timer:cancel":
            await scheduler.cancel()
        elif msg_type == "media:command":
            action = payload.get("action")
            if action in ("play", "pause", "toggle"):
                win32.press_hotkey(["media_play_pause"])
            elif action == "next":
                win32.press_hotkey(["media_next"])
            elif action == "prev":
                win32.press_hotkey(["media_prev"])

    def loupe_provider() -> bytes | None:
        x, y = win32.get_cursor_pos()
        return capture_cursor_loupe(x, y, size=300)

    app = create_app(cfg, system_handler=handle_system_action, loupe_provider=loupe_provider)
    app_ref["app"] = app

    @app.on_event("startup")
    async def on_startup():
        hub = app.state.hub
        hub.state.audio = audio.get_state()

        async def smtc_poller():
            while True:
                if not hub.state.extension_connected and hub.clients:
                    smtc = await read_smtc_state()
                    hub.state.media = smtc
                    await hub.broadcast_clients({"type": "state:media", "payload": smtc.model_dump()})
                await asyncio.sleep(2.0)

        asyncio.create_task(smtc_poller())

    ip = get_lan_ip()
    print(f"LANController running -> {build_pairing_url(ip, cfg.port, cfg.device_token)}")
    print(f"Extension Secret -> {cfg.extension_secret}")

    uv_config = uvicorn.Config(app, host=cfg.host, port=cfg.port, log_level="warning")
    server = uvicorn.Server(uv_config)

    tray_icon = start_tray(cfg, on_quit=lambda: setattr(server, "should_exit", True))
    threading.Thread(target=tray_icon.run, daemon=True).start()
    server.run()


if __name__ == "__main__":
    run_server()
```

```powershell
# scripts/setup-firewall.ps1
param([int]$Port = 8765)
New-NetFirewallRule -DisplayName "LANController Port $Port" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private -ErrorAction SilentlyContinue
Write-Host "Firewall rule ensured for TCP port $Port (Private profile)."
```

```powershell
# run.ps1
$ErrorActionPreference = "Stop"
python -m server.main
```

**Step 4: Run test to verify it passes**

Run: `python -m pytest server/tests/test_scheduler_loupe.py -v`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add server/loupe.py server/scheduler.py server/tray.py server/main.py scripts/setup-firewall.ps1 run.ps1 server/tests/test_scheduler_loupe.py
git commit -m "feat(server): add Cursor Loupe, Sleep Timer, System Tray, and server entrypoint"
```

---

### Task 6: Opera GX MV3 Extension Scaffolding & Shared Protocol

**Files:**
- Create: `extension/package.json`
- Create: `extension/tsconfig.json`
- Create: `extension/vite.config.ts`
- Create: `extension/public/manifest.json`
- Create: `extension/src/shared/protocol.ts`

**Step 1: Create extension package, manifest, build config, and shared types**

```json
// extension/package.json
{
  "name": "lancontroller-opera-extension",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "vite build",
    "test": "vitest run"
  },
  "devDependencies": {
    "@types/chrome": "^0.0.280",
    "jsdom": "^25.0.1",
    "typescript": "^5.6.3",
    "vite": "^6.0.3",
    "vitest": "^2.1.8"
  }
}
```

```json
// extension/tsconfig.json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["chrome", "vitest/globals"],
    "noEmit": true
  },
  "include": ["src", "tests"]
}
```

```ts
// extension/vite.config.ts
import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        background: resolve(__dirname, "src/background/index.ts"),
        frame_sensor: resolve(__dirname, "src/content/frame_sensor.ts"),
        page_bridge: resolve(__dirname, "src/content/page_bridge.ts"),
        top_intelligence: resolve(__dirname, "src/content/top_intelligence.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        format: "es",
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
  },
});
```

```json
// extension/public/manifest.json
{
  "manifest_version": 3,
  "name": "LANController Opera GX Bridge",
  "version": "1.0.0",
  "description": "Deep media, iframe, episode, and tab controller bridge for LANController.",
  "permissions": ["tabs", "scripting", "storage", "alarms", "activeTab"],
  "host_permissions": ["<all_urls>"],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["frame_sensor.js"],
      "all_frames": true,
      "match_about_blank": true,
      "run_at": "document_idle"
    },
    {
      "matches": ["<all_urls>"],
      "js": ["page_bridge.js"],
      "all_frames": true,
      "match_about_blank": true,
      "world": "MAIN",
      "run_at": "document_idle"
    },
    {
      "matches": ["<all_urls>"],
      "js": ["top_intelligence.js"],
      "all_frames": false,
      "run_at": "document_idle"
    }
  ]
}
```

```ts
// extension/src/shared/protocol.ts
export interface EpisodeItem {
  id: string;
  label: string;
  active: boolean;
  href?: string | null;
}

export interface SourceItem {
  id: string;
  label: string;
  active: boolean;
}

export interface TrackItem {
  id: string;
  label: string;
  active: boolean;
}

export interface ChapterItem {
  title: string;
  startTime: number;
}

export interface FrameMediaCandidate {
  tabId: number;
  frameId: number;
  frameUrl: string;
  title: string;
  site: string;
  paused: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  canSeek: boolean;
  area: number;
  readyState: number;
  skipAdAvailable: boolean;
  subtitles: TrackItem[];
  qualities: TrackItem[];
  chapters: ChapterItem[];
  playerKind: string;
  updatedAt: number;
}

export interface TopIntelligenceSnapshot {
  tabId: number;
  title: string;
  site: string;
  episodes: EpisodeItem[];
  sources: SourceItem[];
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  skipAdAvailable: boolean;
}

export interface BrowserTabInfo {
  id: number;
  title: string;
  url: string;
  active: boolean;
  audible: boolean;
  muted: boolean;
  favIconUrl?: string;
  isPopupCandidate: boolean;
}
```

**Step 2: Install extension dependencies & verify empty Vitest exits cleanly**

Run: `cd extension; npm install; cd ..`
Expected: `node_modules` created cleanly with 0 errors.

**Step 3: Commit**

```bash
git add extension/package.json extension/tsconfig.json extension/vite.config.ts extension/public/manifest.json extension/src/shared/protocol.ts
git commit -m "chore(extension): scaffold Opera GX MV3 TypeScript extension"
```

---

### Task 7: Extension Player Arbitrator & Tab/Popup-Ad Guard

**Files:**
- Create: `extension/src/background/arbitrator.ts`
- Create: `extension/src/background/tabs.ts`
- Create: `extension/src/background/index.ts`
- Test: `extension/tests/arbitrator.test.ts`

**Step 1: Write the failing test**

```ts
// extension/tests/arbitrator.test.ts
import { describe, it, expect } from "vitest";
import { pickBestCandidate, scoreCandidate } from "../src/background/arbitrator";
import { PopupTracker } from "../src/background/tabs";
import type { FrameMediaCandidate } from "../src/shared/protocol";

const base = (overrides: Partial<FrameMediaCandidate>): FrameMediaCandidate => ({
  tabId: 1,
  frameId: 0,
  frameUrl: "https://embed.example/v",
  title: "Film",
  site: "example",
  paused: true,
  currentTime: 0,
  duration: 0,
  playbackRate: 1,
  volume: 1,
  muted: false,
  canSeek: true,
  area: 0,
  readyState: 4,
  skipAdAvailable: false,
  subtitles: [],
  qualities: [],
  chapters: [],
  playerKind: "html5",
  updatedAt: 1000,
  ...overrides,
});

describe("Player Arbitrator", () => {
  it("picks the main movie iframe over a muted 15s ad or 1px tracker", () => {
    const tracker = base({ frameId: 1, area: 1, duration: 10, muted: true, paused: false });
    const ad = base({ frameId: 2, area: 300 * 200, duration: 15, paused: false });
    const movie = base({ frameId: 3, area: 1280 * 720, duration: 5400, paused: false, currentTime: 400 });

    expect(scoreCandidate(movie, 1, new Set([1]))).toBeGreaterThan(scoreCandidate(ad, 1, new Set([1])));
    expect(scoreCandidate(ad, 1, new Set([1]))).toBeGreaterThan(scoreCandidate(tracker, 1, new Set([1])));

    const winner = pickBestCandidate([tracker, ad, movie], 1, new Set([1]));
    expect(winner?.frameId).toBe(3);
  });

  it("tracks popup tabs spawned from an active tab", () => {
    const popups = new PopupTracker();
    popups.onTabCreated({ id: 99, openerTabId: 10 });
    expect(popups.popLastPopup()).toBe(99);
    expect(popups.popLastPopup()).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd extension; npx vitest run tests/arbitrator.test.ts`
Expected: FAIL with missing `arbitrator.ts` / `tabs.ts`

**Step 3: Write minimal implementation**

```ts
// extension/src/background/arbitrator.ts
import type { FrameMediaCandidate } from "../shared/protocol";

export function scoreCandidate(
  c: FrameMediaCandidate,
  activeTabId: number | null,
  audibleTabIds: Set<number>,
): number {
  if (c.area > 0 && c.area < 400 && c.duration < 20) return -1000;
  let score = 0;
  if (c.tabId === activeTabId) score += 250;
  if (audibleTabIds.has(c.tabId)) score += 180;
  if (!c.paused) score += 300;
  if (!c.muted) score += 80;
  if (c.duration >= 180) score += 220;
  else if (c.duration >= 45) score += 100;
  else if (c.duration > 0 && c.duration < 25) score -= 50;
  if (c.area >= 400 * 250) score += 160;
  else if (c.area >= 120 * 80) score += 60;
  if (c.currentTime > 5) score += 40;
  if (c.readyState >= 2) score += 30;
  return score;
}

export function pickBestCandidate(
  candidates: FrameMediaCandidate[],
  activeTabId: number | null,
  audibleTabIds: Set<number>,
): FrameMediaCandidate | null {
  if (candidates.length === 0) return null;
  let best: FrameMediaCandidate | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    const s = scoreCandidate(c, activeTabId, audibleTabIds);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return bestScore > -500 ? best : null;
}
```

```ts
// extension/src/background/tabs.ts
import type { BrowserTabInfo } from "../shared/protocol";

export class PopupTracker {
  private stack: number[] = [];

  onTabCreated(tab: { id?: number; openerTabId?: number }): void {
    if (tab.id != null && tab.openerTabId != null) {
      this.stack.push(tab.id);
    }
  }

  onTabRemoved(tabId: number): void {
    this.stack = this.stack.filter((id) => id !== tabId);
  }

  hasPopup(tabId: number): boolean {
    return this.stack.includes(tabId);
  }

  count(): number {
    return this.stack.length;
  }

  popLastPopup(): number | null {
    return this.stack.pop() ?? null;
  }
}

export async function snapshotTabs(popupTracker: PopupTracker): Promise<BrowserTabInfo[]> {
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === "number")
    .map((t) => ({
      id: t.id,
      title: t.title || t.url || "Tab",
      url: t.url || "",
      active: Boolean(t.active),
      audible: Boolean(t.audible),
      muted: Boolean(t.mutedInfo?.muted),
      favIconUrl: t.favIconUrl,
      isPopupCandidate: popupTracker.hasPopup(t.id),
    }));
}
```

```ts
// extension/src/background/index.ts
import { pickBestCandidate } from "./arbitrator";
import { PopupTracker, snapshotTabs } from "./tabs";
import type { FrameMediaCandidate, TopIntelligenceSnapshot } from "../shared/protocol";

const WS_URL = "ws://127.0.0.1:8765/ws/extension";

const candidates = new Map<string, FrameMediaCandidate>();
const topIntel = new Map<number, TopIntelligenceSnapshot>();
const popups = new PopupTracker();

let ws: WebSocket | null = null;
let autoClosePopups = false;
let heartbeatId: ReturnType<typeof setInterval> | null = null;

function keyFor(tabId: number, frameId: number): string {
  return `${tabId}:${frameId}`;
}

async function emitState(): Promise<void> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const tabs = await snapshotTabs(popups);
  const activeTab = tabs.find((t) => t.active);
  const audibleIds = new Set(tabs.filter((t) => t.audible).map((t) => t.id));
  const best = pickBestCandidate(Array.from(candidates.values()), activeTab?.id ?? null, audibleIds);
  const intel = best ? topIntel.get(best.tabId) : activeTab ? topIntel.get(activeTab.id) : undefined;

  ws.send(
    JSON.stringify({
      type: "ext:state",
      payload: {
        connected: true,
        media: best
          ? {
              source: "opera",
              tabId: best.tabId,
              frameId: best.frameId,
              title: intel?.title || best.title || activeTab?.title || "Opera GX",
              site: intel?.site || best.site,
              paused: best.paused,
              currentTime: best.currentTime,
              duration: best.duration,
              playbackRate: best.playbackRate,
              volume: best.volume,
              muted: best.muted,
              canSeek: best.canSeek,
              skipAdAvailable: best.skipAdAvailable || Boolean(intel?.skipAdAvailable),
              episodes: intel?.episodes ?? [],
              sources: intel?.sources ?? [],
              subtitles: best.subtitles,
              qualities: best.qualities,
              chapters: best.chapters,
              hasNextEpisode: Boolean(intel?.hasNextEpisode),
              hasPrevEpisode: Boolean(intel?.hasPrevEpisode),
              playerKind: best.playerKind,
            }
          : { source: "none" },
        tabs,
        popupCount: popups.count(),
      },
    }),
  );
}

async function routeCommand(msg: { type: string; payload: Record<string, unknown> }): Promise<void> {
  const { type, payload } = msg;

  if (type === "tabs:switch" && typeof payload.tabId === "number") {
    await chrome.tabs.update(payload.tabId, { active: true });
    await emitState();
    return;
  }
  if (type === "tabs:close" && typeof payload.tabId === "number") {
    await chrome.tabs.remove(payload.tabId);
    await emitState();
    return;
  }
  if (type === "tabs:mute" && typeof payload.tabId === "number") {
    const tab = await chrome.tabs.get(payload.tabId);
    await chrome.tabs.update(payload.tabId, { muted: !tab.mutedInfo?.muted });
    await emitState();
    return;
  }
  if (type === "tabs:open" && typeof payload.url === "string") {
    const targetUrl = /^https?:\/\//i.test(payload.url)
      ? payload.url
      : `https://www.google.com/search?q=${encodeURIComponent(payload.url)}`;
    await chrome.tabs.create({ url: targetUrl, active: true });
    await emitState();
    return;
  }
  if (type === "tabs:close_popup") {
    const id = popups.popLastPopup();
    if (id != null) {
      await chrome.tabs.remove(id).catch(() => {});
    }
    await emitState();
    return;
  }
  if (type === "browser:popup_guard") {
    autoClosePopups = Boolean(payload.enabled);
    return;
  }

  const tabs = await snapshotTabs(popups);
  const activeTab = tabs.find((t) => t.active);
  const audibleIds = new Set(tabs.filter((t) => t.audible).map((t) => t.id));
  const best = pickBestCandidate(Array.from(candidates.values()), activeTab?.id ?? null, audibleIds);

  if (type.startsWith("browser:") && activeTab) {
    await chrome.tabs.sendMessage(activeTab.id, msg, { frameId: 0 }).catch(() => {});
    return;
  }

  if (type === "media:command" && best) {
    if (payload.action === "fullscreen") {
      const res = await chrome.tabs.sendMessage(best.tabId, msg, { frameId: best.frameId }).catch(() => null);
      if (!res?.ok && ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ext:fullscreen_fallback", payload: { key: "f" } }));
      }
      return;
    }
    await chrome.tabs.sendMessage(best.tabId, msg, { frameId: best.frameId }).catch(() => {});
    if (payload.action === "skipAd" && activeTab) {
      await chrome.tabs.sendMessage(activeTab.id, msg, { frameId: 0 }).catch(() => {});
    }
  }
}

function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  ws = new WebSocket(WS_URL);
  ws.onopen = () => {
    void emitState();
    if (heartbeatId) clearInterval(heartbeatId);
    heartbeatId = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ext:ping", payload: {} }));
      }
    }, 20000);
  };
  ws.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(String(ev.data));
      void routeCommand(parsed);
    } catch {
      // Ignore malformed payloads
    }
  };
  ws.onclose = () => {
    ws = null;
    if (heartbeatId) clearInterval(heartbeatId);
    setTimeout(connect, 1500);
  };
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender.tab?.id;
  const frameId = sender.frameId ?? 0;
  if (tabId == null) return;

  if (msg.type === "frame:media_report") {
    candidates.set(keyFor(tabId, frameId), { ...msg.payload, tabId, frameId, updatedAt: Date.now() });
    void emitState();
  } else if (msg.type === "frame:media_gone") {
    candidates.delete(keyFor(tabId, frameId));
    void emitState();
  } else if (msg.type === "top:intelligence") {
    topIntel.set(tabId, { ...msg.payload, tabId });
    void emitState();
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  if (autoClosePopups && tab.id != null && tab.openerTabId != null) {
    void chrome.tabs.remove(tab.id).catch(() => {});
    return;
  }
  popups.onTabCreated(tab);
  void emitState();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  popups.onTabRemoved(tabId);
  topIntel.delete(tabId);
  for (const k of Array.from(candidates.keys())) {
    if (k.startsWith(`${tabId}:`)) candidates.delete(k);
  }
  void emitState();
});

chrome.tabs.onActivated.addListener(() => void emitState());
chrome.tabs.onUpdated.addListener(() => void emitState());
chrome.alarms.create("keepalive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => connect());

connect();
```

**Step 4: Run test to verify it passes**

Run: `cd extension; npx vitest run tests/arbitrator.test.ts`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add extension/src/background/arbitrator.ts extension/src/background/tabs.ts extension/src/background/index.ts extension/tests/arbitrator.test.ts
git commit -m "feat(extension): add player scoring arbitrator and Opera tab/popup guard"
```

---

### Task 8: Extension Cross-Origin Frame Sensor & Page-World Bridge

**Files:**
- Create: `extension/src/content/media_utils.ts`
- Create: `extension/src/content/frame_sensor.ts`
- Create: `extension/src/content/page_bridge.ts`
- Test: `extension/tests/frame_sensor.test.ts`

**Step 1: Write the failing test**

```ts
// extension/tests/frame_sensor.test.ts
import { describe, it, expect } from "vitest";
import { findDeepMediaElements, pickPrimaryVideoInFrame } from "../src/content/media_utils";

describe("Frame Media Discovery", () => {
  it("discovers video inside open Shadow DOM", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const v = document.createElement("video");
    shadow.appendChild(v);
    document.body.appendChild(host);

    const found = findDeepMediaElements(document);
    expect(found).toContain(v);
    host.remove();
  });

  it("chooses largest video element in the frame", () => {
    const small = document.createElement("video");
    small.getBoundingClientRect = () => ({ width: 20, height: 20, top: 0, left: 0, right: 20, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
    const big = document.createElement("video");
    big.getBoundingClientRect = () => ({ width: 800, height: 450, top: 0, left: 0, right: 800, bottom: 450, x: 0, y: 0, toJSON: () => ({}) });

    expect(pickPrimaryVideoInFrame([small, big])).toBe(big);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd extension; npx vitest run tests/frame_sensor.test.ts`
Expected: FAIL with missing `media_utils.ts`

**Step 3: Write minimal implementation**

```ts
// extension/src/content/media_utils.ts
export function findDeepMediaElements(root: Document | ShadowRoot | Element): HTMLMediaElement[] {
  const results: HTMLMediaElement[] = [];
  const walk = (node: Node) => {
    if (node instanceof HTMLVideoElement || node instanceof HTMLAudioElement) {
      results.push(node);
    }
    if (node instanceof Element && node.shadowRoot) {
      walk(node.shadowRoot);
    }
    node.childNodes.forEach((child) => walk(child));
  };
  walk(root);
  return results;
}

export function pickPrimaryVideoInFrame(list: HTMLMediaElement[]): HTMLMediaElement | null {
  if (list.length === 0) return null;
  let best: HTMLMediaElement | null = null;
  let bestScore = -1;
  for (const el of list) {
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    const score = (el instanceof HTMLVideoElement ? 100000 : 0) + area + (el.paused ? 0 : 50000);
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}
```

```ts
// extension/src/content/frame_sensor.ts
import { findDeepMediaElements, pickPrimaryVideoInFrame } from "./media_utils";
import type { ChapterItem, TrackItem } from "../shared/protocol";

interface BridgeSnapshot {
  playerKind?: string;
  subtitles?: TrackItem[];
  qualities?: TrackItem[];
  chapters?: ChapterItem[];
  skipAdAvailable?: boolean;
}

let bridgeData: BridgeSnapshot = {};
let lastReportAt = 0;

function readTextTracks(el: HTMLMediaElement): TrackItem[] {
  const tracks: TrackItem[] = [];
  for (let i = 0; i < el.textTracks.length; i++) {
    const t = el.textTracks[i];
    tracks.push({
      id: `tt-${i}`,
      label: t.label || t.language || `Track ${i + 1}`,
      active: t.mode === "showing",
    });
  }
  return tracks;
}

function report(force = false): void {
  const now = Date.now();
  if (!force && now - lastReportAt < 240) return;
  lastReportAt = now;

  const list = findDeepMediaElements(document);
  const el = pickPrimaryVideoInFrame(list);
  if (!el) {
    chrome.runtime.sendMessage({ type: "frame:media_gone" }).catch(() => {});
    return;
  }
  const rect = el.getBoundingClientRect();
  const subtitles = bridgeData.subtitles?.length ? bridgeData.subtitles : readTextTracks(el);

  chrome.runtime
    .sendMessage({
      type: "frame:media_report",
      payload: {
        frameUrl: location.href,
        title: document.title,
        site: location.hostname,
        paused: el.paused,
        currentTime: Number.isFinite(el.currentTime) ? el.currentTime : 0,
        duration: Number.isFinite(el.duration) ? el.duration : 0,
        playbackRate: el.playbackRate || 1,
        volume: el.volume,
        muted: el.muted,
        canSeek: Number.isFinite(el.duration) && el.duration > 0,
        area: Math.round(rect.width * rect.height),
        readyState: el.readyState,
        skipAdAvailable: Boolean(bridgeData.skipAdAvailable),
        subtitles,
        qualities: bridgeData.qualities ?? [],
        chapters: bridgeData.chapters ?? [],
        playerKind: bridgeData.playerKind || "html5",
      },
    })
    .catch(() => {});
}

window.addEventListener("message", (ev) => {
  if (ev.source !== window || ev.data?.source !== "lancontroller-page-bridge") return;
  if (ev.data.type === "snapshot") {
    bridgeData = ev.data.payload || {};
    report(true);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== "media:command") return;
  const el = pickPrimaryVideoInFrame(findDeepMediaElements(document));
  if (!el) return;

  const { action, value } = msg.payload || {};
  if (action === "play") void el.play().catch(() => {});
  else if (action === "pause") el.pause();
  else if (action === "toggle") {
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  } else if (action === "seek" && typeof value === "number") {
    el.currentTime = Math.max(0, Math.min(el.duration || value, value));
  } else if (action === "seekDelta" && typeof value === "number") {
    el.currentTime = Math.max(0, el.currentTime + value);
  } else if (action === "setRate" && typeof value === "number") {
    el.playbackRate = Math.max(0.25, Math.min(4.0, value));
  } else if (action === "toggleMute") {
    el.muted = !el.muted;
  } else if (action === "setSubtitle" && typeof value === "string") {
    if (value.startsWith("tt-")) {
      const idx = Number(value.slice(3));
      for (let i = 0; i < el.textTracks.length; i++) {
        el.textTracks[i].mode = i === idx ? "showing" : "disabled";
      }
    } else {
      window.postMessage({ source: "lancontroller-sensor", type: "cmd", action, value }, "*");
    }
  } else if (action === "setQuality" || action === "skipAd") {
    window.postMessage({ source: "lancontroller-sensor", type: "cmd", action, value }, "*");
  } else if (action === "fullscreen") {
    if (document.fullscreenElement) {
      void document.exitFullscreen().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
      return true;
    }
    const target = el.parentElement || el;
    void target.requestFullscreen().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  setTimeout(() => report(true), 50);
  sendResponse({ ok: true });
});

const attachListeners = (el: HTMLMediaElement) => {
  if ((el as unknown as Record<string, boolean>).__lcHooked) return;
  (el as unknown as Record<string, boolean>).__lcHooked = true;
  for (const ev of ["play", "pause", "timeupdate", "ratechange", "volumechange", "loadedmetadata", "seeking"]) {
    el.addEventListener(ev, () => report(ev !== "timeupdate"));
  }
};

const scanAndHook = () => {
  const list = findDeepMediaElements(document);
  list.forEach(attachListeners);
  if (list.length > 0) report(true);
};

const observer = new MutationObserver(() => scanAndHook());
observer.observe(document.documentElement, { childList: true, subtree: true });
scanAndHook();
setInterval(() => {
  if (findDeepMediaElements(document).length > 0) report(false);
}, 1000);
```

```ts
// extension/src/content/page_bridge.ts
interface AnyPlayerWindow extends Window {
  jwplayer?: () => {
    getCaptionsList?: () => Array<{ label?: string }>;
    getCurrentCaptions?: () => number;
    setCurrentCaptions?: (idx: number) => void;
    getQualityLevels?: () => Array<{ label?: string }>;
    getCurrentQuality?: () => number;
    setCurrentQuality?: (idx: number) => void;
  };
  videojs?: { getPlayers?: () => Record<string, unknown> };
}

const win = window as AnyPlayerWindow;

function collectBridgeSnapshot() {
  const ytPlayer = document.getElementById("movie_player") as
    | (HTMLElement & {
        getAvailableQualityLabels?: () => string[];
        getPlaybackQualityLabel?: () => string;
        setPlaybackQualityRange?: (q: string) => void;
      })
    | null;

  const skipBtn = document.querySelector<HTMLElement>(
    ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, [class*='skip-intro'], [class*='skipIntro']",
  );

  if (ytPlayer) {
    const qualities = (ytPlayer.getAvailableQualityLabels?.() || []).map((q) => ({
      id: `ytq-${q}`,
      label: q,
      active: ytPlayer.getPlaybackQualityLabel?.() === q,
    }));
    return {
      playerKind: "youtube",
      qualities,
      skipAdAvailable: Boolean(skipBtn && skipBtn.offsetParent !== null),
    };
  }

  if (typeof win.jwplayer === "function") {
    try {
      const jw = win.jwplayer();
      const caps = jw.getCaptionsList?.() || [];
      const curCap = jw.getCurrentCaptions?.() ?? -1;
      const quals = jw.getQualityLevels?.() || [];
      const curQual = jw.getCurrentQuality?.() ?? -1;
      return {
        playerKind: "jwplayer",
        subtitles: caps.map((c, idx) => ({
          id: `jwcap-${idx}`,
          label: c.label || `Caption ${idx}`,
          active: idx === curCap,
        })),
        qualities: quals.map((q, idx) => ({
          id: `jwq-${idx}`,
          label: q.label || `Quality ${idx}`,
          active: idx === curQual,
        })),
        skipAdAvailable: Boolean(skipBtn && skipBtn.offsetParent !== null),
      };
    } catch {
      // Ignore partial jwplayer init
    }
  }

  return {
    playerKind: "html5",
    skipAdAvailable: Boolean(skipBtn && skipBtn.offsetParent !== null),
  };
}

window.addEventListener("message", (ev) => {
  if (ev.source !== window || ev.data?.source !== "lancontroller-sensor") return;
  const { action, value } = ev.data;
  if (action === "skipAd") {
    const skipBtn = document.querySelector<HTMLElement>(
      ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, [class*='skip-intro'], [class*='skipIntro']",
    );
    skipBtn?.click();
  } else if (action === "setSubtitle" && typeof value === "string" && value.startsWith("jwcap-")) {
    win.jwplayer?.().setCurrentCaptions?.(Number(value.slice(6)));
  } else if (action === "setQuality" && typeof value === "string") {
    if (value.startsWith("jwq-")) {
      win.jwplayer?.().setCurrentQuality?.(Number(value.slice(4)));
    } else if (value.startsWith("ytq-")) {
      const q = value.slice(4);
      const ytPlayer = document.getElementById("movie_player") as
        | (HTMLElement & { setPlaybackQualityRange?: (q: string) => void })
        | null;
      ytPlayer?.setPlaybackQualityRange?.(q);
    }
  }
});

setInterval(() => {
  window.postMessage(
    { source: "lancontroller-page-bridge", type: "snapshot", payload: collectBridgeSnapshot() },
    "*",
  );
}, 1000);
```

**Step 4: Run test to verify it passes**

Run: `cd extension; npx vitest run tests/frame_sensor.test.ts`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add extension/src/content/media_utils.ts extension/src/content/frame_sensor.ts extension/src/content/page_bridge.ts extension/tests/frame_sensor.test.ts
git commit -m "feat(extension): add all-frames media sensor and MAIN-world player bridge"
```

---

### Task 9: Top-Frame Semantic Episode/Source Extractor & Site Adapters

**Files:**
- Create: `extension/src/content/adapters/streaming_extractor.ts`
- Create: `extension/src/content/top_intelligence.ts`
- Test: `extension/tests/streaming_extractor.test.ts`

**Step 1: Write the failing test**

```ts
// extension/tests/streaming_extractor.test.ts
import { describe, it, expect } from "vitest";
import { extractStreamingIntelligence } from "../src/content/adapters/streaming_extractor";

describe("Universal Streaming Intelligence Extractor", () => {
  it("extracts episodes, sources, and next/prev episode controls from movie/series DOM", () => {
    document.title = "Breaking Bad 1. Sezon 2. Bölüm İzle | HDFilmCehennemi";
    document.body.innerHTML = `
      <div class="video-sources">
        <button data-lc-test="src1" class="active">Türkçe Dublaj</button>
        <button data-lc-test="src2">Altyazılı (Vidmoly)</button>
      </div>
      <div class="episodes-list">
        <a href="/1-sezon-1-bolum">1. Bölüm</a>
        <a href="/1-sezon-2-bolum" class="active">2. Bölüm</a>
        <a href="/1-sezon-3-bolum">3. Bölüm</a>
      </div>
      <a href="/1-sezon-1-bolum">Önceki Bölüm</a>
      <a href="/1-sezon-3-bolum">Sonraki Bölüm</a>
    `;

    const intel = extractStreamingIntelligence(document, "www.hdfilmcehennemi.tv");
    expect(intel.site).toBe("hdfilmcehennemi.tv");
    expect(intel.episodes.length).toBe(3);
    expect(intel.episodes[1].active).toBe(true);
    expect(intel.sources.length).toBe(2);
    expect(intel.sources[1].label).toContain("Altyazılı");
    expect(intel.hasNextEpisode).toBe(true);
    expect(intel.hasPrevEpisode).toBe(true);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd extension; npx vitest run tests/streaming_extractor.test.ts`
Expected: FAIL with missing `streaming_extractor.ts`

**Step 3: Write minimal implementation**

```ts
// extension/src/content/adapters/streaming_extractor.ts
import type { EpisodeItem, SourceItem } from "../../shared/protocol";

const EPISODE_RE = /(bölüm|episode|ep\s*\d+|sezon\s*\d+|\d+\.\s*bölüm)/i;
const SOURCE_RE = /(dublaj|altyaz|dual|vidmoly|sibnet|ok\.ru|fragman|part\s*\d+|1080p|720p|alternatif|kaynak)/i;
const NEXT_EP_RE = /(sonraki\s*bölüm|next\s*episode|sonraki)/i;
const PREV_EP_RE = /(önceki\s*bölüm|prev(ious)?\s*episode|önceki)/i;

export interface ExtractedStreamingResult {
  title: string;
  site: string;
  episodes: EpisodeItem[];
  sources: SourceItem[];
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  nextElement: HTMLElement | null;
  prevElement: HTMLElement | null;
  episodeElements: Map<string, HTMLElement>;
  sourceElements: Map<string, HTMLElement>;
}

export function extractStreamingIntelligence(doc: Document, hostname: string): ExtractedStreamingResult {
  const site = hostname.replace(/^www\./, "");
  const episodeElements = new Map<string, HTMLElement>();
  const sourceElements = new Map<string, HTMLElement>();
  const episodes: EpisodeItem[] = [];
  const sources: SourceItem[] = [];

  let nextElement: HTMLElement | null = doc.querySelector<HTMLElement>("a[rel='next'], link[rel='next']");
  let prevElement: HTMLElement | null = doc.querySelector<HTMLElement>("a[rel='prev'], link[rel='prev']");

  const clickables = Array.from(doc.querySelectorAll<HTMLElement>("a, button, [role='tab'], [role='button'], option"));

  for (const el of clickables) {
    const label = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (!label || label.length > 60) continue;

    if (!nextElement && NEXT_EP_RE.test(label)) {
      nextElement = el;
      continue;
    }
    if (!prevElement && PREV_EP_RE.test(label)) {
      prevElement = el;
      continue;
    }

    const isActive =
      el.classList.contains("active") ||
      el.classList.contains("selected") ||
      el.getAttribute("aria-selected") === "true" ||
      (el instanceof HTMLOptionElement && el.selected);

    if (EPISODE_RE.test(label) && episodes.length < 40) {
      const id = `ep-${episodes.length}`;
      const href = el instanceof HTMLAnchorElement ? el.getAttribute("href") : null;
      episodes.push({ id, label, active: isActive, href });
      episodeElements.set(id, el);
      continue;
    }

    if (SOURCE_RE.test(label) && sources.length < 16) {
      const id = `src-${sources.length}`;
      sources.push({ id, label, active: isActive });
      sourceElements.set(id, el);
    }
  }

  return {
    title: doc.title.trim(),
    site,
    episodes,
    sources,
    hasNextEpisode: Boolean(nextElement),
    hasPrevEpisode: Boolean(prevElement),
    nextElement,
    prevElement,
    episodeElements,
    sourceElements,
  };
}
```

```ts
// extension/src/content/top_intelligence.ts
import { extractStreamingIntelligence, type ExtractedStreamingResult } from "./adapters/streaming_extractor";

let latest: ExtractedStreamingResult | null = null;

function publish(): void {
  latest = extractStreamingIntelligence(document, location.hostname);
  chrome.runtime
    .sendMessage({
      type: "top:intelligence",
      payload: {
        title: latest.title,
        site: latest.site,
        episodes: latest.episodes,
        sources: latest.sources,
        hasNextEpisode: latest.hasNextEpisode,
        hasPrevEpisode: latest.hasPrevEpisode,
        skipAdAvailable: Boolean(document.querySelector(".ytp-skip-ad-button, .ytp-ad-skip-button")),
      },
    })
    .catch(() => {});
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!latest) publish();
  if (!latest) return;

  if (msg.type === "browser:select_episode" && typeof msg.payload?.id === "string") {
    const el = latest.episodeElements.get(msg.payload.id);
    if (el instanceof HTMLOptionElement && el.parentElement instanceof HTMLSelectElement) {
      el.parentElement.value = el.value;
      el.parentElement.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el?.click();
    }
  } else if (msg.type === "browser:select_source" && typeof msg.payload?.id === "string") {
    latest.sourceElements.get(msg.payload.id)?.click();
  } else if (msg.type === "browser:next_episode") {
    latest.nextElement?.click();
  } else if (msg.type === "browser:prev_episode") {
    latest.prevElement?.click();
  } else if (msg.type === "media:command" && msg.payload?.action === "skipAd") {
    document.querySelector<HTMLElement>(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern")?.click();
  }
});

const obs = new MutationObserver(() => publish());
obs.observe(document.documentElement, { childList: true, subtree: true });
publish();
```

**Step 4: Run tests & build extension bundle**

Run: `cd extension; npx vitest run; npm run build; cd ..`
Expected: PASS (all extension tests pass) and `extension/dist/background.js`, `frame_sensor.js`, `page_bridge.js`, `top_intelligence.js`, `manifest.json` emitted.

**Step 5: Commit**

```bash
git add extension/src/content/adapters/streaming_extractor.ts extension/src/content/top_intelligence.ts extension/tests/streaming_extractor.test.ts
git commit -m "feat(extension): add universal semantic episode/source extractor"
```

---

### Task 10: iPhone OLED PWA Scaffolding, Design Tokens & WebSocket Hook

**Files:**
- Create: `web/package.json`
- Create: `web/tsconfig.json`
- Create: `web/vite.config.ts`
- Create: `web/index.html`
- Create: `web/public/manifest.webmanifest`
- Create: `web/public/icon.svg`
- Create: `web/src/styles/index.css`
- Create: `web/src/types/protocol.ts`
- Create: `web/src/hooks/useControllerSocket.ts`
- Test: `web/tests/useControllerSocket.test.ts`

**Step 1: Write the failing test**

```ts
// web/tests/useControllerSocket.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { resolveAuthToken } from "../src/hooks/useControllerSocket";

describe("PWA Auth Token Persistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("extracts token from query param and persists to localStorage", () => {
    const tok = resolveAuthToken("?token=abc-xyz");
    expect(tok).toBe("abc-xyz");
    expect(localStorage.getItem("lc_device_token")).toBe("abc-xyz");
  });

  it("falls back to localStorage when launched from Home Screen", () => {
    localStorage.setItem("lc_device_token", "saved-tok");
    expect(resolveAuthToken("")).toBe("saved-tok");
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd web; npm install; npx vitest run tests/useControllerSocket.test.ts`
Expected: FAIL with missing `useControllerSocket.ts`

**Step 3: Write minimal implementation**

```json
// web/package.json
{
  "name": "lancontroller-pwa",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "@phosphor-icons/react": "^2.1.7",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.0.0",
    "@testing-library/jest-dom": "^6.6.3",
    "@testing-library/react": "^16.1.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@vitejs/plugin-react": "^4.3.4",
    "jsdom": "^25.0.1",
    "tailwindcss": "^4.0.0",
    "typescript": "^5.6.3",
    "vite": "^6.0.3",
    "vitest": "^2.1.8"
  }
}
```

```json
// web/tsconfig.json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["vitest/globals", "@testing-library/jest-dom"],
    "noEmit": true
  },
  "include": ["src", "tests"]
}
```

```ts
// web/vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve(__dirname, "../server/static"),
    emptyOutDir: true,
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./tests/setup.ts",
  },
});
```

```html
<!-- web/index.html -->
<!doctype html>
<html lang="tr" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="LANController" />
    <meta name="theme-color" content="#000000" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="apple-touch-icon" href="/icon.svg" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet" />
    <title>LANController</title>
  </head>
  <body class="bg-black text-slate-50 antialiased select-none">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

```json
// web/public/manifest.webmanifest
{
  "name": "LANController",
  "short_name": "LANRemote",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#000000",
  "theme_color": "#000000",
  "icons": [
    { "src": "/icon.svg", "sizes": "any", "type": "image/svg+xml" }
  ]
}
```

```xml
<!-- web/public/icon.svg -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#0C0C0D"/>
  <rect x="6" y="6" width="116" height="116" rx="24" fill="none" stroke="#E11D48" stroke-width="6"/>
  <polygon points="50,38 92,64 50,90" fill="#E11D48"/>
</svg>
```

```css
/* web/src/styles/index.css */
@import "tailwindcss";

:root {
  --bg-oled: #000000;
  --bg-card: #0c0c0d;
  --bg-muted: #181818;
  --accent-red: #e11d48;
  --text-main: #f8fafc;
  --text-muted: #94a3b8;
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
}

html, body {
  background-color: var(--bg-oled);
  color: var(--text-main);
  font-family: var(--font-sans);
  overscroll-behavior: none;
  -webkit-tap-highlight-color: transparent;
}

.tabular-mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.safe-top { padding-top: max(12px, env(safe-area-inset-top)); }
.safe-bottom { padding-bottom: max(12px, env(safe-area-inset-bottom)); }
```

```ts
// web/src/types/protocol.ts
export interface EpisodeItem { id: string; label: string; active: boolean; href?: string | null; }
export interface SourceItem { id: string; label: string; active: boolean; }
export interface TrackItem { id: string; label: string; active: boolean; }
export interface ChapterItem { title: string; startTime: number; }

export interface MediaState {
  source: "opera" | "smtc" | "none";
  tabId?: number | null;
  frameId?: number | null;
  title: string;
  site: string;
  paused: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  canSeek: boolean;
  skipAdAvailable: boolean;
  episodes: EpisodeItem[];
  sources: SourceItem[];
  subtitles: TrackItem[];
  qualities: TrackItem[];
  chapters: ChapterItem[];
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  playerKind: string;
}

export interface BrowserTab {
  id: number;
  title: string;
  url: string;
  active: boolean;
  audible: boolean;
  muted: boolean;
  favIconUrl?: string;
  isPopupCandidate: boolean;
}

export interface AudioState {
  masterVolume: number;
  masterMuted: boolean;
  sessions: Array<{ pid: number; name: string; volume: number; muted: boolean }>;
  outputs: Array<{ id: string; name: string; active: boolean }>;
}

export interface SleepTimerState {
  active: boolean;
  remainingSeconds: number;
  action: "monitor_off" | "lock" | "sleep";
}

export interface ControllerSnapshot {
  extensionConnected: boolean;
  media: MediaState;
  tabs: BrowserTab[];
  popupCount: number;
  audio: AudioState;
  sleepTimer: SleepTimerState;
}
```

```ts
// web/src/hooks/useControllerSocket.ts
import { useCallback, useEffect, useRef, useState } from "react";
import type { ControllerSnapshot } from "../types/protocol";

const TOKEN_KEY = "lc_device_token";

export function resolveAuthToken(search: string): string {
  const params = new URLSearchParams(search);
  const fromQuery = params.get("token");
  if (fromQuery) {
    localStorage.setItem(TOKEN_KEY, fromQuery);
    return fromQuery;
  }
  return localStorage.getItem(TOKEN_KEY) || "";
}

const DEFAULT_STATE: ControllerSnapshot = {
  extensionConnected: false,
  media: {
    source: "none",
    title: "",
    site: "",
    paused: true,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
    volume: 1,
    muted: false,
    canSeek: false,
    skipAdAvailable: false,
    episodes: [],
    sources: [],
    subtitles: [],
    qualities: [],
    chapters: [],
    hasNextEpisode: false,
    hasPrevEpisode: false,
    playerKind: "html5",
  },
  tabs: [],
  popupCount: 0,
  audio: { masterVolume: 1, masterMuted: false, sessions: [], outputs: [] },
  sleepTimer: { active: false, remainingSeconds: 0, action: "monitor_off" },
};

export function useControllerSocket() {
  const [token, setToken] = useState<string>(() => resolveAuthToken(window.location.search));
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<ControllerSnapshot>(DEFAULT_STATE);
  const [windows, setWindows] = useState<Array<{ hwnd: number; title: string }>>([]);
  const wsRef = useRef<WebSocket | null>(null);

  const connect = useCallback(() => {
    if (!token) return;
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/client?token=${encodeURIComponent(token)}`);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      wsRef.current = null;
      setTimeout(connect, 1000);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "state:snapshot") setState(msg.payload);
      else if (msg.type === "state:media") setState((s) => ({ ...s, media: msg.payload }));
      else if (msg.type === "state:tabs") setState((s) => ({ ...s, tabs: msg.payload.tabs, popupCount: msg.payload.popupCount }));
      else if (msg.type === "state:audio") setState((s) => ({ ...s, audio: msg.payload }));
      else if (msg.type === "state:sleep_timer") setState((s) => ({ ...s, sleepTimer: msg.payload }));
      else if (msg.type === "state:extension") setState((s) => ({ ...s, extensionConnected: msg.payload.connected }));
      else if (msg.type === "state:windows") setWindows(msg.payload.windows || []);
    };
  }, [token]);

  useEffect(() => {
    connect();
    const onVis = () => {
      if (document.visibilityState === "visible") connect();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", connect);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pageshow", connect);
      wsRef.current?.close();
    };
  }, [connect]);

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const updateToken = useCallback((newToken: string) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
  }, []);

  return { token, updateToken, connected, state, windows, send };
}
```

```ts
// web/tests/setup.ts
import "@testing-library/jest-dom";
```

**Step 4: Run test to verify it passes**

Run: `cd web; npx vitest run tests/useControllerSocket.test.ts`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add web/package.json web/tsconfig.json web/vite.config.ts web/index.html web/public/ web/src/styles/index.css web/src/types/protocol.ts web/src/hooks/useControllerSocket.ts web/tests/setup.ts web/tests/useControllerSocket.test.ts
git commit -m "feat(web): scaffold iPhone OLED PWA and WebSocket reconnect hook"
```

---

### Task 11: PWA Pro Video Remote, Jog/Shuttle Wheel, Episodes Drawer & Eye-Free Mode

**Files:**
- Create: `web/src/components/formatTime.ts`
- Create: `web/src/components/JogWheel.tsx`
- Create: `web/src/components/EpisodesDrawer.tsx`
- Create: `web/src/components/EyeFreeOverlay.tsx`
- Create: `web/src/components/VideoRemote.tsx`
- Test: `web/tests/VideoRemote.test.tsx`

**Step 1: Write the failing test**

```tsx
// web/tests/VideoRemote.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VideoRemote } from "../src/components/VideoRemote";
import { computeJogDeltaSeconds } from "../src/components/JogWheel";
import type { MediaState } from "../src/types/protocol";

const sampleMedia: MediaState = {
  source: "opera",
  title: "Dune Part Two",
  site: "hdfilmcehennemi.tv",
  paused: false,
  currentTime: 3661,
  duration: 7200,
  playbackRate: 1,
  volume: 0.8,
  muted: false,
  canSeek: true,
  skipAdAvailable: true,
  episodes: [{ id: "ep-0", label: "1. Bölüm", active: true }],
  sources: [{ id: "src-0", label: "Altyazılı", active: true }],
  subtitles: [],
  qualities: [],
  chapters: [],
  hasNextEpisode: true,
  hasPrevEpisode: false,
  playerKind: "jwplayer",
};

describe("VideoRemote & JogWheel", () => {
  it("scales jog delta smoothly based on horizontal drag velocity", () => {
    expect(computeJogDeltaSeconds(10)).toBeGreaterThan(0);
    expect(computeJogDeltaSeconds(100)).toBeGreaterThan(computeJogDeltaSeconds(10) * 5);
  });

  it("renders title, Skip Ad button, and dispatches seekDelta +10 on tap", () => {
    const send = vi.fn();
    render(<VideoRemote media={sampleMedia} popupCount={1} send={send} />);
    expect(screen.getByText("Dune Part Two")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reklamı Atla/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "skipAd" });

    fireEvent.click(screen.getByRole("button", { name: /\+10 sn/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "seekDelta", value: 10 });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd web; npx vitest run tests/VideoRemote.test.tsx`
Expected: FAIL with missing `VideoRemote.tsx`

**Step 3: Write minimal implementation**

```ts
// web/src/components/formatTime.ts
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}
```

```tsx
// web/src/components/JogWheel.tsx
import { useRef, useState } from "react";

export function computeJogDeltaSeconds(dxPx: number): number {
  const sign = Math.sign(dxPx);
  const mag = Math.abs(dxPx);
  // 0.5x fine scrubbing near origin, quadratic boost for fast swipes
  return Number((sign * (mag * 0.08 + (mag * mag) * 0.004)).toFixed(1));
}

export function JogWheel({ onSeekDelta }: { onSeekDelta: (delta: number) => void }) {
  const startX = useRef<number | null>(null);
  const [deltaPreview, setDeltaPreview] = useState(0);

  return (
    <div
      role="slider"
      aria-label="Hassas Jog Sarma Çubuğu"
      aria-valuenow={deltaPreview}
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        startX.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (startX.current === null) return;
        const dx = e.clientX - startX.current;
        const sec = computeJogDeltaSeconds(dx);
        setDeltaPreview(sec);
      }}
      onPointerUp={() => {
        if (startX.current !== null && Math.abs(deltaPreview) >= 0.5) {
          onSeekDelta(deltaPreview);
        }
        startX.current = null;
        setDeltaPreview(0);
      }}
      onPointerCancel={() => {
        startX.current = null;
        setDeltaPreview(0);
      }}
      className="relative h-12 rounded-2xl bg-[#181818] border border-white/10 flex items-center justify-center touch-none cursor-ew-resize overflow-hidden"
    >
      <div className="flex gap-2 opacity-30 pointer-events-none">
        {Array.from({ length: 19 }).map((_, i) => (
          <span key={i} className={`w-0.5 rounded-full bg-slate-300 ${i === 9 ? "h-6 bg-rose-500 opacity-100" : "h-3"}`} />
        ))}
      </div>
      <span className="absolute text-xs font-medium tracking-wide text-slate-300 tabular-mono">
        {deltaPreview === 0 ? "JOG SARMA (SÜRÜKLE)" : `${deltaPreview > 0 ? "+" : ""}${deltaPreview}s`}
      </span>
    </div>
  );
}
```

```tsx
// web/src/components/EpisodesDrawer.tsx
import { X } from "@phosphor-icons/react";
import type { MediaState } from "../types/protocol";

export function EpisodesDrawer({
  open,
  media,
  onClose,
  send,
}: {
  open: boolean;
  media: MediaState;
  onClose: () => void;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end">
      <div className="w-full max-h-[75vh] bg-[#0C0C0D] border-t border-white/10 rounded-t-3xl p-5 safe-bottom flex flex-col gap-4 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-50">Bölümler & Kaynaklar</h3>
          <button
            type="button"
            aria-label="Kapat"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#181818] flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        {media.sources.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400">Kaynak / Dil</span>
            <div className="flex flex-wrap gap-2">
              {media.sources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => {
                    send("browser:select_source", { id: src.id });
                    onClose();
                  }}
                  className={`min-h-[44px] px-4 rounded-xl text-sm font-medium ${
                    src.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                  }`}
                >
                  {src.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {media.episodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400">Bölümler</span>
            <div className="grid grid-cols-2 gap-2">
              {media.episodes.map((ep) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    send("browser:select_episode", { id: ep.id });
                    onClose();
                  }}
                  className={`min-h-[44px] px-3 rounded-xl text-sm text-left truncate ${
                    ep.active ? "bg-[#E11D48] text-white font-semibold" : "bg-[#181818] text-slate-200"
                  }`}
                >
                  {ep.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
```

```tsx
// web/src/components/EyeFreeOverlay.tsx
import { FastForward, Pause, Play, Rewind, SpeakerHigh, SpeakerLow, X } from "@phosphor-icons/react";
import type { MediaState } from "../types/protocol";

export function EyeFreeOverlay({
  open,
  media,
  onClose,
  send,
}: {
  open: boolean;
  media: MediaState;
  onClose: () => void;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col justify-between p-5 safe-top safe-bottom">
      <div className="flex justify-between items-center">
        <span className="text-xs uppercase tracking-widest text-slate-500">Kör Modu</span>
        <button
          type="button"
          aria-label="Kör Modundan Çık"
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] rounded-full bg-[#121212] flex items-center justify-center text-slate-400"
        >
          <X size={22} />
        </button>
      </div>

      <button
        type="button"
        aria-label={media.paused ? "Oynat" : "Duraklat"}
        onClick={() => send("media:command", { action: "toggle" })}
        className="flex-1 my-4 rounded-3xl bg-[#0C0C0D] border border-white/10 active:bg-[#181818] flex items-center justify-center"
      >
        {media.paused ? <Play size={72} weight="fill" className="text-[#E11D48]" /> : <Pause size={72} weight="fill" className="text-slate-100" />}
      </button>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: -10 })}
          className="h-24 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2 text-lg font-semibold"
        >
          <Rewind size={28} /> -10s
        </button>
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: 10 })}
          className="h-24 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2 text-lg font-semibold"
        >
          +10s <FastForward size={28} />
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["volume_down"] })}
          className="h-20 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2"
        >
          <SpeakerLow size={26} /> Ses -
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["volume_up"] })}
          className="h-20 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2"
        >
          <SpeakerHigh size={26} /> Ses +
        </button>
      </div>
    </div>
  );
}
```

```tsx
// web/src/components/VideoRemote.tsx
import { useState } from "react";
import {
  ArrowsOut,
  FastForward,
  ListBullets,
  Moon,
  Pause,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpeakerSlash,
  Subtitles,
  Trash,
} from "@phosphor-icons/react";
import type { MediaState } from "../types/protocol";
import { formatTime } from "./formatTime";
import { JogWheel } from "./JogWheel";
import { EpisodesDrawer } from "./EpisodesDrawer";
import { EyeFreeOverlay } from "./EyeFreeOverlay";

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

export function VideoRemote({
  media,
  popupCount,
  send,
}: {
  media: MediaState;
  popupCount: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [eyeFree, setEyeFree] = useState(false);

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(media.playbackRate);
    const next = SPEEDS[(idx + 1) % SPEEDS.length];
    send("media:command", { action: "setRate", value: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className="uppercase tracking-wider">{media.site || "Operaya Hazır"}</span>
              {media.playerKind && <span className="px-2 py-0.5 rounded-full bg-[#181818] text-slate-300">{media.playerKind}</span>}
            </div>
            <h2 className="text-base font-semibold text-slate-50 truncate mt-1">
              {media.title || "Opera GX üzerinde bir video aç"}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Kör Modu"
            onClick={() => setEyeFree(true)}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#181818] flex items-center justify-center text-slate-200"
          >
            <Moon size={20} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <input
            type="range"
            aria-label="Video Zaman Çubuğu"
            min={0}
            max={Math.max(1, media.duration)}
            value={Math.min(media.currentTime, Math.max(1, media.duration))}
            disabled={!media.canSeek}
            onChange={(e) => send("media:command", { action: "seek", value: Number(e.target.value) })}
            className="w-full accent-[#E11D48] h-8 cursor-pointer"
          />
          <div className="flex justify-between text-xs text-slate-400 tabular-mono">
            <span>{formatTime(media.currentTime)}</span>
            <span>{formatTime(media.duration)}</span>
          </div>
        </div>

        <JogWheel onSeekDelta={(delta) => send("media:command", { action: "seekDelta", value: delta })} />
      </div>

      {media.skipAdAvailable && (
        <button
          type="button"
          onClick={() => send("media:command", { action: "skipAd" })}
          className="min-h-[48px] rounded-2xl bg-[#E11D48] text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-rose-950/50"
        >
          <SkipForward size={20} weight="fill" /> Reklamı Atla (Skip Ad)
        </button>
      )}

      {popupCount > 0 && (
        <button
          type="button"
          onClick={() => send("tabs:close_popup")}
          className="min-h-[44px] rounded-2xl bg-[#181818] border border-rose-500/40 text-rose-300 text-sm font-medium flex items-center justify-center gap-2"
        >
          <Trash size={18} /> Reklam Sekmesini Kapat ({popupCount})
        </button>
      )}

      <div className="grid grid-cols-5 gap-2">
        <button
          type="button"
          aria-label="-30 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: -30 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <Rewind size={20} /> -30s
        </button>
        <button
          type="button"
          aria-label="-10 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: -10 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <Rewind size={20} /> -10s
        </button>
        <button
          type="button"
          aria-label={media.paused ? "Oynat" : "Duraklat"}
          onClick={() => send("media:command", { action: "toggle" })}
          className="min-h-[56px] rounded-2xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          {media.paused ? <Play size={26} weight="fill" /> : <Pause size={26} weight="fill" />}
        </button>
        <button
          type="button"
          aria-label="+10 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: 10 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <FastForward size={20} /> +10s
        </button>
        <button
          type="button"
          aria-label="+30 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: 30 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <FastForward size={20} /> +30s
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: 85 })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs font-medium"
        >
          +85s İntro
        </button>
        <button
          type="button"
          onClick={cycleSpeed}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs font-semibold tabular-mono"
        >
          {media.playbackRate}x
        </button>
        <button
          type="button"
          aria-label="Ses Aç/Kapat"
          onClick={() => send("media:command", { action: "toggleMute" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"
        >
          {media.muted ? <SpeakerSlash size={20} className="text-rose-400" /> : <SpeakerHigh size={20} />}
        </button>
        <button
          type="button"
          aria-label="Tam Ekran"
          onClick={() => send("media:command", { action: "fullscreen" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"
        >
          <ArrowsOut size={20} />
        </button>
      </div>

      {(media.episodes.length > 0 || media.sources.length > 0 || media.hasNextEpisode || media.hasPrevEpisode) && (
        <div className="flex gap-2">
          {media.hasPrevEpisode && (
            <button
              type="button"
              onClick={() => send("browser:prev_episode")}
              className="min-h-[44px] px-3 rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center gap-1 text-xs"
            >
              <SkipBack size={16} /> Önceki
            </button>
          )}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex-1 min-h-[44px] rounded-xl bg-[#181818] flex items-center justify-center gap-2 text-sm font-medium"
          >
            <ListBullets size={18} /> Bölümler & Kaynaklar
          </button>
          {media.hasNextEpisode && (
            <button
              type="button"
              onClick={() => send("browser:next_episode")}
              className="min-h-[44px] px-3 rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center gap-1 text-xs"
            >
              Sonraki <SkipForward size={16} />
            </button>
          )}
        </div>
      )}

      {media.subtitles.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Subtitles size={18} className="text-slate-400 shrink-0" />
          {media.subtitles.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => send("media:command", { action: "setSubtitle", value: sub.id })}
              className={`min-h-[40px] px-3 rounded-lg text-xs shrink-0 ${
                sub.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {sub.label}
            </button>
          ))}
        </div>
      )}

      <EpisodesDrawer open={drawerOpen} media={media} onClose={() => setDrawerOpen(false)} send={send} />
      <EyeFreeOverlay open={eyeFree} media={media} onClose={() => setEyeFree(false)} send={send} />
    </div>
  );
}
```

**Step 4: Run test to verify it passes**

Run: `cd web; npx vitest run tests/VideoRemote.test.tsx`
Expected: PASS (`2 passed`)

**Step 5: Commit**

```bash
git add web/src/components/formatTime.ts web/src/components/JogWheel.tsx web/src/components/EpisodesDrawer.tsx web/src/components/EyeFreeOverlay.tsx web/src/components/VideoRemote.tsx web/tests/VideoRemote.test.tsx
git commit -m "feat(web): add OLED VideoRemote, JogWheel, EpisodesDrawer, and EyeFree mode"
```

---

### Task 12: PWA Trackpad + Cursor Loupe, Opera GX Tabs, PC System View & Final Build

**Files:**
- Create: `web/src/components/TrackpadView.tsx`
- Create: `web/src/components/TabsView.tsx`
- Create: `web/src/components/SystemView.tsx`
- Create: `web/src/App.tsx`
- Create: `web/src/main.tsx`
- Test: `web/tests/Views.test.tsx`

**Step 1: Write the failing test**

```tsx
// web/tests/Views.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TabsView } from "../src/components/TabsView";
import { SystemView } from "../src/components/SystemView";

describe("TabsView and SystemView", () => {
  it("switches and opens Opera tabs", () => {
    const send = vi.fn();
    render(
      <TabsView
        tabs={[{ id: 7, title: "YouTube", url: "https://youtube.com", active: true, audible: true, muted: false, isPopupCandidate: false }]}
        popupCount={0}
        send={send}
      />,
    );
    fireEvent.click(screen.getByText("YouTube"));
    expect(send).toHaveBeenCalledWith("tabs:switch", { tabId: 7 });
  });

  it("triggers sleep timer start", () => {
    const send = vi.fn();
    render(
      <SystemView
        audio={{ masterVolume: 0.7, masterMuted: false, sessions: [], outputs: [] }}
        sleepTimer={{ active: false, remainingSeconds: 0, action: "monitor_off" }}
        windows={[]}
        send={send}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /30 dk/i }));
    expect(send).toHaveBeenCalledWith("sleep_timer:start", { seconds: 1800, action: "monitor_off" });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd web; npx vitest run tests/Views.test.tsx`
Expected: FAIL with missing `TabsView.tsx` / `SystemView.tsx`

**Step 3: Write minimal implementation**

```tsx
// web/src/components/TrackpadView.tsx
import { useRef, useState } from "react";
import { Crosshair, MagnifyingGlassPlus, PaperPlaneRight, Trash } from "@phosphor-icons/react";

export function TrackpadView({
  token,
  send,
}: {
  token: string;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  const [sniper, setSniper] = useState(false);
  const [dragLock, setDragLock] = useState(false);
  const [text, setText] = useState("");
  const [loupeUrl, setLoupeUrl] = useState<string | null>(null);
  const lastPos = useRef<{ x: number; y: number } | null>(null);
  const pending = useRef({ dx: 0, dy: 0 });
  const rafId = useRef<number | null>(null);

  const flushMove = () => {
    rafId.current = null;
    if (pending.current.dx !== 0 || pending.current.dy !== 0) {
      send("input:mouse_move", { dx: Math.round(pending.current.dx), dy: Math.round(pending.current.dy) });
      pending.current = { dx: 0, dy: 0 };
    }
  };

  const openLoupe = () => {
    setLoupeUrl(`/api/loupe?token=${encodeURIComponent(token)}&t=${Date.now()}`);
  };

  const sendText = () => {
    if (!text) return;
    send("input:text", { text });
    setText("");
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          lastPos.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!lastPos.current) return;
          const rawDx = e.clientX - lastPos.current.x;
          const rawDy = e.clientY - lastPos.current.y;
          lastPos.current = { x: e.clientX, y: e.clientY };
          const mult = sniper ? 0.35 : 1.55;
          pending.current.dx += rawDx * mult;
          pending.current.dy += rawDy * mult;
          if (!rafId.current) rafId.current = requestAnimationFrame(flushMove);
        }}
        onPointerUp={() => {
          lastPos.current = null;
        }}
        onClick={() => send("input:mouse_click", { button: "left" })}
        className="h-60 rounded-3xl bg-[#0C0C0D] border border-white/10 touch-none flex items-center justify-center text-xs text-slate-500"
      >
        TRACKPAD ({sniper ? "HASSAS MOD" : "NORMAL"})
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "left" })}
          className="min-h-[48px] rounded-xl bg-[#0C0C0D] border border-white/10 text-sm font-medium"
        >
          Sol Tık
        </button>
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "right" })}
          className="min-h-[48px] rounded-xl bg-[#0C0C0D] border border-white/10 text-sm font-medium"
        >
          Sağ Tık
        </button>
        <button
          type="button"
          onClick={() => setSniper((v) => !v)}
          className={`min-h-[48px] rounded-xl flex items-center justify-center gap-1 text-xs font-medium ${
            sniper ? "bg-[#E11D48] text-white" : "bg-[#0C0C0D] border border-white/10"
          }`}
        >
          <Crosshair size={18} /> Hassas
        </button>
        <button
          type="button"
          onClick={openLoupe}
          className="min-h-[48px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-1 text-xs font-medium"
        >
          <MagnifyingGlassPlus size={18} /> Büyüteç
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button type="button" onClick={() => send("input:scroll", { dy: 240 })} className="min-h-[44px] rounded-xl bg-[#181818] text-xs">
          Yukarı Kaydır
        </button>
        <button type="button" onClick={() => send("input:scroll", { dy: -240 })} className="min-h-[44px] rounded-xl bg-[#181818] text-xs">
          Aşağı Kaydır
        </button>
        <button
          type="button"
          onClick={() => {
            const next = !dragLock;
            setDragLock(next);
            send(next ? "input:mouse_down" : "input:mouse_up", { button: "left" });
          }}
          className={`min-h-[44px] rounded-xl text-xs ${dragLock ? "bg-[#E11D48] text-white" : "bg-[#181818]"}`}
        >
          Sürükle
        </button>
        <button type="button" onClick={() => send("tabs:close_popup")} className="min-h-[44px] rounded-xl bg-[#181818] text-xs flex items-center justify-center gap-1">
          <Trash size={15} /> Reklam Sil
        </button>
      </div>

      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              sendText();
              send("input:hotkey", { keys: ["enter"] });
            }
          }}
          placeholder="Yaz veya dikte ile söyle..."
          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#0C0C0D] border border-white/10 text-sm text-slate-50"
        />
        <button
          type="button"
          aria-label="Metni Gönder"
          onClick={sendText}
          className="min-w-[48px] min-h-[46px] rounded-xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          <PaperPlaneRight size={20} weight="fill" />
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button type="button" onClick={() => send("input:hotkey", { keys: ["enter"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">Enter</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["backspace"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">Sil</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["escape"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">Esc</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["f11"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">F11</button>
      </div>

      {loupeUrl && (
        <div className="fixed inset-0 z-50 bg-black/85 flex flex-col items-center justify-center gap-4 p-6" onClick={() => setLoupeUrl(null)}>
          <img src={loupeUrl} alt="Cursor Loupe" className="w-64 h-64 rounded-2xl border border-rose-500/60" />
          <span className="text-xs text-slate-400">Kapatmak için dokun</span>
        </div>
      )}
    </div>
  );
}
```

```tsx
// web/src/components/TabsView.tsx
import { useState } from "react";
import { Plus, SpeakerHigh, SpeakerSlash, X } from "@phosphor-icons/react";
import type { BrowserTab } from "../types/protocol";

export function TabsView({
  tabs,
  popupCount,
  send,
}: {
  tabs: BrowserTab[];
  popupCount: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  const [urlInput, setUrlInput] = useState("");

  const openUrl = () => {
    if (!urlInput.trim()) return;
    send("tabs:open", { url: urlInput.trim() });
    setUrlInput("");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <input
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="URL aç veya film ara..."
          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#0C0C0D] border border-white/10 text-sm"
        />
        <button
          type="button"
          aria-label="Yeni Sekmede Aç"
          onClick={openUrl}
          className="min-w-[48px] min-h-[46px] rounded-xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          <Plus size={20} />
        </button>
      </div>

      {popupCount > 0 && (
        <button
          type="button"
          onClick={() => send("tabs:close_popup")}
          className="min-h-[44px] rounded-xl bg-[#181818] border border-rose-500/40 text-rose-300 text-sm"
        >
          Son Reklam Sekmesini Kapat ({popupCount})
        </button>
      )}

      <div className="flex flex-col gap-2">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`rounded-2xl p-3 border flex items-center gap-2 ${
              tab.active ? "bg-[#181818] border-[#E11D48]/60" : "bg-[#0C0C0D] border-white/10"
            }`}
          >
            <button
              type="button"
              onClick={() => send("tabs:switch", { tabId: tab.id })}
              className="flex-1 min-h-[44px] text-left min-w-0"
            >
              <div className="text-sm font-medium text-slate-100 truncate">{tab.title}</div>
              <div className="text-xs text-slate-400 truncate">{tab.url}</div>
            </button>
            <button
              type="button"
              aria-label="Sekme Sesini Aç/Kapat"
              onClick={() => send("tabs:mute", { tabId: tab.id })}
              className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center ${
                tab.audible ? "text-rose-400 bg-rose-950/40" : "text-slate-400 bg-[#181818]"
              }`}
            >
              {tab.muted ? <SpeakerSlash size={18} /> : <SpeakerHigh size={18} />}
            </button>
            <button
              type="button"
              aria-label="Sekmeyi Kapat"
              onClick={() => send("tabs:close", { tabId: tab.id })}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center"
            >
              <X size={18} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
```

```tsx
// web/src/components/SystemView.tsx
import { useEffect } from "react";
import { Desktop, Lock, MoonStars, SpeakerHigh, Timer } from "@phosphor-icons/react";
import type { AudioState, SleepTimerState } from "../types/protocol";
import { formatTime } from "./formatTime";

export function SystemView({
  audio,
  sleepTimer,
  windows,
  send,
}: {
  audio: AudioState;
  sleepTimer: SleepTimerState;
  windows: Array<{ hwnd: number; title: string }>;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  useEffect(() => {
    send("audio:refresh");
    send("system:windows_list");
  }, [send]);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold flex items-center gap-2"><SpeakerHigh size={18} /> Ana Ses</span>
          <span className="text-xs text-slate-400 tabular-mono">{Math.round(audio.masterVolume * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={audio.masterVolume}
          onChange={(e) => send("audio:master_volume", { value: Number(e.target.value) })}
          className="w-full accent-[#E11D48] h-8"
        />
        {audio.sessions.map((s) => (
          <div key={s.pid} className="flex flex-col gap-1 pt-2 border-t border-white/5">
            <div className="flex justify-between text-xs text-slate-300">
              <span>{s.name}</span>
              <span className="tabular-mono">{Math.round(s.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={s.volume}
              onChange={(e) => send("audio:session_volume", { pid: s.pid, value: Number(e.target.value) })}
              className="w-full accent-slate-300 h-7"
            />
          </div>
        ))}
        {audio.outputs.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5">
            {audio.outputs.map((out) => (
              <button
                key={out.id}
                type="button"
                onClick={() => send("audio:output_switch", { id: out.id })}
                className={`min-h-[44px] px-3 rounded-xl text-xs ${
                  out.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
                }`}
              >
                {out.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold flex items-center gap-2"><Timer size={18} /> Uyku Zamanlayıcı</span>
          {sleepTimer.active && <span className="text-xs text-rose-400 tabular-mono">{formatTime(sleepTimer.remainingSeconds)}</span>}
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[15, 30, 45, 60].map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => send("sleep_timer:start", { seconds: mins * 60, action: "monitor_off" })}
              className="min-h-[44px] rounded-xl bg-[#181818] text-xs font-medium"
            >
              {mins} dk
            </button>
          ))}
        </div>
        {sleepTimer.active && (
          <button type="button" onClick={() => send("sleep_timer:cancel")} className="min-h-[44px] rounded-xl bg-rose-950/60 text-rose-300 text-xs">
            Zamanlayıcıyı İptal Et
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={() => send("system:power", { action: "monitor_off" })} className="min-h-[48px] rounded-2xl bg-[#0C0C0D] border border-white/10 text-xs flex flex-col items-center justify-center gap-1">
          <Desktop size={18} /> Ekranı Kapat
        </button>
        <button type="button" onClick={() => send("system:power", { action: "lock" })} className="min-h-[48px] rounded-2xl bg-[#0C0C0D] border border-white/10 text-xs flex flex-col items-center justify-center gap-1">
          <Lock size={18} /> Kilitle
        </button>
        <button type="button" onClick={() => send("system:power", { action: "sleep" })} className="min-h-[48px] rounded-2xl bg-[#0C0C0D] border border-white/10 text-xs flex flex-col items-center justify-center gap-1">
          <MoonStars size={18} /> Uyku
        </button>
      </div>

      <button type="button" onClick={() => send("system:teleport_monitor")} className="min-h-[44px] rounded-xl bg-[#181818] text-xs font-medium">
        İmleci Diğer Monitöre Işınla
      </button>

      {windows.length > 0 && (
        <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-2">
          <span className="text-xs uppercase tracking-wider text-slate-400">Açık Pencereler</span>
          {windows.slice(0, 8).map((w) => (
            <button
              key={w.hwnd}
              type="button"
              onClick={() => send("system:window_focus", { hwnd: w.hwnd })}
              className="min-h-[44px] px-3 rounded-xl bg-[#181818] text-left text-xs text-slate-200 truncate"
            >
              {w.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
```

```tsx
// web/src/App.tsx
import { useState } from "react";
import { Browsers, Cursor, FilmSlate, SlidersHorizontal } from "@phosphor-icons/react";
import { useControllerSocket } from "./hooks/useControllerSocket";
import { VideoRemote } from "./components/VideoRemote";
import { TrackpadView } from "./components/TrackpadView";
import { TabsView } from "./components/TabsView";
import { SystemView } from "./components/SystemView";

type TabKey = "video" | "trackpad" | "tabs" | "system";

export function App() {
  const { token, updateToken, connected, state, windows, send } = useControllerSocket();
  const [tab, setTab] = useState<TabKey>("video");
  const [manualToken, setManualToken] = useState("");

  if (!token) {
    return (
      <div className="min-h-screen bg-black flex flex-col justify-center p-6 gap-4">
        <h1 className="text-xl font-bold">LANController Eşleştirme</h1>
        <p className="text-sm text-slate-400">PC'deki QR kodu okutun veya token girin.</p>
        <input
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value)}
          placeholder="Device Token"
          className="min-h-[48px] px-4 rounded-xl bg-[#0C0C0D] border border-white/10"
        />
        <button
          type="button"
          onClick={() => manualToken.trim() && updateToken(manualToken.trim())}
          className="min-h-[48px] rounded-xl bg-[#E11D48] text-white font-semibold"
        >
          Bağlan
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black flex flex-col">
      <header className="px-4 pb-2 safe-top flex items-center justify-between border-b border-white/5">
        <span className="text-sm font-semibold tracking-tight">LANController</span>
        <div className="flex items-center gap-2 text-xs">
          <span className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-rose-500"}`} />
          <span className="text-slate-400">{state.extensionConnected ? "Opera GX Bağlı" : "PC Modu"}</span>
        </div>
      </header>

      <main className="flex-1 p-4 pb-24 overflow-y-auto">
        {tab === "video" && <VideoRemote media={state.media} popupCount={state.popupCount} send={send} />}
        {tab === "trackpad" && <TrackpadView token={token} send={send} />}
        {tab === "tabs" && <TabsView tabs={state.tabs} popupCount={state.popupCount} send={send} />}
        {tab === "system" && <SystemView audio={state.audio} sleepTimer={state.sleepTimer} windows={windows} send={send} />}
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-[#0C0C0D]/95 backdrop-blur-md border-t border-white/10 px-2 pt-2 safe-bottom grid grid-cols-4 gap-1">
        {[
          { key: "video" as const, label: "Kumanda", icon: FilmSlate },
          { key: "trackpad" as const, label: "Trackpad", icon: Cursor },
          { key: "tabs" as const, label: "Sekmeler", icon: Browsers },
          { key: "system" as const, label: "PC & Ses", icon: SlidersHorizontal },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              tab === key ? "text-[#E11D48]" : "text-slate-400"
            }`}
          >
            <Icon size={22} weight={tab === key ? "fill" : "regular"} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
```

```tsx
// web/src/main.tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

**Step 4: Run all tests & build PWA into `server/static/`**

Run: `cd web; npx vitest run; npm run build; cd ..; python -m pytest server/tests -v`
Expected: PASS on all Vitest & Pytest suites, and `server/static/index.html` built cleanly.

**Step 5: Commit**

```bash
git add web/src/ web/tests/Views.test.tsx
git commit -m "feat(web): add Trackpad+Loupe, Opera Tabs, System Audio/Power views, and final PWA build"
```
