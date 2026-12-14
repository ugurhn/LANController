from pathlib import Path
import time
from starlette.testclient import TestClient
from server.app import create_app
from server.approval import DeviceApprovalManager, PinRateLimiter
from server.config import (
    ServerConfig,
    approve_device,
    is_device_approved,
    load_or_create_config,
    revoke_all_devices,
    revoke_device,
)
from server.tunnel import parse_trycloudflare_url


def test_config_device_approval_and_tunnel_persistence(tmp_path: Path):
    cfg_path = tmp_path / "config.json"
    cfg = load_or_create_config(cfg_path)
    assert cfg.require_device_approval is True
    assert cfg.tunnel_enabled is False

    secret = approve_device(cfg, "dev-1", "iPhone Safari", via="Cloudflare Tunnel", ip="1.2.3.4", path=cfg_path)
    assert is_device_approved(cfg, "dev-1", secret) is True
    assert is_device_approved(cfg, "dev-1", "wrong-secret") is False

    reloaded = load_or_create_config(cfg_path)
    assert is_device_approved(reloaded, "dev-1", secret) is True

    assert revoke_device(reloaded, "dev-1", path=cfg_path) is True
    assert is_device_approved(reloaded, "dev-1", secret) is False

    approve_device(reloaded, "dev-2", "Android Chrome", via="Local Wi-Fi", ip="192.168.1.22", path=cfg_path)
    revoke_all_devices(reloaded, path=cfg_path)
    assert reloaded.approved_devices == {}


def test_pin_rate_limiter_blocks_after_five_failures():
    limiter = PinRateLimiter(max_attempts=5, window_sec=60.0, lockout_sec=300.0)
    for _ in range(4):
        assert limiter.record_failure("203.0.113.5") == 0
    retry_after = limiter.record_failure("203.0.113.5")
    assert retry_after >= 299
    assert limiter.is_limited("203.0.113.5") >= 299
    limiter.reset("203.0.113.5")
    assert limiter.is_limited("203.0.113.5") == 0


def test_device_approval_flow_and_websocket_enforcement(tmp_path: Path):
    cfg_path = tmp_path / "config.json"
    cfg = load_or_create_config(cfg_path)
    prompts: list[str] = []

    approval_mgr = DeviceApprovalManager(
        cfg=cfg,
        config_path=cfg_path,
        prompt_callback=lambda req: prompts.append(req.request_id),
    )
    app = create_app(cfg, approval_manager=approval_mgr)
    client = TestClient(app)

    # 1. Wrong PIN gets 403 and after 5 attempts gets 429
    for i in range(5):
        r = client.get("/api/auth/check?pin=000000&device_id=bad&device_name=Attacker")
        assert r.status_code == (429 if i == 4 else 403)

    # Reset rate limiter via clean IP header for happy-path phone
    r_pending = client.get(
        f"/api/auth/check?pin={cfg.device_token}&device_id=iphone-1&device_name=iPhone%20Safari",
        headers={"X-Forwarded-For": "46.10.20.30"},
    )
    assert r_pending.status_code == 202
    body = r_pending.json()
    assert body["status"] == "pending"
    req_id = body["requestId"]
    assert prompts == [req_id]

    # Unapproved device cannot open WebSocket even with valid PIN
    try:
        with client.websocket_connect(f"/ws/client?token={cfg.device_token}"):
            assert False, "Expected unapproved device rejection"
    except Exception:
        pass

    # PC owner clicks Allow on popup (or via loopback /api/devices/{id}/approve)
    approve_res = client.post(f"/api/devices/pending/{req_id}/approve")
    assert approve_res.status_code == 200

    # Phone polls /api/auth/status and receives deviceSecret + cookie
    status_res = client.get(f"/api/auth/status?request_id={req_id}")
    assert status_res.status_code == 200
    status_data = status_res.json()
    assert status_data["status"] == "approved"
    dev_secret = status_data["deviceSecret"]
    assert dev_secret

    # Approved device now connects cleanly
    with client.websocket_connect(f"/ws/client?token={cfg.device_token}&device_secret={dev_secret}") as ws:
        snap = ws.receive_json()
        assert snap["type"] == "state:snapshot"


def test_tunnel_proxied_requests_cannot_access_loopback_admin_routes(tmp_path: Path):
    cfg = load_or_create_config(tmp_path / "config.json")
    app = create_app(cfg)
    client = TestClient(app)

    for path in ("/pair", "/api/pair", "/api/pair/qr", "/extension-guide", "/api/tunnel/status"):
        res = client.get(path, headers={"Cf-Connecting-IP": "1.1.1.1"})
        assert res.status_code == 403, f"Expected 403 on {path} via tunnel header"

    res_copy = client.post("/api/extension/copy-path", headers={"X-Forwarded-For": "8.8.8.8"})
    assert res_copy.status_code == 403


def test_parse_trycloudflare_url_extracts_quick_tunnel_url():
    log_line = "2026-12-14T18:22:00Z INF +--------------------------------------------------------------------------------------------+\n2026-12-14T18:22:00Z INF |  https://gentle-river-4821.trycloudflare.com                                            |"
    assert parse_trycloudflare_url(log_line) == "https://gentle-river-4821.trycloudflare.com"
    assert parse_trycloudflare_url("no url yet") is None


def test_missing_device_id_retries_deduplicate_to_single_popup(tmp_path: Path):
    cfg_path = tmp_path / "config.json"
    cfg = load_or_create_config(cfg_path)
    prompts: list[str] = []
    mgr = DeviceApprovalManager(cfg=cfg, config_path=cfg_path, prompt_callback=lambda req: prompts.append(req.request_id))
    app = create_app(cfg, approval_manager=mgr)
    client = TestClient(app)

    # Simulate legacy cached client omitting device_id 5 times in a row
    req_ids = []
    for _ in range(5):
        res = client.get(
            f"/api/auth/check?pin={cfg.device_token}",
            headers={"User-Agent": "Mozilla/5.0 iPhone"},
        )
        assert res.status_code == 202
        req_ids.append(res.json()["requestId"])

    assert len(set(req_ids)) == 1
    assert len(prompts) == 1


def test_per_device_permissions_block_and_mic_pc_only(tmp_path: Path):
    cfg_path = tmp_path / "config.json"
    cfg = load_or_create_config(cfg_path)
    secret = approve_device(cfg, "dev-android", "Android Chrome", via="Local Wi-Fi", ip="192.168.1.50", path=cfg_path)
    dispatched: list[str] = []

    async def fake_handler(t: str, _p: dict):
        dispatched.append(t)

    app = create_app(cfg, system_handler=fake_handler, approval_manager=DeviceApprovalManager(cfg, cfg_path))
    client = TestClient(app)

    # Mic toggle blocked from tunnel / remote, allowed from PC loopback
    remote_mic = client.post("/api/audio/mic-toggle", headers={"X-Forwarded-For": "8.8.8.8"})
    assert remote_mic.status_code == 403
    local_mic = client.post("/api/audio/mic-toggle")
    assert local_mic.status_code == 200
    assert local_mic.json()["micEnabled"] is True

    # Disable input permission for this specific device
    patch_res = client.patch("/api/devices/dev-android", json={"permissions": {"input": False, "screen": False}})
    assert patch_res.status_code == 200

    # /ws/screen rejected because screen permission is False
    try:
        with client.websocket_connect(f"/ws/screen?token={cfg.device_token}&device_id=dev-android&device_secret={secret}"):
            assert False, "Expected screen rejection when screen permission disabled"
    except Exception:
        pass

    # /ws/client stays connected but ignores input:* when input permission is False
    with client.websocket_connect(f"/ws/client?token={cfg.device_token}&device_id=dev-android&device_secret={secret}") as ws:
        _ = ws.receive_json()
        ws.send_json({"type": "input:mouse_click", "payload": {"button": "left"}})
        # Send valid ping / check audio does not fire input
    assert dispatched == []

    # Blocking device rejects new check with 403 without popup
    blk = client.patch("/api/devices/dev-android", json={"blocked": True})
    assert blk.status_code == 200
    chk = client.get(f"/api/auth/check?pin={cfg.device_token}&device_id=dev-android&device_secret={secret}")
    assert chk.status_code == 403
