from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Awaitable, Callable
from fastapi import FastAPI, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from server.config import ServerConfig, load_or_create_config
from server.hub import ActionDispatcher, ConnectionHub
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


def _is_allowed_extension_origin(origin: str | None) -> bool:
    if not origin:
        return True
    return origin.startswith(("chrome-extension://", "extension://"))


def create_app(
    config: ServerConfig | None = None,
    system_handler: ActionDispatcher | None = None,
    loupe_provider: Callable[[], bytes | None] | None = None,
    static_dir: Path | None = None,
    startup_hook: Callable[[FastAPI], Awaitable[None]] | None = None,
) -> FastAPI:
    cfg = config or load_or_create_config()
    hub = ConnectionHub()
    hub.system_handler = system_handler

    @asynccontextmanager
    async def lifespan(target_app: FastAPI):
        if startup_hook:
            await startup_hook(target_app)
        yield

    app = FastAPI(title="LANController", version="1.0.0", lifespan=lifespan)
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
        origin = ws.headers.get("origin")
        if client_host not in ("127.0.0.1", "::1", "testclient"):
            await ws.close(code=4403)
            return
        if not _is_allowed_extension_origin(origin):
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
