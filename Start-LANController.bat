@echo off
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -m server.main --qr
) else (
    python -m server.main --qr
)
pause
