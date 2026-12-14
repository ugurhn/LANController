from __future__ import annotations

import argparse
import asyncio
import ctypes
import os
from pathlib import Path
import subprocess
import sys
import threading
import traceback
import urllib.request
import webbrowser


def _ensure_headless_streams() -> Path:
    appdata = os.environ.get("APPDATA")
    log_dir = Path(appdata) / "LANController" if appdata else Path.cwd()
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / "server.log"
    if sys.stdout is None or sys.stderr is None:
        log_file = open(log_path, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_file
        if sys.stderr is None:
            sys.stderr = log_file
    return log_path


def is_server_running(port: int, timeout: float = 0.6) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _show_error_popup(message: str) -> None:
    try:
        ctypes.windll.user32.MessageBoxW(0, message, "LANController Error", 0x10)
    except Exception:
        pass


def _find_opera_exe() -> str | None:
    local = os.environ.get("LOCALAPPDATA", "")
    for rel in (r"Programs\Opera GX\opera.exe", r"Programs\Opera\opera.exe"):
        cand = os.path.join(local, rel)
        if cand and os.path.isfile(cand):
            return cand
    return None


def _open_url_de_elevated(url: str, win32=None) -> None:
    opera_exe = _find_opera_exe()
    opera_running = False
    if win32 is not None:
        try:
            opera_running = any("opera" in w["process"].lower() for w in win32.list_windows())
        except Exception:
            opera_running = False
    if opera_exe and opera_running:
        subprocess.Popen([opera_exe, url])
    else:
        subprocess.Popen(["explorer.exe", url])


async def _run_browser_setup(port: int, win32) -> None:
    await asyncio.sleep(0.35)
    _open_url_de_elevated(f"http://127.0.0.1:{port}/pair", win32=win32)
    opera_exe = _find_opera_exe()
    if opera_exe:
        for _ in range(24):
            has_win = await asyncio.to_thread(
                lambda: any("opera" in w["process"].lower() for w in win32.list_windows())
            )
            if has_win:
                break
            await asyncio.sleep(0.25)
        await asyncio.sleep(0.45)
    else:
        await asyncio.sleep(0.45)
    _open_url_de_elevated(f"http://127.0.0.1:{port}/extension-guide", win32=win32)
    if opera_exe:
        await asyncio.sleep(0.65)
        await asyncio.to_thread(win32.open_opera_extensions)


def run_server(open_qr: bool = False, open_setup: bool = False) -> None:
    log_path = _ensure_headless_streams()
    try:
        import uvicorn
        from fastapi import FastAPI
        from server.app import create_app
        from server.approval import DeviceApprovalManager
        from server.audio import WindowsAudioEngine
        from server.audio_stream import stream_wasapi_loopback_pcm
        from server.config import load_or_create_config
        from server.loupe import capture_cursor_loupe
        from server.pairing import build_pairing_url, get_lan_ip
        from server.scheduler import SleepTimerScheduler
        from server.screen_stream import capture_monitor_frame
        from server.smtc import read_smtc_state
        from server.tray import start_tray
        from server.tunnel import CloudflareTunnelManager
        from server.win32_input import Win32Controller, get_clipboard_text, set_clipboard_text

        cfg = load_or_create_config()
        win32 = Win32Controller()
        if is_server_running(cfg.port):
            _open_url_de_elevated(f"http://127.0.0.1:{cfg.port}/pair", win32=win32)
            if open_setup:
                _open_url_de_elevated(f"http://127.0.0.1:{cfg.port}/extension-guide", win32=win32)
            return

        audio = WindowsAudioEngine()
        approval_mgr = DeviceApprovalManager(cfg)
        tunnel_mgr = CloudflareTunnelManager(base_dir=Path(__file__).resolve().parents[1], local_port=cfg.port)
        app_ref: dict[str, FastAPI] = {}

        async def broadcast_audio() -> None:
            hub = app_ref["app"].state.hub
            hub.state.audio = await asyncio.to_thread(audio.get_state)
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
            elif msg_type == "input:mouse_abs_move":
                win32.move_abs(int(payload.get("x", 0)), int(payload.get("y", 0)))
            elif msg_type == "input:mouse_click_at":
                win32.click_at(
                    int(payload.get("x", 0)),
                    int(payload.get("y", 0)),
                    str(payload.get("button", "left")),
                    bool(payload.get("double", False)),
                )
            elif msg_type == "input:mouse_down":
                win32.mouse_down(str(payload.get("button", "left")))
            elif msg_type == "input:mouse_up":
                win32.mouse_up(str(payload.get("button", "left")))
            elif msg_type == "input:scroll":
                win32.scroll(int(payload.get("dx", 0)), int(payload.get("dy", 0)))
            elif msg_type == "input:text":
                win32.type_text(str(payload.get("text", "")))
            elif msg_type == "input:paste_prompt":
                raw_hwnd = payload.get("hwnd")
                hwnd_val = int(raw_hwnd) if raw_hwnd is not None else None
                await asyncio.to_thread(
                    win32.paste_prompt,
                    str(payload.get("text", "")),
                    hwnd_val,
                    bool(payload.get("submit", False)),
                )
            elif msg_type == "clipboard:pull":
                clip = await asyncio.to_thread(get_clipboard_text)
                await hub.broadcast_clients({"type": "state:clipboard", "payload": {"text": clip}})
            elif msg_type == "clipboard:push":
                await asyncio.to_thread(set_clipboard_text, str(payload.get("text", "")))
            elif msg_type == "input:hotkey":
                win32.press_hotkey(list(payload.get("keys", [])))
            elif msg_type == "audio:refresh":
                await broadcast_audio()
            elif msg_type == "audio:master_volume":
                await asyncio.to_thread(audio.set_master_volume, float(payload.get("value", 1.0)))
                await broadcast_audio()
            elif msg_type == "audio:master_mute":
                await asyncio.to_thread(audio.set_master_mute, bool(payload.get("muted", False)))
                await broadcast_audio()
            elif msg_type == "audio:session_volume":
                await asyncio.to_thread(audio.set_session_volume, int(payload["pid"]), float(payload.get("value", 1.0)))
                await broadcast_audio()
            elif msg_type == "audio:session_mute":
                await asyncio.to_thread(audio.set_session_mute, int(payload["pid"]), bool(payload.get("muted", False)))
                await broadcast_audio()
            elif msg_type == "audio:output_switch":
                await asyncio.to_thread(audio.switch_output_device, str(payload["id"]))
                await broadcast_audio()
            elif msg_type == "system:windows_list":
                await hub.broadcast_clients({"type": "state:windows", "payload": {"windows": win32.list_windows()}})
            elif msg_type == "system:window_focus":
                win32.focus_window(int(payload["hwnd"]))
                await hub.broadcast_clients({"type": "state:windows", "payload": {"windows": win32.list_windows()}})
            elif msg_type == "system:focus_opera":
                win32.focus_opera()
                await hub.broadcast_clients({"type": "state:windows", "payload": {"windows": win32.list_windows()}})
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

        def screen_provider(monitor_idx: int, max_width: int, quality: int):
            return capture_monitor_frame(monitor_idx=monitor_idx, max_width=max_width, quality=quality)

        async def on_startup(target_app: FastAPI) -> None:
            hub = target_app.state.hub

            async def init_audio():
                try:
                    hub.state.audio = await asyncio.to_thread(audio.get_state)
                except Exception:
                    pass

            asyncio.create_task(init_audio())
            if cfg.tunnel_enabled:
                tunnel_mgr.start(local_port=cfg.port, auto_download=True)
            if open_setup:
                asyncio.create_task(_run_browser_setup(cfg.port, win32))
            elif open_qr:
                threading.Timer(0.25, lambda: _open_url_de_elevated(f"http://127.0.0.1:{cfg.port}/pair", win32=win32)).start()

            async def smtc_poller():
                last_dump: dict | None = None
                while True:
                    if not hub.state.extension_connected and hub.clients:
                        smtc = await read_smtc_state()
                        dump = smtc.model_dump()
                        if dump != last_dump:
                            last_dump = dump
                            hub.state.media = smtc
                            await hub.broadcast_clients({"type": "state:media", "payload": dump})
                    else:
                        last_dump = None
                    await asyncio.sleep(2.0)

            asyncio.create_task(smtc_poller())

        app = create_app(
            cfg,
            system_handler=handle_system_action,
            loupe_provider=loupe_provider,
            screen_provider=screen_provider,
            audio_stream_factory=lambda: stream_wasapi_loopback_pcm(mic_enabled_fn=lambda: cfg.mic_stream_enabled),
            startup_hook=on_startup,
            open_extensions_handler=win32.open_opera_extensions,
            approval_manager=approval_mgr,
            tunnel_manager=tunnel_mgr,
        )
        app_ref["app"] = app

        ip = get_lan_ip()
        pair_url = build_pairing_url(ip, cfg.port, cfg.device_token)
        print(f"LANController running -> http://{ip}:{cfg.port}")
        print(f"6-Digit PIN -> {cfg.device_token}")
        print(f"Quick QR URL -> {pair_url}")

        uv_config = uvicorn.Config(app, host=cfg.host, port=cfg.port, log_level="warning")
        server = uvicorn.Server(uv_config)

        tray_icon = start_tray(
            cfg,
            on_quit=lambda: setattr(server, "should_exit", True),
            tunnel_manager=tunnel_mgr,
        )
        threading.Thread(target=tray_icon.run, daemon=True).start()
        try:
            server.run()
        finally:
            tunnel_mgr.stop()
    except Exception as exc:
        err_text = traceback.format_exc()
        with open(log_path, "a", encoding="utf-8") as f:
            f.write(err_text + "\n")
        _show_error_popup(f"LANController failed to start:\n{exc}\n\nLog: {log_path}")
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="LANController PC Engine")
    parser.add_argument("--qr", action="store_true", help="Open QR pairing page in browser on startup")
    parser.add_argument("--setup", action="store_true", help="Open QR, extension guide, and extensions tab on startup")
    args = parser.parse_args()
    run_server(open_qr=args.qr, open_setup=args.setup)
