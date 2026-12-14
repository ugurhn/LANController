param(
    [switch]$AutoStart,
    [switch]$NoPrompt,
    [switch]$SkipDirPrompt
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
    if ($SkipDirPrompt) { $argList += " -SkipDirPrompt" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
    exit 0
}

Write-Host "=== LANController Kurulum Sihirbazi ===" -ForegroundColor Magenta

# Suggest moving out of Downloads/Temp if run from there
$InDownloadsOrTemp = ($RepoRoot -match "\\Downloads\\|\\Temp\\")
$SuggestedDir = if ($InDownloadsOrTemp) { Join-Path $env:LOCALAPPDATA "LANController" } else { $RepoRoot }

$InstallDir = $SuggestedDir
if (-not $NoPrompt -and -not $SkipDirPrompt) {
    $DirInput = Read-Host "[1/6] Nereye kurulsun? (Bos birakirsaniz: $SuggestedDir)"
    if (-not [string]::IsNullOrWhiteSpace($DirInput)) {
        $InstallDir = $DirInput.Trim('"')
    }
}

if ($InstallDir -ne $RepoRoot) {
    Write-Host "Dosyalar hedef klasore kopyalaniyor: $InstallDir" -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    $Exclude = @(".venv", "node_modules", ".git", ".pytest_cache")
    Get-ChildItem -Path $RepoRoot -Force | Where-Object { $Exclude -notcontains $_.Name } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination $InstallDir -Recurse -Force
    }
}

Set-Location $InstallDir

# Check prerequisites
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "HATA: Python 3.12+ bulunamadi. Lutfen python.org uzerinden yukleyin." -ForegroundColor Red
    exit 1
}

# 2. Python .venv & dependencies
$VenvPy = Join-Path $InstallDir ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    Write-Host "[2/6] Python sanal ortami (.venv) olusturuluyor..."
    python -m venv (Join-Path $InstallDir ".venv")
}
Write-Host "[2/6] Python bagimliliklari yukleniyor..."
& $VenvPy -m pip install -q -r (Join-Path $InstallDir "server\requirements.txt")

# 3. Extension & PWA builds
if (Get-Command npm -ErrorAction SilentlyContinue) {
    if (-not (Test-Path (Join-Path $InstallDir "extension\dist\manifest.json"))) {
        Write-Host "[3/6] Opera GX eklentisi derleniyor..."
        Push-Location (Join-Path $InstallDir "extension")
        npm install --silent
        npm run build
        Pop-Location
    }
    if (-not (Test-Path (Join-Path $InstallDir "server\static\index.html"))) {
        Write-Host "[3/6] iPhone PWA arayuzu derleniyor..."
        Push-Location (Join-Path $InstallDir "web")
        npm install --silent
        npm run build
        Pop-Location
    }
} else {
    Write-Host "[3/6] UYARI: Node.js/npm bulunamadi; extension/dist ve server/static derlenemedi." -ForegroundColor Yellow
}

# 4. Firewall Rule
$AddFirewall = $true
if (-not $NoPrompt) {
    $fwAns = Read-Host "[4/6] Yerel ag (Port 8765) guvenlik duvari izni eklensin mi? (E/H, varsayilan E)"
    if ($fwAns -match "^[hHnN]") { $AddFirewall = $false }
}
if ($AddFirewall) {
    Remove-NetFirewallRule -DisplayName "LANController Port" -ErrorAction SilentlyContinue
    Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName "LANController Port 8765" -Direction Inbound -Protocol TCP -LocalPort 8765 -Action Allow -Profile Private | Out-Null
    Write-Host "Firewall kurali eklendi." -ForegroundColor Green
}

# 5. Shortcuts (Desktop + Start Menu + Folder)
$AddDesktop = $true
$AddStartMenu = $true
if (-not $NoPrompt) {
    $deskAns = Read-Host "[5/6] Masaustu simgesi olusturulsun mu? (E/H, varsayilan E)"
    if ($deskAns -match "^[hHnN]") { $AddDesktop = $false }
    $smAns = Read-Host "[5/6] Baslat Menusu kisayolu eklensin mi? (E/H, varsayilan E)"
    if ($smAns -match "^[hHnN]") { $AddStartMenu = $false }
}

$scArgs = @{ Folder = $true }
if ($AddDesktop) { $scArgs.Desktop = $true }
if ($AddStartMenu) { $scArgs.StartMenu = $true }
& (Join-Path $InstallDir "scripts\create-shortcut.ps1") @scArgs

# 6. Auto-Start on Windows Boot
$StartupLink = Join-Path ([Environment]::GetFolderPath("Startup")) "LANController.lnk"
$ShouldAutoStart = $AutoStart.IsPresent
if (-not $NoPrompt -and -not $AutoStart) {
    $ans = Read-Host "[6/6] Sistem acilinca LANController arka planda otomatik baslatilsin mi? (E/H)"
    $ShouldAutoStart = ($ans -match "^[eEyY]")
}

if ($ShouldAutoStart) {
    $Pyw = Join-Path $InstallDir ".venv\Scripts\pythonw.exe"
    $Icon = Join-Path $InstallDir "assets\lancontroller.ico"
    $Shell = New-Object -ComObject WScript.Shell
    $Sc = $Shell.CreateShortcut($StartupLink)
    $Sc.TargetPath = $Pyw
    $Sc.Arguments = "-m server.main"
    $Sc.WorkingDirectory = $InstallDir
    if (Test-Path $Icon) { $Sc.IconLocation = $Icon }
    $Sc.Description = "LANController Auto-Start"
    $Sc.Save()
    Write-Host "Otomatik baslatma aktif edildi." -ForegroundColor Green
} else {
    Remove-Item $StartupLink -Force -ErrorAction SilentlyContinue
}

$ExtDist = Join-Path $InstallDir "extension\dist"
if (Test-Path $ExtDist) {
    Set-Clipboard -Value $ExtDist
    Write-Host ""
    Write-Host "Kurulum tamamlandi! ($InstallDir)" -ForegroundColor Green
    Write-Host "Opera GX eklenti klasoru panoya kopyalandi:" -ForegroundColor Cyan
    Write-Host "  $ExtDist"
    Write-Host "Opera GX -> opera://extensions -> Gelistirici Modu -> Paketlenmemis oge yukle"
}

if (-not $NoPrompt) {
    $startNow = Read-Host "Simdi LANController'i baslatip iPhone QR ekranini acalim mi? (E/H)"
    if ($startNow -match "^[eEyY]") {
        Start-Process -FilePath (Join-Path $InstallDir ".venv\Scripts\pythonw.exe") -ArgumentList "-m server.main --qr" -WorkingDirectory $InstallDir
    }
}
