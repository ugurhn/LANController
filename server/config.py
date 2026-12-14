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
    cfg.approved_devices[clean_id] = {
        "name": (name or "Phone").strip()[:64],
        "via": (via or "LAN").strip()[:32],
        "ip": (ip or "").strip()[:64],
        "secret": secret,
        "approved_at": round(time.time(), 2),
    }
    _save_config(path or default_config_path(), cfg)
    return secret


def is_device_approved(cfg: ServerConfig, device_id: str, device_secret: str) -> bool:
    if not device_secret:
        return False
    if device_id and device_id in cfg.approved_devices:
        entry = cfg.approved_devices[device_id]
        stored = str(entry.get("secret", ""))
        return bool(stored) and secrets.compare_digest(stored, device_secret)
    for entry in cfg.approved_devices.values():
        stored = str(entry.get("secret", ""))
        if stored and secrets.compare_digest(stored, device_secret):
            return True
    return False


def revoke_device(cfg: ServerConfig, device_id: str, path: Path | None = None) -> bool:
    if device_id in cfg.approved_devices:
        del cfg.approved_devices[device_id]
        _save_config(path or default_config_path(), cfg)
        return True
    return False


def revoke_all_devices(cfg: ServerConfig, path: Path | None = None) -> None:
    cfg.approved_devices.clear()
    _save_config(path or default_config_path(), cfg)
