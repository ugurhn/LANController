from __future__ import annotations

from typing import Any, Awaitable, Callable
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
        elif msg_type == "ext:ping":
            await self.send_to_extension({"type": "ext:pong", "payload": {}})

    async def handle_client_message(self, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type", "")
        payload = msg.get("payload", {})
        if msg_type.startswith(("media:", "tabs:", "browser:")):
            sent = await self.send_to_extension({"type": msg_type, "payload": payload})
            if not sent and self.system_handler:
                await self.system_handler(msg_type, payload)
        elif self.system_handler:
            await self.system_handler(msg_type, payload)
