from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
import inspect
from pathlib import Path
import time
from typing import Any, AsyncIterator, Awaitable, Callable
from fastapi import Body, FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from server.approval import DeviceApprovalManager, PinRateLimiter, derive_fallback_device_id
from server.audio_stream import encode_ulaw
from server.config import (
    ServerConfig,
    get_device_permissions,
    is_device_approved,
    load_or_create_config,
    resolve_approved_device_id,
    revoke_all_devices,
    revoke_device,
    set_mic_stream_enabled,
    set_tunnel_enabled,
    touch_device_seen,
    update_device_settings,
)
from server.hub import ActionDispatcher, ConnectionHub
from server.pairing import build_pairing_url, generate_qr_png_bytes, get_lan_ip
from server.tunnel import CloudflareTunnelManager


COOKIE_NAME = "lc_token"
DEVICE_COOKIE_NAME = "lc_device"
COOKIE_MAX_AGE = 365 * 24 * 60 * 60


def _is_allowed_extension_origin(origin: str | None) -> bool:
    if not origin:
        return True
    return origin.startswith(("chrome-extension://", "extension://"))


def _require_loopback(request: Request) -> None:
    client_host = request.client.host if request.client else ""
    if client_host not in ("127.0.0.1", "::1", "testclient"):
        raise HTTPException(status_code=403, detail="Loopback only")
    if (
        request.headers.get("cf-connecting-ip")
        or request.headers.get("cf-ray")
        or request.headers.get("x-forwarded-for")
        or request.headers.get("x-forwarded-host")
    ):
        raise HTTPException(status_code=403, detail="Direct loopback only")
    if client_host != "testclient":
        host_hdr = (request.headers.get("host") or "").split(":")[0].lower()
        if host_hdr and host_hdr not in ("127.0.0.1", "localhost", "[::1]", "::1"):
            raise HTTPException(status_code=403, detail="Direct loopback only")


def _client_ip_and_via(conn: Request | WebSocket) -> tuple[str, str]:
    cf_ip = conn.headers.get("cf-connecting-ip")
    xff = conn.headers.get("x-forwarded-for")
    cf_ray = conn.headers.get("cf-ray")
    host_hdr = (conn.headers.get("host") or "").lower()
    if cf_ip or cf_ray or xff or "trycloudflare.com" in host_hdr:
        ip = (cf_ip or (xff.split(",")[0].strip() if xff else "") or (conn.client.host if conn.client else "")).strip()
        return ip or "unknown", "Cloudflare Tunnel"
    ip = conn.client.host if conn.client else ""
    return ip or "local", "Local Wi-Fi"


def _set_auth_cookies(res: Response, device_token: str, device_secret: str = "") -> None:
    res.set_cookie(COOKIE_NAME, device_token, max_age=COOKIE_MAX_AGE, path="/", samesite="lax")
    if device_secret:
        res.set_cookie(
            DEVICE_COOKIE_NAME,
            device_secret,
            max_age=COOKIE_MAX_AGE,
            path="/",
            httponly=True,
            samesite="lax",
        )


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
    approval_manager: DeviceApprovalManager | None = None,
    tunnel_manager: CloudflareTunnelManager | None = None,
    rate_limiter: PinRateLimiter | None = None,
) -> FastAPI:
    cfg = config or load_or_create_config()
    hub = ConnectionHub()
    hub.system_handler = system_handler
    limiter = rate_limiter or PinRateLimiter()
    approvals = approval_manager or DeviceApprovalManager(cfg)
    tunnel = tunnel_manager or CloudflareTunnelManager(local_port=cfg.port)

    def _is_authorized(token_val: str, device_id: str, device_secret: str) -> bool:
        if token_val != cfg.device_token:
            return False
        if not cfg.require_device_approval:
            return True
        return is_device_approved(cfg, device_id, device_secret)

    @asynccontextmanager
    async def lifespan(target_app: FastAPI):
        if startup_hook:
            await startup_hook(target_app)
        yield

    app = FastAPI(title="LANController", version="1.0.0", lifespan=lifespan)
    app.state.config = cfg
    app.state.hub = hub
    app.state.approvals = approvals
    app.state.tunnel = tunnel

    @app.get("/api/health")
    async def health():
        return {
            "status": "ok",
            "extensionConnected": hub.state.extension_connected,
            "clients": len(hub.clients),
            "micEnabled": cfg.mic_stream_enabled,
        }

    @app.get("/api/auth/check")
    async def auth_check(
        request: Request,
        pin: str = Query(""),
        device_id: str = Query(""),
        device_name: str = Query("Phone"),
        device_secret: str = Query(""),
    ):
        ip, via = _client_ip_and_via(request)
        locked_for = limiter.is_limited(ip)
        if locked_for > 0:
            return JSONResponse({"valid": False, "locked": True, "retryAfter": locked_for}, status_code=429)

        if pin != cfg.device_token:
            retry_after = limiter.record_failure(ip)
            if retry_after > 0:
                return JSONResponse({"valid": False, "locked": True, "retryAfter": retry_after}, status_code=429)
            return JSONResponse({"valid": False}, status_code=403)

        limiter.reset(ip)
        if not cfg.require_device_approval:
            res = JSONResponse({"valid": True, "status": "approved"})
            _set_auth_cookies(res, cfg.device_token)
            return res

        ua = request.headers.get("user-agent", "")
        eff_device_id = (device_id or "").strip() or derive_fallback_device_id(ip, ua)
        existing_entry = cfg.approved_devices.get(eff_device_id)
        if isinstance(existing_entry, dict) and existing_entry.get("blocked", False):
            return JSONResponse({"valid": False, "status": "denied"}, status_code=403)

        eff_secret = device_secret or request.cookies.get(DEVICE_COOKIE_NAME, "")
        if is_device_approved(cfg, eff_device_id, eff_secret):
            touch_device_seen(cfg, eff_device_id)
            res = JSONResponse({"valid": True, "status": "approved", "deviceSecret": eff_secret})
            _set_auth_cookies(res, cfg.device_token, eff_secret)
            return res

        req = approvals.create_or_get_request(device_id=eff_device_id, device_name=device_name, via=via, ip=ip)
        if req.status == "denied":
            return JSONResponse({"valid": False, "status": "denied"}, status_code=403)
        return JSONResponse({"valid": True, "status": "pending", "requestId": req.request_id}, status_code=202)

    @app.get("/api/auth/status")
    async def auth_status(request_id: str = Query("")):
        req = approvals.get_request(request_id)
        if not req or req.status == "denied":
            return JSONResponse({"status": "denied"}, status_code=403)
        if req.status == "pending":
            return {"status": "pending"}
        res = JSONResponse({
            "status": "approved",
            "deviceToken": cfg.device_token,
            "deviceSecret": req.device_secret,
        })
        _set_auth_cookies(res, cfg.device_token, req.device_secret)
        return res

    @app.get("/api/pair")
    async def pair_info(request: Request, request_host: str | None = None):
        _require_loopback(request)
        ip = request_host or get_lan_ip()
        url = build_pairing_url(ip, cfg.port, cfg.device_token)
        t_snap = tunnel.snapshot()
        t_url = f"{t_snap['publicUrl']}/?token={cfg.device_token}" if t_snap.get("publicUrl") else None
        return {
            "url": url,
            "ip": ip,
            "port": cfg.port,
            "pin": cfg.device_token,
            "tunnelUrl": t_url,
            "tunnel": t_snap,
            "micEnabled": cfg.mic_stream_enabled,
        }

    @app.get("/api/pair/qr")
    async def pair_qr(request: Request, target: str = Query("lan")):
        _require_loopback(request)
        if target == "tunnel":
            pub = tunnel.snapshot().get("publicUrl")
            if not pub:
                raise HTTPException(status_code=404, detail="Tunnel not running")
            url = f"{pub}/?token={cfg.device_token}"
        else:
            url = build_pairing_url(get_lan_ip(), cfg.port, cfg.device_token)
        return Response(content=generate_qr_png_bytes(url), media_type="image/png")

    @app.get("/pair")
    async def pair_page(request: Request):
        _require_loopback(request)
        from server.tray import render_pairing_html

        return HTMLResponse(
            render_pairing_html(
                cfg,
                extension_connected=hub.state.extension_connected,
                tunnel_snapshot=tunnel.snapshot(),
                pending=approvals.list_pending(),
            )
        )

    @app.post("/api/audio/mic-toggle")
    async def toggle_mic_stream(request: Request):
        _require_loopback(request)
        set_mic_stream_enabled(cfg, not cfg.mic_stream_enabled, path=approvals.config_path)
        return {"ok": True, "micEnabled": cfg.mic_stream_enabled}

    @app.get("/api/tunnel/status")
    async def tunnel_status(request: Request):
        _require_loopback(request)
        snap = tunnel.snapshot()
        pub = snap.get("publicUrl")
        return {
            **snap,
            "enabled": cfg.tunnel_enabled,
            "micEnabled": cfg.mic_stream_enabled,
            "qrUrl": f"{pub}/?token={cfg.device_token}" if pub else None,
        }

    @app.post("/api/tunnel/toggle")
    async def tunnel_toggle(request: Request):
        _require_loopback(request)
        snap = tunnel.snapshot()
        if snap["status"] in ("downloading", "starting", "running"):
            await asyncio.to_thread(tunnel.stop)
            set_tunnel_enabled(cfg, False, path=approvals.config_path)
        else:
            set_tunnel_enabled(cfg, True, path=approvals.config_path)
            tunnel.start(local_port=cfg.port, auto_download=True)
        cur = tunnel.snapshot()
        return {**cur, "enabled": cfg.tunnel_enabled}

    @app.post("/api/tunnel/copy")
    async def tunnel_copy(request: Request):
        _require_loopback(request)
        pub = tunnel.snapshot().get("publicUrl")
        if not pub:
            return {"ok": False, "url": None}
        full_url = f"{pub}/?token={cfg.device_token}"
        if clipboard_writer is not None:
            writer = clipboard_writer
        else:
            from server.win32_input import set_clipboard_text

            writer = set_clipboard_text
        ok = await asyncio.to_thread(writer, full_url)
        return {"ok": bool(ok), "url": full_url}

    @app.get("/api/devices")
    async def list_devices(request: Request):
        _require_loopback(request)
        online_ids = hub.get_online_device_ids()
        approved = [
            {
                "deviceId": dev_id,
                "name": info.get("name", "Phone"),
                "via": info.get("via", ""),
                "ip": info.get("ip", ""),
                "approvedAt": info.get("approved_at", 0),
                "lastSeen": info.get("last_seen", 0),
                "blocked": bool(info.get("blocked", False)),
                "online": dev_id in online_ids,
                "permissions": info.get("permissions") or {"input": True, "screen": True, "audio": True},
            }
            for dev_id, info in cfg.approved_devices.items()
        ]
        return {"approved": approved, "pending": approvals.list_pending(), "liveClients": len(hub.clients)}

    @app.post("/api/devices/pending/{request_id}/approve")
    async def approve_pending_device(request: Request, request_id: str):
        _require_loopback(request)
        req = approvals.approve(request_id)
        if not req:
            raise HTTPException(status_code=404, detail="Request not found")
        return {"ok": True, "deviceId": req.device_id}

    @app.post("/api/devices/pending/{request_id}/deny")
    async def deny_pending_device(request: Request, request_id: str):
        _require_loopback(request)
        req = approvals.deny(request_id)
        if not req:
            raise HTTPException(status_code=404, detail="Request not found")
        return {"ok": True}

    @app.patch("/api/devices/{device_id}")
    async def patch_device(request: Request, device_id: str, body: dict[str, Any] = Body(...)):
        _require_loopback(request)
        updated = update_device_settings(
            cfg,
            device_id=device_id,
            name=body.get("name"),
            blocked=body.get("blocked"),
            permissions=body.get("permissions"),
            path=approvals.config_path,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="Device not found")
        if updated.get("blocked", False):
            await hub.disconnect_device(device_id)
        return {"ok": True, "deviceId": device_id}

    @app.post("/api/devices/{device_id}/disconnect")
    async def disconnect_device_endpoint(request: Request, device_id: str):
        _require_loopback(request)
        await hub.disconnect_device(device_id)
        return {"ok": True}

    @app.delete("/api/devices/{device_id}")
    async def remove_approved_device(request: Request, device_id: str):
        _require_loopback(request)
        if device_id == "all":
            for did in list(cfg.approved_devices.keys()):
                await hub.disconnect_device(did)
            revoke_all_devices(cfg, path=approvals.config_path)
            return {"ok": True}
        await hub.disconnect_device(device_id)
        return {"ok": revoke_device(cfg, device_id, path=approvals.config_path)}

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
    async def loupe(
        request: Request,
        token: str = Query(""),
        device_id: str = Query(""),
        device_secret: str = Query(""),
    ):
        effective = token or request.cookies.get(COOKIE_NAME, "")
        eff_dev = device_secret or request.cookies.get(DEVICE_COOKIE_NAME, "")
        if not _is_authorized(effective, device_id, eff_dev):
            raise HTTPException(status_code=403, detail="Unauthorized")
        if not get_device_permissions(cfg, device_id, eff_dev).get("screen", True):
            raise HTTPException(status_code=403, detail="Screen permission disabled")
        if not loupe_provider:
            raise HTTPException(status_code=503, detail="Loupe unavailable")
        data = loupe_provider()
        if not data:
            raise HTTPException(status_code=503, detail="Capture failed")
        return Response(content=data, media_type="image/jpeg")

    @app.websocket("/ws/client")
    async def ws_client(
        ws: WebSocket,
        token: str = Query(""),
        device_id: str = Query(""),
        device_secret: str = Query(""),
    ):
        effective = token or ws.cookies.get(COOKIE_NAME, "")
        eff_dev = device_secret or ws.cookies.get(DEVICE_COOKIE_NAME, "")
        if not _is_authorized(effective, device_id, eff_dev):
            await ws.close(code=4403)
            return
        resolved_id = resolve_approved_device_id(cfg, device_id, eff_dev) or device_id
        touch_device_seen(cfg, resolved_id)
        await hub.register_client(ws, device_id=resolved_id)
        try:
            while True:
                msg = await ws.receive_json()
                touch_device_seen(cfg, resolved_id)
                perms = get_device_permissions(cfg, resolved_id, eff_dev)
                await hub.handle_client_message(msg, permissions=perms)
        except WebSocketDisconnect:
            hub.unregister_client(ws)

    @app.websocket("/ws/screen")
    async def ws_screen(
        ws: WebSocket,
        token: str = Query(""),
        device_id: str = Query(""),
        device_secret: str = Query(""),
        monitor: int = Query(0),
        max_width: int = Query(1920),
        quality: int = Query(82),
        fps: int = Query(60),
    ):
        effective = token or ws.cookies.get(COOKIE_NAME, "")
        eff_dev = device_secret or ws.cookies.get(DEVICE_COOKIE_NAME, "")
        if not _is_authorized(effective, device_id, eff_dev):
            await ws.close(code=4403)
            return
        resolved_id = resolve_approved_device_id(cfg, device_id, eff_dev) or device_id
        if not get_device_permissions(cfg, resolved_id, eff_dev).get("screen", True):
            await ws.close(code=4403)
            return
        await ws.accept()
        if not screen_provider:
            await ws.close(code=1011)
            return

        hub.register_stream(resolved_id, ws)
        try:
            sig_params = inspect.signature(screen_provider).parameters
            supports_skip = "skip_if_unchanged" in sig_params and "prev_state" in sig_params
        except (TypeError, ValueError):
            supports_skip = False

        prev_state: dict[str, Any] = {}
        stream_state: dict[str, Any] = {
            "mon": int(monitor),
            "w": int(max_width),
            "q": max(20, min(95, int(quality))),
            "fps": max(5, min(60, int(fps))),
            "paused": False,
            "next_ready": True,
            "force_keyframe": True,
            "disconnected": False,
        }
        wake_event = asyncio.Event()

        def capture_sync(mon_i: int, width_i: int, qual_i: int, skip: bool) -> dict[str, Any] | None:
            if supports_skip:
                return screen_provider(mon_i, width_i, qual_i, skip_if_unchanged=skip, prev_state=prev_state)
            return screen_provider(mon_i, width_i, qual_i)

        async def _cancel_task(task: asyncio.Task[Any] | None) -> None:
            if task is not None and not task.done():
                task.cancel()
                try:
                    await task
                except BaseException:
                    pass

        async def _wait_wake(timeout_sec: float, check_ready: bool = False) -> None:
            wake_event.clear()
            if stream_state["disconnected"]:
                return
            if check_ready and not (stream_state["paused"] or not stream_state["next_ready"]):
                return
            if not check_ready and stream_state["paused"]:
                return
            try:
                await asyncio.wait_for(wake_event.wait(), timeout=max(0.005, timeout_sec))
            except asyncio.TimeoutError:
                pass

        async def _read_controls() -> None:
            try:
                while True:
                    msg = await ws.receive_json()
                    msg_type = str(msg.get("type", "next"))
                    prev_cfg = (stream_state["mon"], stream_state["w"], stream_state["q"])
                    if "monitor" in msg:
                        stream_state["mon"] = int(msg["monitor"])
                    if "maxWidth" in msg:
                        w_val = int(msg["maxWidth"])
                        stream_state["w"] = 0 if w_val <= 0 else max(320, min(3840, w_val))
                    if "quality" in msg:
                        stream_state["q"] = max(20, min(95, int(msg["quality"])))
                    if "fps" in msg:
                        stream_state["fps"] = max(5, min(60, int(msg["fps"])))
                    if (stream_state["mon"], stream_state["w"], stream_state["q"]) != prev_cfg:
                        stream_state["force_keyframe"] = True
                        prev_state.clear()
                    if msg_type == "pause":
                        stream_state["paused"] = True
                        stream_state["next_ready"] = False
                    elif msg_type == "resume":
                        stream_state["paused"] = False
                        stream_state["force_keyframe"] = True
                        stream_state["next_ready"] = True
                    elif msg_type != "config":
                        stream_state["next_ready"] = True
                    wake_event.set()
            except (WebSocketDisconnect, Exception):
                stream_state["disconnected"] = True
                wake_event.set()

        reader_task = asyncio.create_task(_read_controls())
        pending_task: asyncio.Task[dict[str, Any] | None] | None = None
        pending_cfg: tuple[int, int, int] | None = None
        last_cursor: Any = None
        last_monitor: Any = None

        try:
            while not stream_state["disconnected"]:
                if not get_device_permissions(cfg, resolved_id, eff_dev).get("screen", True):
                    await ws.close(code=4403)
                    break

                if stream_state["paused"] or not stream_state["next_ready"]:
                    if stream_state["paused"]:
                        await _cancel_task(pending_task)
                        pending_task = None
                        pending_cfg = None
                    await _wait_wake(0.5, check_ready=True)
                    continue

                t_start = time.perf_counter()
                cur_cfg = (stream_state["mon"], stream_state["w"], stream_state["q"])

                if pending_task is not None and (pending_cfg != cur_cfg or stream_state["force_keyframe"]):
                    await _cancel_task(pending_task)
                    pending_task = None
                    pending_cfg = None

                if pending_task is not None:
                    frame = await pending_task
                    pending_task = None
                    pending_cfg = None
                else:
                    use_skip = not stream_state["force_keyframe"]
                    frame = await asyncio.to_thread(capture_sync, cur_cfg[0], cur_cfg[1], cur_cfg[2], use_skip)

                if stream_state["disconnected"] or stream_state["paused"]:
                    continue
                if cur_cfg != (stream_state["mon"], stream_state["w"], stream_state["q"]):
                    continue
                if not frame:
                    await _wait_wake(0.2)
                    continue

                if frame.get("unchanged"):
                    cur_cursor = frame.get("cursor")
                    cur_monitor = frame.get("monitor")
                    if cur_cursor != last_cursor or cur_monitor != last_monitor:
                        last_cursor = cur_cursor
                        last_monitor = cur_monitor
                        await ws.send_json({
                            "type": "screen:meta",
                            "monitors": frame["monitors"],
                            "monitor": cur_monitor,
                            "cursor": cur_cursor,
                        })
                    await _wait_wake(max(0.015, 1.0 / float(stream_state["fps"])))
                    continue

                stream_state["next_ready"] = False
                stream_state["force_keyframe"] = False
                last_cursor = frame.get("cursor")
                last_monitor = frame.get("monitor")
                await ws.send_json({
                    "type": "screen:meta",
                    "monitors": frame["monitors"],
                    "monitor": last_monitor,
                    "cursor": last_cursor,
                })
                await ws.send_bytes(frame["jpeg"])

                if not stream_state["paused"] and not stream_state["disconnected"]:
                    next_cfg = (stream_state["mon"], stream_state["w"], stream_state["q"])
                    pending_cfg = next_cfg
                    pending_task = asyncio.create_task(
                        asyncio.to_thread(capture_sync, next_cfg[0], next_cfg[1], next_cfg[2], True)
                    )

                deadline = t_start + (1.0 / float(stream_state["fps"]))
                while (
                    not stream_state["disconnected"]
                    and not stream_state["paused"]
                    and not stream_state["force_keyframe"]
                ):
                    rem = deadline - time.perf_counter()
                    if rem <= 0.002:
                        break
                    await _wait_wake(rem)
        except WebSocketDisconnect:
            pass
        finally:
            hub.unregister_stream(resolved_id, ws)
            await _cancel_task(reader_task)
            await _cancel_task(pending_task)

    @app.websocket("/ws/audio")
    async def ws_audio(
        ws: WebSocket,
        token: str = Query(""),
        device_id: str = Query(""),
        device_secret: str = Query(""),
        codec: str = Query("s16le"),
    ):
        effective = token or ws.cookies.get(COOKIE_NAME, "")
        eff_dev = device_secret or ws.cookies.get(DEVICE_COOKIE_NAME, "")
        if not _is_authorized(effective, device_id, eff_dev):
            await ws.close(code=4403)
            return
        resolved_id = resolve_approved_device_id(cfg, device_id, eff_dev) or device_id
        if not get_device_permissions(cfg, resolved_id, eff_dev).get("audio", True):
            await ws.close(code=4403)
            return
        await ws.accept()
        if not audio_stream_factory:
            await ws.close(code=1011)
            return
        selected_codec = "ulaw" if str(codec).lower() == "ulaw" else "s16le"
        hub.register_stream(resolved_id, ws)
        await ws.send_json({
            "type": "audio:meta",
            "sampleRate": 48000,
            "channels": 2,
            "format": selected_codec,
            "chunkMs": 10,
            "micEnabled": cfg.mic_stream_enabled,
        })
        stream = audio_stream_factory()
        try:
            async for chunk in stream:
                if not get_device_permissions(cfg, resolved_id, eff_dev).get("audio", True):
                    await ws.close(code=4403)
                    break
                payload = encode_ulaw(chunk) if selected_codec == "ulaw" else chunk
                if payload:
                    await ws.send_bytes(payload)
        except WebSocketDisconnect:
            pass
        finally:
            hub.unregister_stream(resolved_id, ws)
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
