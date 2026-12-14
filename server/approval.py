from __future__ import annotations

import ctypes
from dataclasses import dataclass
import hashlib
from pathlib import Path
import queue
import secrets
import threading
import time
from typing import Callable
from server.config import ServerConfig, approve_device
from server.i18n import detect_lang


def derive_fallback_device_id(ip: str, user_agent: str) -> str:
    digest = hashlib.sha256(f"{ip}|{user_agent}".encode("utf-8", errors="ignore")).hexdigest()[:12]
    return f"ua-{digest}"


class PinRateLimiter:
    def __init__(self, max_attempts: int = 5, window_sec: float = 60.0, lockout_sec: float = 300.0) -> None:
        self.max_attempts = max_attempts
        self.window_sec = window_sec
        self.lockout_sec = lockout_sec
        self._failures: dict[str, list[float]] = {}
        self._locked_until: dict[str, float] = {}
        self._lock = threading.Lock()

    def is_limited(self, key: str) -> int:
        now = time.monotonic()
        with self._lock:
            until = self._locked_until.get(key, 0.0)
            if until > now:
                return max(1, int(until - now))
            if until:
                del self._locked_until[key]
            return 0

    def record_failure(self, key: str) -> int:
        now = time.monotonic()
        with self._lock:
            until = self._locked_until.get(key, 0.0)
            if until > now:
                return max(1, int(until - now))
            recent = [ts for ts in self._failures.get(key, []) if now - ts <= self.window_sec]
            recent.append(now)
            self._failures[key] = recent
            if len(recent) >= self.max_attempts:
                self._locked_until[key] = now + self.lockout_sec
                self._failures.pop(key, None)
                return int(self.lockout_sec)
            return 0

    def reset(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)
            self._locked_until.pop(key, None)


@dataclass
class PendingApproval:
    request_id: str
    device_id: str
    device_name: str
    via: str
    ip: str
    created_at: float
    status: str = "pending"
    device_secret: str = ""


def _show_win32_dialog(req: PendingApproval) -> bool:
    lang = detect_lang()
    if lang == "tr":
        title = "LANController — Yeni Cihaz İzni"
        body = (
            f"Yeni bir cihaz bilgisayarınızı kontrol etmek istiyor:\n\n"
            f"Cihaz: {req.device_name}\n"
            f"Bağlantı: {req.via} ({req.ip})\n\n"
            f"İzin verilsin mi?"
        )
    else:
        title = "LANController — Device Approval"
        body = (
            f"A new device wants to control this PC:\n\n"
            f"Device: {req.device_name}\n"
            f"Source: {req.via} ({req.ip})\n\n"
            f"Allow this device?"
        )
    flags = 0x4 | 0x20 | 0x1000 | 0x10000 | 0x40000
    try:
        res = ctypes.windll.user32.MessageBoxW(0, body, title, flags)
        return res == 6  # IDYES == 6
    except Exception:
        return False


class DeviceApprovalManager:
    def __init__(
        self,
        cfg: ServerConfig,
        config_path: Path | None = None,
        prompt_callback: Callable[[PendingApproval], None] | None = None,
        ttl_sec: float = 90.0,
        deny_cooldown_sec: float = 20.0,
    ) -> None:
        self.cfg = cfg
        self.config_path = config_path
        self.ttl_sec = ttl_sec
        self.deny_cooldown_sec = deny_cooldown_sec
        self._requests: dict[str, PendingApproval] = {}
        self._denied_until: dict[str, float] = {}
        self._lock = threading.Lock()
        self._prompt_callback = prompt_callback
        self._dialog_queue: queue.Queue[PendingApproval] = queue.Queue()
        self._dialog_worker_started = False

    def _ensure_dialog_worker(self) -> None:
        if self._dialog_worker_started:
            return
        self._dialog_worker_started = True

        def _worker() -> None:
            while True:
                req = self._dialog_queue.get()
                try:
                    # Skip if already decided via /pair or expired while queued
                    cur = self.get_request(req.request_id)
                    if not cur or cur.status != "pending" or cur.device_id in self.cfg.approved_devices:
                        continue
                    allowed = _show_win32_dialog(cur)
                    self._decide_from_prompt(cur.request_id, allowed)
                finally:
                    self._dialog_queue.task_done()

        threading.Thread(target=_worker, daemon=True).start()

    def _prune_locked(self, now: float) -> None:
        expired = [
            rid
            for rid, req in self._requests.items()
            if req.status == "pending" and (now - req.created_at) > self.ttl_sec
        ]
        for rid in expired:
            self._requests[rid].status = "denied"

    def create_or_get_request(self, device_id: str, device_name: str, via: str, ip: str) -> PendingApproval:
        now = time.time()
        clean_id = (device_id or "").strip() or f"dev-{secrets.token_hex(6)}"
        new_req: PendingApproval | None = None
        with self._lock:
            self._prune_locked(now)
            # Reuse existing pending request for this device_id or if within cooldown after denial
            for req in self._requests.values():
                if req.device_id == clean_id and req.status == "pending":
                    return req
            cooldown = self._denied_until.get(clean_id, 0.0)
            if cooldown > now:
                for req in reversed(list(self._requests.values())):
                    if req.device_id == clean_id and req.status == "denied":
                        return req

            rid = secrets.token_urlsafe(12)
            req = PendingApproval(
                request_id=rid,
                device_id=clean_id,
                device_name=(device_name or "Phone").strip()[:64],
                via=(via or "LAN").strip()[:32],
                ip=(ip or "").strip()[:64],
                created_at=now,
            )
            self._requests[rid] = req
            new_req = req

        if self._prompt_callback is not None:
            self._prompt_callback(new_req)
        else:
            with self._lock:
                self._ensure_dialog_worker()
            self._dialog_queue.put(new_req)
        return new_req

    def _decide_from_prompt(self, request_id: str, allowed: bool) -> None:
        if allowed:
            self.approve(request_id)
        else:
            self.deny(request_id)

    def get_request(self, request_id: str) -> PendingApproval | None:
        with self._lock:
            self._prune_locked(time.time())
            return self._requests.get(request_id)

    def list_pending(self) -> list[dict]:
        with self._lock:
            self._prune_locked(time.time())
            return [
                {
                    "requestId": r.request_id,
                    "deviceId": r.device_id,
                    "deviceName": r.device_name,
                    "via": r.via,
                    "ip": r.ip,
                    "createdAt": r.created_at,
                }
                for r in self._requests.values()
                if r.status == "pending"
            ]

    def approve(self, request_id: str) -> PendingApproval | None:
        with self._lock:
            req = self._requests.get(request_id)
            if not req:
                return None
            if req.status != "approved":
                secret = approve_device(
                    self.cfg,
                    device_id=req.device_id,
                    name=req.device_name,
                    via=req.via,
                    ip=req.ip,
                    path=self.config_path,
                )
                req.device_secret = secret
                req.status = "approved"
                self._denied_until.pop(req.device_id, None)
            return req

    def deny(self, request_id: str) -> PendingApproval | None:
        with self._lock:
            req = self._requests.get(request_id)
            if not req:
                return None
            req.status = "denied"
            self._denied_until[req.device_id] = time.time() + self.deny_cooldown_sec
            return req
