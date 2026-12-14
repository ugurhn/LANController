param([switch]$OpenQR)
$ErrorActionPreference = "Stop"
$py = if (Test-Path ".\.venv\Scripts\python.exe") { ".\.venv\Scripts\python.exe" } else { "python" }
if ($OpenQR) {
    & $py -m server.main --qr
} else {
    & $py -m server.main
}
