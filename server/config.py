from __future__ import annotations

import json
import os
import secrets
import time
from pathlib import Path
from typing import Any
from pydantic import BaseModel, Field


def generate_pin() -> str:
    return f"{secrets.randbelow(900000) + 100000}"


def is_valid_pin_format(value: str) -> bool:
    return len(value) == 6 and value.isdigit()


def default_config_path() -> Path:
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "LANController" / "config.json"
    return Path.cwd() / ".lancontroller.json"


class ServerConfig(BaseModel):
    host: str = "0.0.0.0"
    port: int = 8765
    device_token: str = Field(default_factory=generate_pin)
    extension_secret: str = Field(default_factory=lambda: secrets.token_urlsafe(24))
    auto_close_popups: bool = False
    trackpad_sensitivity: float = 1.35
    tunnel_enabled: bool = False
    mic_stream_enabled: bool = False
    require_device_approval: bool = False
    approved_devices: dict[str, dict[str, Any]] = Field(default_factory=dict)


def _save_config(target: Path, cfg: ServerConfig) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")


def load_or_create_config(path: Path | None = None) -> ServerConfig:
    target = path or default_config_path()
    if target.exists():
        raw = json.loads(target.read_text(encoding="utf-8"))
        changed = False
        if "require_device_approval" not in raw:
            raw["require_device_approval"] = True
            changed = True
        cfg = ServerConfig.model_validate(raw)
        if not is_valid_pin_format(cfg.device_token):
            cfg.device_token = generate_pin()
            changed = True
        if changed:
            _save_config(target, cfg)
        return cfg

    cfg = ServerConfig(require_device_approval=True)
    _save_config(target, cfg)
    return cfg


def rotate_device_token(path: Path | None = None) -> ServerConfig:
    target = path or default_config_path()
    cfg = load_or_create_config(target)
    cfg.device_token = generate_pin()
    _save_config(target, cfg)
    return cfg


def set_tunnel_enabled(cfg: ServerConfig, enabled: bool, path: Path | None = None) -> ServerConfig:
    cfg.tunnel_enabled = bool(enabled)
    _save_config(path or default_config_path(), cfg)
    return cfg


def set_mic_stream_enabled(cfg: ServerConfig, enabled: bool, path: Path | None = None) -> ServerConfig:
    cfg.mic_stream_enabled = bool(enabled)
    _save_config(path or default_config_path(), cfg)
    return cfg


def _find_device_entry(cfg: ServerConfig, device_id: str, device_secret: str) -> tuple[str, dict[str, Any]] | None:
    if not device_secret:
        return None
    if device_id and device_id in cfg.approved_devices:
        entry = cfg.approved_devices[device_id]
        stored = str(entry.get("secret", ""))
        if stored and secrets.compare_digest(stored, device_secret):
            return device_id, entry
        return None
    for did, entry in cfg.approved_devices.items():
        stored = str(entry.get("secret", ""))
        if stored and secrets.compare_digest(stored, device_secret):
            return did, entry
    return None


def resolve_approved_device_id(cfg: ServerConfig, device_id: str, device_secret: str) -> str | None:
    found = _find_device_entry(cfg, device_id, device_secret)
    if not found:
        return None
    did, entry = found
    if entry.get("blocked", False):
        return None
    return did


def approve_device(
    cfg: ServerConfig,
    device_id: str,
    name: str,
    via: str,
    ip: str,
    path: Path | None = None,
) -> str:
    clean_id = (device_id or "").strip() or f"dev-{secrets.token_hex(6)}"
    existing = cfg.approved_devices.get(clean_id)
    secret = (
        str(existing["secret"])
        if isinstance(existing, dict) and existing.get("secret")
        else secrets.token_urlsafe(24)
    )
    perms = (
        dict(existing.get("permissions", {}))
        if isinstance(existing, dict) and isinstance(existing.get("permissions"), dict)
        else {}
    )
    merged_perms = {
        "input": bool(perms.get("input", True)),
        "screen": bool(perms.get("screen", True)),
        "audio": bool(perms.get("audio", True)),
    }
    now = round(time.time(), 2)
    cfg.approved_devices[clean_id] = {
        "name": (name or "Phone").strip()[:64],
        "via": (via or "LAN").strip()[:32],
        "ip": (ip or "").strip()[:64],
        "secret": secret,
        "approved_at": existing.get("approved_at", now) if isinstance(existing, dict) else now,
        "last_seen": now,
        "blocked": False,
        "permissions": merged_perms,
    }
    _save_config(path or default_config_path(), cfg)
    return secret


def is_device_approved(cfg: ServerConfig, device_id: str, device_secret: str) -> bool:
    return resolve_approved_device_id(cfg, device_id, device_secret) is not None


def get_device_permissions(cfg: ServerConfig, device_id: str, device_secret: str) -> dict[str, bool]:
    default_perms = {"input": True, "screen": True, "audio": True}
    if not cfg.require_device_approval:
        return default_perms
    found = _find_device_entry(cfg, device_id, device_secret)
    if not found:
        return {"input": False, "screen": False, "audio": False}
    _, entry = found
    if entry.get("blocked", False):
        return {"input": False, "screen": False, "audio": False}
    raw = entry.get("permissions") or {}
    return {
        "input": bool(raw.get("input", True)),
        "screen": bool(raw.get("screen", True)),
        "audio": bool(raw.get("audio", True)),
    }


def touch_device_seen(cfg: ServerConfig, device_id: str) -> None:
    if device_id and device_id in cfg.approved_devices:
        cfg.approved_devices[device_id]["last_seen"] = round(time.time(), 2)


def update_device_settings(
    cfg: ServerConfig,
    device_id: str,
    name: str | None = None,
    blocked: bool | None = None,
    permissions: dict[str, bool] | None = None,
    path: Path | None = None,
) -> dict[str, Any] | None:
    entry = cfg.approved_devices.get(device_id)
    if not isinstance(entry, dict):
        return None
    if name is not None and name.strip():
        entry["name"] = name.strip()[:64]
    if blocked is not None:
        entry["blocked"] = bool(blocked)
    if permissions is not None:
        cur = dict(entry.get("permissions") or {"input": True, "screen": True, "audio": True})
        for key in ("input", "screen", "audio"):
            if key in permissions:
                cur[key] = bool(permissions[key])
        entry["permissions"] = cur
    _save_config(path or default_config_path(), cfg)
    return entry


def revoke_device(cfg: ServerConfig, device_id: str, path: Path | None = None) -> bool:
    if device_id in cfg.approved_devices:
        del cfg.approved_devices[device_id]
        _save_config(path or default_config_path(), cfg)
        return True
    return False


def revoke_all_devices(cfg: ServerConfig, path: Path | None = None) -> None:
    cfg.approved_devices.clear()
    _save_config(path or default_config_path(), cfg)
