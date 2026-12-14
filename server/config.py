from __future__ import annotations

import json
import os
import secrets
from pathlib import Path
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


def _save_config(target: Path, cfg: ServerConfig) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")


def load_or_create_config(path: Path | None = None) -> ServerConfig:
    target = path or default_config_path()
    if target.exists():
        raw = json.loads(target.read_text(encoding="utf-8"))
        cfg = ServerConfig.model_validate(raw)
        if not is_valid_pin_format(cfg.device_token):
            cfg.device_token = generate_pin()
            _save_config(target, cfg)
        return cfg

    cfg = ServerConfig()
    _save_config(target, cfg)
    return cfg


def rotate_device_token(path: Path | None = None) -> ServerConfig:
    target = path or default_config_path()
    cfg = load_or_create_config(target)
    cfg.device_token = generate_pin()
    _save_config(target, cfg)
    return cfg
