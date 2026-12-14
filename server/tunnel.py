from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
from typing import Any
import urllib.request


_TRYCLOUDFLARE_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")
CLOUDFLARED_WIN_URL = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"


def parse_trycloudflare_url(text: str) -> str | None:
    if not text:
        return None
    m = _TRYCLOUDFLARE_RE.search(text)
    return m.group(0) if m else None


def find_cloudflared_binary(base_dir: Path | None = None) -> Path | None:
    root = base_dir or Path(__file__).resolve().parents[1]
    local_bin = root / "bin" / "cloudflared.exe"
    if local_bin.is_file():
        return local_bin
    from_path = shutil.which("cloudflared")
    if from_path:
        return Path(from_path)
    return None


def download_cloudflared_binary(target_path: Path) -> Path:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_path.with_suffix(".tmp")
    urllib.request.urlretrieve(CLOUDFLARED_WIN_URL, tmp_path)
    os.replace(tmp_path, target_path)
    return target_path


class CloudflareTunnelManager:
    def __init__(self, base_dir: Path | None = None, local_port: int = 8765) -> None:
        self.base_dir = base_dir or Path(__file__).resolve().parents[1]
        self.local_port = local_port
        self.status: str = "stopped"
        self.public_url: str | None = None
        self.error: str | None = None
        self._proc: subprocess.Popen[str] | None = None
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._worker: threading.Thread | None = None

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "status": self.status,
                "publicUrl": self.public_url,
                "error": self.error,
            }

    def start(self, local_port: int | None = None, auto_download: bool = True, on_ready=None) -> None:
        with self._lock:
            if self.status in ("downloading", "starting", "running"):
                return
            if local_port is not None:
                self.local_port = local_port
            self._stop_event.clear()
            self.public_url = None
            self.error = None
            self.status = "starting"
            self._worker = threading.Thread(
                target=self._run_loop,
                args=(auto_download, on_ready),
                daemon=True,
            )
            self._worker.start()

    def _run_loop(self, auto_download: bool, on_ready=None) -> None:
        try:
            exe = find_cloudflared_binary(self.base_dir)
            if exe is None:
                if not auto_download:
                    with self._lock:
                        self.status = "error"
                        self.error = "cloudflared.exe not found"
                    return
                with self._lock:
                    self.status = "downloading"
                exe = download_cloudflared_binary(self.base_dir / "bin" / "cloudflared.exe")

            if self._stop_event.is_set():
                with self._lock:
                    self.status = "stopped"
                return

            with self._lock:
                self.status = "starting"

            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            proc = subprocess.Popen(
                [str(exe), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{self.local_port}"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=creation_flags,
            )
            with self._lock:
                self._proc = proc

            notified = False
            if proc.stdout is not None:
                for line in proc.stdout:
                    if self._stop_event.is_set():
                        break
                    found = parse_trycloudflare_url(line)
                    if found:
                        with self._lock:
                            self.public_url = found
                            self.status = "running"
                            self.error = None
                        if on_ready and not notified:
                            notified = True
                            try:
                                on_ready(found)
                            except Exception:
                                pass

            rc = proc.wait()
            with self._lock:
                self._proc = None
                if self._stop_event.is_set():
                    self.status = "stopped"
                elif self.status != "error":
                    self.status = "error" if rc else "stopped"
                    if rc and not self.error:
                        self.error = f"cloudflared exited with code {rc}"
        except Exception as exc:
            with self._lock:
                self._proc = None
                if not self._stop_event.is_set():
                    self.status = "error"
                    self.error = str(exc)

    def stop(self) -> None:
        self._stop_event.set()
        with self._lock:
            proc = self._proc
            self._proc = None
            self.public_url = None
            self.status = "stopped"
            self.error = None
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
