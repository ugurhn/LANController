param(
    [switch]$AutoStart,
    [switch]$NoPrompt
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

# Self-elevate as Administrator if not already running elevated
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "Yonetici izni isteniyor..." -ForegroundColor Cyan
    $argList = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if ($AutoStart) { $argList += " -AutoStart" }
    if ($NoPrompt) { $argList += " -NoPrompt" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
    exit 0
}

Set-Location $RepoRoot
Write-Host "=== LANController Otomatik Kurulum ===" -ForegroundColor Magenta

# 1. Python .venv & dependencies
$VenvPy = Join-Path $RepoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    Write-Host "[1/5] Python sanal ortami (.venv) olusturuluyor..."
    python -m venv (Join-Path $RepoRoot ".venv")
}
Write-Host "[1/5] Python bagimliliklari kontrol ediliyor..."
& $VenvPy -m pip install -q -r (Join-Path $RepoRoot "server\requirements.txt")

# 2. Extension & PWA builds if missing and npm exists
if (Get-Command npm -ErrorAction SilentlyContinue) {
    if (-not (Test-Path (Join-Path $RepoRoot "extension\dist\manifest.json"))) {
        Write-Host "[2/5] Opera GX eklentisi derleniyor..."
        Push-Location (Join-Path $RepoRoot "extension")
        npm install --silent
        npm run build
        Pop-Location
    }
    if (-not (Test-Path (Join-Path $RepoRoot "server\static\index.html"))) {
        Write-Host "[2/5] iPhone PWA arayuzu derleniyor..."
        Push-Location (Join-Path $RepoRoot "web")
        npm install --silent
        npm run build
        Pop-Location
    }
}

# 3. Firewall Rule (clean any legacy partial rule)
Write-Host "[3/5] Windows Guvenlik Duvari (Port 8765) ayarlaniyor..."
Remove-NetFirewallRule -DisplayName "LANController Port" -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "LANController Port 8765" -Direction Inbound -Protocol TCP -LocalPort 8765 -Action Allow -Profile Private | Out-Null

# 4. Desktop & Folder Shortcuts with Icon
Write-Host "[4/5] Masaustu ve klasor kisayollari olusturuluyor..."
& (Join-Path $RepoRoot "scripts\create-shortcut.ps1")

# 5. Windows Startup Auto-Start Question
$StartupDir = [Environment]::GetFolderPath("Startup")
$StartupLink = Join-Path $StartupDir "LANController.lnk"
$ShouldAutoStart = $AutoStart.IsPresent

if (-not $NoPrompt -and -not $AutoStart) {
    $ans = Read-Host "[5/5] Bilgisayar acildiginda LANController otomatik baslatilsin mi? (E/H)"
    $ShouldAutoStart = ($ans -match "^[eEyY]")
}

if ($ShouldAutoStart) {
    $Pyw = Join-Path $RepoRoot ".venv\Scripts\pythonw.exe"
    $Icon = Join-Path $RepoRoot "assets\lancontroller.ico"
    $Shell = New-Object -ComObject WScript.Shell
    $Sc = $Shell.CreateShortcut($StartupLink)
    $Sc.TargetPath = $Pyw
    $Sc.Arguments = "-m server.main"
    $Sc.WorkingDirectory = $RepoRoot
    if (Test-Path $Icon) { $Sc.IconLocation = $Icon }
    $Sc.Description = "LANController Auto-Start"
    $Sc.Save()
    Write-Host "Otomatik baslatma eklendi: $StartupLink" -ForegroundColor Green
} else {
    Remove-Item $StartupLink -Force -ErrorAction SilentlyContinue
    Write-Host "Otomatik baslatma kapali birakildi." -ForegroundColor Yellow
}

$ExtDist = Join-Path $RepoRoot "extension\dist"
Set-Clipboard -Value $ExtDist
Write-Host ""
Write-Host "Kurulum tamamlandi!" -ForegroundColor Green
Write-Host "Opera GX eklenti klasoru panoya kopyalandi:" -ForegroundColor Cyan
Write-Host "  $ExtDist"
Write-Host "Opera GX'te opera://extensions acip 'Paketlenmemis oge yukle' ile yapistirabilirsiniz."

if (-not $NoPrompt) {
    $startNow = Read-Host "Simdi LANController'i baslatip iPhone QR kodunu acalim mi? (E/H)"
    if ($startNow -match "^[eEyY]") {
        Start-Process -FilePath (Join-Path $RepoRoot ".venv\Scripts\pythonw.exe") -ArgumentList "-m server.main --qr" -WorkingDirectory $RepoRoot
    }
}
