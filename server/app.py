from __future__ import annotations

import asyncio
import json
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable
from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from server.config import ServerConfig, load_or_create_config
from server.hub import ActionDispatcher, ConnectionHub
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip


COOKIE_NAME = "lc_token"
COOKIE_MAX_AGE = 365 * 24 * 60 * 60


def _is_allowed_extension_origin(origin: str | None) -> bool:
    if not origin:
        return True
    return origin.startswith(("chrome-extension://", "extension://"))


def _require_loopback(request: Request) -> None:
    client_host = request.client.host if request.client else ""
    if client_host not in ("127.0.0.1", "::1", "testclient"):
        raise HTTPException(status_code=403, detail="Loopback only")


def create_app(
    config: ServerConfig | None = None,
    system_handler: ActionDispatcher | None = None,
    loupe_provider: Callable[[], bytes | None] | None = None,
    screen_provider: Callable[[int, int, int], dict[str, Any] | None] | None = None,
    audio_stream_factory: Callable[[], AsyncIterator[bytes]] | None = None,
    static_dir: Path | None = None,
    startup_hook: Callable[[FastAPI], Awaitable[None]] | None = None,
    clipboard_writer: Callable[[str], bool] | None = None,
    open_extensions_handler: Callable[[], bool] | None = None,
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

    @app.get("/api/auth/check")
    async def auth_check(pin: str = Query("")):
        if pin != cfg.device_token:
            return JSONResponse({"valid": False}, status_code=403)
        res = JSONResponse({"valid": True})
        res.set_cookie(COOKIE_NAME, cfg.device_token, max_age=COOKIE_MAX_AGE, path="/", samesite="lax")
        return res

    @app.get("/api/pair")
    async def pair_info(request_host: str | None = None):
        ip = request_host or get_lan_ip()
        url = build_pairing_url(ip, cfg.port, cfg.device_token)
        return {"url": url, "ip": ip, "port": cfg.port, "pin": cfg.device_token}

    @app.get("/api/pair/qr")
    async def pair_qr():
        url = build_pairing_url(get_lan_ip(), cfg.port, cfg.device_token)
        return Response(content=generate_qr_png_bytes(url), media_type="image/png")

    @app.get("/pair")
    async def pair_page(request: Request):
        _require_loopback(request)
        from server.tray import render_pairing_html

        return HTMLResponse(render_pairing_html(cfg, extension_connected=hub.state.extension_connected))

    @app.get("/extension-guide")
    async def extension_guide_page(request: Request):
        _require_loopback(request)
        from server.tray import render_extension_guide_html

        return HTMLResponse(render_extension_guide_html(extension_connected=hub.state.extension_connected))

    @app.post("/api/extension/copy-path")
    async def copy_extension_path(request: Request):
        _require_loopback(request)
        ext_dist = (Path(__file__).resolve().parents[1] / "extension" / "dist").resolve()
        if clipboard_writer is not None:
            writer = clipboard_writer
        else:
            from server.win32_input import set_clipboard_text

            writer = set_clipboard_text
        ok = await asyncio.to_thread(writer, str(ext_dist))
        return {"ok": bool(ok), "path": str(ext_dist)}

    @app.post("/api/extension/open-extensions")
    async def open_extensions_page(request: Request):
        _require_loopback(request)
        if open_extensions_handler is not None:
            handler = open_extensions_handler
        else:
            from server.win32_input import Win32Controller

            handler = Win32Controller().open_opera_extensions
        ok = await asyncio.to_thread(handler)
        return {"ok": bool(ok)}

    @app.get("/api/loupe")
    async def loupe(request: Request, token: str = Query("")):
        effective = token or request.cookies.get(COOKIE_NAME, "")
        if effective != cfg.device_token:
            raise HTTPException(status_code=403, detail="Invalid token")
        if not loupe_provider:
            raise HTTPException(status_code=503, detail="Loupe unavailable")
        data = loupe_provider()
        if not data:
            raise HTTPException(status_code=503, detail="Capture failed")
        return Response(content=data, media_type="image/jpeg")

    @app.websocket("/ws/client")
    async def ws_client(ws: WebSocket, token: str = Query("")):
        effective = token or ws.cookies.get(COOKIE_NAME, "")
        if effective != cfg.device_token:
            await ws.close(code=4403)
            return
        await hub.register_client(ws)
        try:
            while True:
                msg = await ws.receive_json()
                await hub.handle_client_message(msg)
        except WebSocketDisconnect:
            hub.unregister_client(ws)

    @app.websocket("/ws/screen")
    async def ws_screen(
        ws: WebSocket,
        token: str = Query(""),
        monitor: int = Query(0),
        max_width: int = Query(1920),
        quality: int = Query(82),
        fps: int = Query(60),
    ):
        effective = token or ws.cookies.get(COOKIE_NAME, "")
        if effective != cfg.device_token:
            await ws.close(code=4403)
            return
        await ws.accept()
        if not screen_provider:
            await ws.close(code=1011)
            return

        cur_mon = monitor
        cur_w = max_width
        cur_q = quality
        cur_fps = max(5, min(60, fps))
        pending_task: asyncio.Task[dict[str, Any] | None] | None = None
        try:
            while True:
                t_start = time.perf_counter()
                if pending_task is not None:
                    frame = await pending_task
                    pending_task = None
                else:
                    frame = await asyncio.to_thread(screen_provider, cur_mon, cur_w, cur_q)
                if not frame:
                    await asyncio.sleep(0.2)
                    continue
                await ws.send_json({
                    "type": "screen:meta",
                    "monitors": frame["monitors"],
                    "monitor": frame["monitor"],
                    "cursor": frame.get("cursor"),
                })
                await ws.send_bytes(frame["jpeg"])
                # Pipeline next capture while waiting for client ACK
                pending_task = asyncio.create_task(asyncio.to_thread(screen_provider, cur_mon, cur_w, cur_q))
                ack = await ws.receive_json()
                prev_cfg = (cur_mon, cur_w, cur_q)
                if "monitor" in ack:
                    cur_mon = int(ack["monitor"])
                if "maxWidth" in ack:
                    w_val = int(ack["maxWidth"])
                    cur_w = 0 if w_val <= 0 else max(320, min(3840, w_val))
                if "quality" in ack:
                    cur_q = max(20, min(95, int(ack["quality"])))
                if "fps" in ack:
                    cur_fps = max(5, min(60, int(ack["fps"])))
                if (cur_mon, cur_w, cur_q) != prev_cfg and pending_task is not None:
                    # Apply changed resolution/quality immediately on the next frame
                    await pending_task
                    pending_task = None
                elapsed = time.perf_counter() - t_start
                min_interval = 1.0 / float(cur_fps)
                if elapsed < min_interval:
                    await asyncio.sleep(min_interval - elapsed)
        except WebSocketDisconnect:
            pass
        finally:
            if pending_task is not None and not pending_task.done():
                pending_task.cancel()
                try:
                    await pending_task
                except BaseException:
                    pass

    @app.websocket("/ws/audio")
    async def ws_audio(ws: WebSocket, token: str = Query("")):
        effective = token or ws.cookies.get(COOKIE_NAME, "")
        if effective != cfg.device_token:
            await ws.close(code=4403)
            return
        await ws.accept()
        if not audio_stream_factory:
            await ws.close(code=1011)
            return
        await ws.send_json({"type": "audio:meta", "sampleRate": 48000, "channels": 2, "format": "s16le"})
        stream = audio_stream_factory()
        try:
            async for chunk in stream:
                await ws.send_bytes(chunk)
        except WebSocketDisconnect:
            pass
        finally:
            aclose = getattr(stream, "aclose", None)
            if callable(aclose):
                try:
                    await aclose()
                except Exception:
                    pass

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

        NO_STORE = {"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"}

        @app.get("/manifest.webmanifest")
        async def serve_manifest(request: Request, token: str = Query("")):
            manifest_path = resolved_static / "manifest.webmanifest"
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            effective = token or request.cookies.get(COOKIE_NAME, "")
            if effective == cfg.device_token:
                data["start_url"] = f"/?token={cfg.device_token}"
            return JSONResponse(data, media_type="application/manifest+json", headers=NO_STORE)

        @app.get("/")
        async def serve_index(request: Request, token: str = Query("")):
            html = (resolved_static / "index.html").read_text(encoding="utf-8")
            effective = token or request.cookies.get(COOKIE_NAME, "")
            if effective == cfg.device_token:
                html = html.replace('href="/manifest.webmanifest"', f'href="/manifest.webmanifest?token={cfg.device_token}"')
                res = HTMLResponse(html, headers=NO_STORE)
                res.set_cookie(COOKIE_NAME, cfg.device_token, max_age=COOKIE_MAX_AGE, path="/", samesite="lax")
                return res
            return HTMLResponse(html, headers=NO_STORE)

        @app.get("/{full_path:path}")
        async def serve_static_fallback(full_path: str):
            candidate = (resolved_static / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(resolved_static.resolve()):
                return FileResponse(candidate)
            return FileResponse(resolved_static / "index.html")

    return app
